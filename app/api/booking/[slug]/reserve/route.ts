import { hasNulByte } from "@/lib/api-errors";
import { type NextRequest } from "next/server";
import { isRestaurantClosedOn } from "@/lib/closures";
import { db } from "@/lib/db";
import {
  restaurants,
  guests,
  tables,
  areas,
  shifts,
  reservations,
  bookingVerifications,
  reservationManageTokens,
  events,
} from "@/lib/db/schema";
import { eq, and, sql, gte, lte, inArray, isNull, getTableColumns } from "drizzle-orm";
import {
  sendBookingConfirmedEmail,
  sendBookingPendingEmail,
  sendBookingVerificationEmail,
} from "@/lib/email";
import { bookingReserveApiSchema } from "@/lib/validations";
import { withGuestLang } from "@/lib/guest-language";
import { matchCustomFieldAnswers } from "@/lib/booking-fields";
import { dispatchWebhook } from "@/lib/webhooks";
import { recordEvent, recordReservationCreated, shortGuestName } from "@/lib/events";
import { newsletterConsentText } from "@/lib/consent-text";
import {
  appBaseUrl,
  clientIp,
  generateSecureToken,
  hashToken,
} from "@/lib/security";
import { rateLimitDb, rateLimitExceeded } from "@/lib/api-rate-limit";
import { addDaysStr, zonedMidnight } from "@/lib/dates";
import {
  BookingConflictError,
  adjacentDates,
  bookingLock,
  datesInReach,
  eventBlocksForDate,
  filterOnlineTables,
  findFreeTables,
  freeOnlineSeats,
  isRequestMode,
  onlineTableOptions,
  relativeToDate,
  resolveBookableSlot,
  wholeHouseBlocked,
} from "@/lib/availability";
import {
  bookingErrorResponse,
  bookingFieldErrors,
  requestedBookingLang,
  resolveBookingLang,
} from "@/lib/booking-errors";
import { formatRestaurantAddress } from "@/lib/restaurant-address";
// Which reservations hold a table, and when a table is not free right now,
// is one rule for the whole product: lib/table-state.ts.
import { HOLDING_STATUSES, notFreeRightNow, rightNow } from "@/lib/table-state";
import { loadBookingGate } from "@/lib/billing/gate";
import { consumeReservationQuota, type ConsumeResult } from "@/lib/billing/quota";
import { sendQuotaMailsInBackground } from "@/lib/billing/notify";
import { newReservationManageUrl } from "@/lib/manage-links";

const CORS = { "Access-Control-Allow-Origin": "*" };

/**
 * No answer to a booking that got as far as the tables leaves sooner than
 * this. An exact repeat writes nothing and would otherwise come back sooner
 * than a first booking, which tells as much as a different body (G-27, as
 * the event sign-up since S2CD-1).
 */
const ANSWER_FLOOR_MS = 300;

async function notBefore(startedAt: number) {
  const rest = ANSWER_FLOOR_MS - (Date.now() - startedAt);
  if (rest > 0) await new Promise((resolve) => setTimeout(resolve, rest));
}

type Repeat = {
  reservation: typeof reservations.$inferSelect;
  guest: typeof guests.$inferSelect;
};

export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    },
  });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  // The language the caller asked for (`?lang=en`), else the restaurant's.
  const requested = requestedBookingLang(request);

  // Throttle unauthenticated booking creation to curb DB/email floods.
  const ip = clientIp(request);
  const rlIp = await rateLimitDb(`reserve:ip:${ip}`, 10, 60_000);
  if (!rlIp.ok) {
    return bookingErrorResponse("RATE_LIMITED", 429, requested ?? "de", undefined, {
      ...CORS,
      "Retry-After": String(rlIp.retryAfter),
    });
  }
  // The limit per restaurant (60 bookings a minute) counts bookings that were
  // made, further down. Counting every request here let anybody use it up
  // with empty requests and switch a restaurant's online booking off.
  const slugLimitKey = `reserve:slug:${slug}`;

  // Fetch restaurant first so every error below is in its booking language.
  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);

  if (!restaurant) {
    return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, requested ?? "de", undefined, CORS);
  }
  const restaurantLang = requested ?? resolveBookingLang(restaurant.bookingLanguage);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return bookingErrorResponse("INVALID_JSON", 400, restaurantLang, undefined, CORS);
  }
  // A NUL byte in a name or a note: the database would answer with an error.
  if (hasNulByte(body)) return bookingErrorResponse("INVALID_JSON", 400, restaurantLang, undefined, CORS);

  const parsed = bookingReserveApiSchema.safeParse(body);
  if (!parsed.success) {
    return bookingErrorResponse(
      "VALIDATION_FAILED",
      400,
      restaurantLang,
      undefined,
      CORS,
      bookingFieldErrors(parsed.error, restaurantLang),
    );
  }
  // The language the guest booked in (the form sends it: a German restaurant
  // can show its form in English with `?lang=en` or the plugin's language
  // setting). Everything this request tells the guest from here on is in it:
  // the errors and the mail. Without it the restaurant's language applies.
  // The reservation keeps it, so every later mail for it is in it too.
  const formLang = parsed.data.lang ?? requested ?? null;
  const lang = formLang ?? restaurantLang;

  const { date, time, partySize, firstName, lastName } = parsed.data;
  const email = parsed.data.email.trim().toLowerCase();
  const phone = parsed.data.phone ?? "";

  // Validate party size
  if (partySize > restaurant.maxPartySize) {
    return bookingErrorResponse(
      "PARTY_SIZE_TOO_LARGE",
      400,
      lang,
      { max: restaurant.maxPartySize },
      CORS,
    );
  }

  // Validate & normalise custom-field answers against the restaurant's config.
  // We only persist answers for fields that are actually configured, and we
  // enforce the "required" flag server-side (the client enforces it too).
  // Answers are matched by field id (by label and order for clients that do
  // not send ids yet), so two fields with the same label keep their own value.
  const customFieldMatch = matchCustomFieldAnswers(
    restaurant.customFields,
    parsed.data.customFields,
  );
  if (!customFieldMatch.ok) {
    return bookingErrorResponse(
      "CUSTOM_FIELD_REQUIRED",
      400,
      lang,
      { label: customFieldMatch.missing.label },
      CORS,
    );
  }
  const customFieldAnswers = customFieldMatch.answers;

  // Marketing opt-in is only honoured when the restaurant actually shows the
  // newsletter checkbox, so a forged request can't subscribe a guest silently.
  const marketingConsent =
    !!restaurant.newsletterEnabled && parsed.data.newsletterOptIn === true;

  // The requested slot must be one the public slots endpoint would have
  // offered: inside a shift, on the slot grid, within the advance window,
  // and the restaurant must be accepting online bookings at all.
  const now = new Date();
  const allShifts = await db
    .select()
    .from(shifts)
    .where(and(eq(shifts.restaurantId, restaurant.id), eq(shifts.isActive, true)));

  // Billing gate: platform lock, paused or ended subscription, restaurant
  // limit, used-up quota. The guest only ever learns "not bookable online".
  const gate = await loadBookingGate(restaurant, now);

  const resolved = resolveBookableSlot(
    restaurant,
    allShifts,
    date,
    time,
    partySize,
    now,
    undefined,
    gate.table,
  );
  if (!resolved.ok) {
    return bookingErrorResponse(resolved.code, resolved.status, lang, resolved.params, CORS);
  }
  // A day the restaurant has closed (holiday): the slots route offers
  // nothing for it, so only a stale page or a forged request gets here.
  if (await isRestaurantClosedOn(restaurant.id, date)) {
    return bookingErrorResponse("RESTAURANT_CLOSED", 400, lang, undefined, CORS);
  }
  const { durationMinutes, bufferMinutes, interval: slot } = resolved;

  // Determine confirmation mode
  const requestMode = isRequestMode(restaurant, partySize);

  const needsVerification = restaurant.requireEmailVerification;

  // If email verification is required, reservation stays pending until verified
  const status = needsVerification
    ? "pending"
    : requestMode || restaurant.confirmationMode === "request"
      ? "pending"
      : "confirmed";

  // Candidate tables, single or joined (online-bookable, fitting, area
  // rules), smallest first. The slots route asks for the same.
  const [allTables, allAreas] = await Promise.all([
    db.select().from(tables).where(eq(tables.restaurantId, restaurant.id)),
    db.select().from(areas).where(eq(areas.restaurantId, restaurant.id)),
  ]);
  const options = onlineTableOptions(allTables, allAreas)(partySize);
  // A party above the request threshold may be larger than everything that
  // is set up. The restaurant decides about a request and can push tables
  // together, so the request is taken while the free online tables together
  // have enough seats, and stored without a table.
  const requestTables = requestMode ? filterOnlineTables(allTables, allAreas) : [];
  const requestSeats = requestTables.reduce((sum, t) => sum + t.maxCapacity, 0);

  if (options.single.length + options.joined.length === 0 && requestSeats < partySize) {
    return bookingErrorResponse("NO_TABLES_AVAILABLE", 409, lang, undefined, CORS);
  }

  const slugLimit = await rateLimitExceeded(slugLimitKey, 60);
  if (slugLimit.exceeded) {
    return bookingErrorResponse("RATE_LIMITED", 429, lang, undefined, {
      ...CORS,
      "Retry-After": String(slugLimit.retryAfter),
    });
  }

  const dayStart = zonedMidnight(date);
  const dayEnd = zonedMidnight(addDaysStr(date, 2));

  const manageToken = generateSecureToken(32);
  const verifyToken = needsVerification ? generateSecureToken(32) : null;

  let result:
    | {
        repeat?: undefined;
        reservation: typeof reservations.$inferSelect;
        guest: typeof guests.$inferSelect;
        isNewGuest: boolean;
        usage: ConsumeResult;
      }
    | { repeat: Repeat };
  // What a first booking of this kind would be told now. An exact repeat
  // gets the same answer, so a full slot does not tell who has a booking.
  let conflict: BookingConflictError | null = null;
  const startedAt = Date.now();

  try {
    result = await db.transaction(async (tx) => {
      // Serialise all bookings for this restaurant + date so the conflict
      // check below and the insert cannot interleave with another request.
      // A table can still be occupied from the evening before, and a late
      // slot runs into the next morning, so the neighbouring days are locked
      // and read as well (always in the same order: no deadlock).
      for (const day of adjacentDates(date)) await tx.execute(bookingLock(restaurant.id, day));

      // An exact repeat (same address, day, time and party size) of a booking
      // that is still active creates no second one (G-27). A booking whose
      // e-mail confirmation ran out is not active any more: it is cancelled
      // by the next run of the reminder job.
      const [repeat] = await tx
        .select({ reservation: reservations, guest: guests })
        .from(reservations)
        .innerJoin(guests, eq(guests.id, reservations.guestId))
        .where(
          and(
            eq(reservations.restaurantId, restaurant.id),
            eq(guests.restaurantId, restaurant.id),
            eq(guests.email, email),
            eq(reservations.date, date),
            eq(reservations.time, time),
            eq(reservations.partySize, partySize),
            inArray(reservations.status, ["pending", "confirmed"]),
            sql`NOT EXISTS (
              SELECT 1 FROM ${bookingVerifications}
              WHERE ${bookingVerifications.reservationId} = ${reservations.id}
                AND ${bookingVerifications.verifiedAt} IS NULL
                AND ${bookingVerifications.expiresAt} <= ${now.toISOString()}::timestamptz
            )`,
          ),
        )
        .limit(1);

      const existingReservations = relativeToDate(
        await tx
          .select()
          .from(reservations)
          .where(
            and(
              eq(reservations.restaurantId, restaurant.id),
              inArray(reservations.date, datesInReach(date)),
              inArray(reservations.status, [...HOLDING_STATUSES])
            )
          ),
        date,
      );

      const blockingEventsForDay = await tx
        .select({
          startsAt: events.startsAt,
          endsAt: events.endsAt,
          blockWholeHouse: events.blockWholeHouse,
          blockedTableIds: events.blockedTableIds,
        })
        .from(events)
        .where(
          and(
            eq(events.restaurantId, restaurant.id),
            // A table block applies whether or not the event is published.
            eq(events.blockEnabled, true),
            lte(events.startsAt, dayEnd),
            gte(events.endsAt, dayStart),
          ),
        );
      const eventBlocks = eventBlocksForDate(blockingEventsForDay, date);

      if (wholeHouseBlocked(eventBlocks, slot)) {
        if (repeat) {
          conflict = BookingConflictError.code("EVENT_BLOCKED", lang);
          return { repeat };
        }
        throw BookingConflictError.code("EVENT_BLOCKED", lang);
      }

      // A table that is not free right now (a party that stays longer, a
      // table staff hold by hand) cannot be booked for the next while.
      const tableNow = rightNow(now);
      const alsoBlocked = (t: { id: string; status: string }, s: typeof slot) =>
        notFreeRightNow({
          table: t,
          date,
          slot: s,
          bufferMinutes,
          turnoverMinutes: restaurant.defaultTurnoverMinutes,
          now: tableNow,
        });

      const free = findFreeTables(options, slot, existingReservations, eventBlocks, bufferMinutes, alsoBlocked);
      if (
        !free &&
        freeOnlineSeats(requestTables, slot, existingReservations, eventBlocks, bufferMinutes, alsoBlocked) <
          partySize
      ) {
        if (repeat) {
          conflict = BookingConflictError.code("NO_TABLES_AVAILABLE", lang);
          return { repeat };
        }
        throw BookingConflictError.code("NO_TABLES_AVAILABLE", lang);
      }
      if (repeat) return { repeat };

      // Find or create guest atomically (unique on restaurantId + email).
      //
      // A known address: the guest row takes the name and phone number typed
      // now, so the reservation, the mail and the staff's list show who is
      // coming (a partner who books with the family address, a new number).
      // Marketing consent is different: a booking proves nothing about who
      // owns the address, so it is set for a new guest only and never
      // switched on for an existing one from here.
      const [guestRow] = await tx
        .insert(guests)
        .values({
          restaurantId: restaurant.id,
          firstName,
          lastName,
          email,
          phone,
          marketingConsent,
          // When, and the sentence next to the box (MF-13, lib/consent-text.ts).
          ...(marketingConsent
            ? { marketingConsentAt: new Date(), marketingConsentText: newsletterConsentText(restaurant.newsletterLabel, lang) }
            : {}),
        })
        .onConflictDoUpdate({
          target: [guests.restaurantId, guests.email],
          set: {
            firstName,
            lastName,
            ...(phone ? { phone } : {}),
            updatedAt: new Date(),
          },
        })
        .returning({
          ...getTableColumns(guests),
          inserted: sql<boolean>`(xmax = 0)`,
        });
      const { inserted, ...guest } = guestRow;

      // A known guest who ticks the newsletter box is not subscribed (see
      // above), but the wish is not lost either: it goes into the activity
      // log of the restaurant, where staff can see it and ask at the visit.
      // What would make it a consent is a confirmation from the mailbox
      // (double opt-in), which does not exist yet.
      if (!inserted && marketingConsent && !guest.marketingConsent) {
        await recordEvent(
          { guest },
          {
            action: "guest.updated",
            restaurantId: restaurant.id,
            organisationId: restaurant.orgId,
            entity: { type: "guest", id: guest.id, label: shortGuestName(guest) },
            summary: `Newsletter bei der Online-Buchung gewünscht, nicht eingetragen (Adresse nicht bestätigt): ${shortGuestName(guest)}`,
            // The guest record reads it back for every role (V2A-301).
            meta: { newsletterWish: true },
            realtime: false,
          },
          tx,
        );
      }

      const [reservation] = await tx
        .insert(reservations)
        .values({
          restaurantId: restaurant.id,
          guestId: guest.id,
          tableId: free?.[0].id ?? null,
          combinedTableIds: free && free.length > 1 ? free.map((t) => t.id) : [],
          date,
          time,
          partySize,
          durationMinutes,
          status,
          occasion: parsed.data.occasion || null,
          notes: parsed.data.notes || null,
          customFields: customFieldAnswers.length > 0 ? customFieldAnswers : null,
          source: "online",
          lang: formLang,
        })
        .returning();

      // Manage token: persist only the SHA-256 hash so a DB leak does not
      // yield live cancel credentials.
      await tx.insert(reservationManageTokens).values({
        reservationId: reservation.id,
        token: hashToken(manageToken),
      });

      if (verifyToken) {
        await tx.insert(bookingVerifications).values({
          reservationId: reservation.id,
          token: hashToken(verifyToken),
          expiresAt: new Date(Date.now() + 30 * 60 * 1000), // 30 minutes
        });
      }

      await recordReservationCreated({ guest }, { reservation, guest, awaitingVerification: !!verifyToken }, tx);

      // Count the reservation against the organisation's monthly allowance.
      // Last step on purpose: it takes the counter lock, which is held until
      // commit. Throws BOOKING_DISABLED when nothing is left, which rolls the
      // whole booking back.
      const usage = await consumeReservationQuota(tx, {
        restaurantId: restaurant.id,
        reservationId: reservation.id,
        now,
        lang,
      });

      return { reservation, guest, isNewGuest: inserted, usage };
    });
  } catch (err) {
    if (err instanceof BookingConflictError) {
      await notBefore(startedAt);
      return bookingErrorResponse(err.code, err.status, lang, err.params, CORS);
    }
    throw err;
  }

  if (result.repeat) {
    // Counted like a booking, as a first one would be.
    await rateLimitDb(slugLimitKey, 60, 60_000);
    // The address hears again what stands, at most once an hour per
    // booking. Nothing of this is awaited: the answer must not wait for
    // what only a repeat does.
    void resendForRepeat(result.repeat, {
      slug,
      restaurant,
      lang: formLang ?? resolveBookingLang(result.repeat.reservation.lang ?? restaurant.bookingLanguage),
    }).catch((err) => console.error("repeated booking mail failed", err));
    await notBefore(startedAt);
    const blocked = conflict as BookingConflictError | null;
    if (blocked) return bookingErrorResponse(blocked.code, blocked.status, lang, blocked.params, CORS);
    // The answer a first booking would get now: its status, the caller's
    // own data, and the id of the booking that stands (a random uuid that
    // opens nothing; the manage link is only in the mail).
    const answer = {
      id: result.repeat.reservation.id,
      status,
      date,
      time,
      partySize,
      durationMinutes,
      guest: { firstName, lastName, email },
    };
    return Response.json(needsVerification ? { ...answer, verificationRequired: true } : answer, {
      status: 201,
      headers: CORS,
    });
  }

  const { reservation, guest, isNewGuest, usage } = result;

  // One more booking for this restaurant in this minute (see slugLimitKey).
  await rateLimitDb(slugLimitKey, 60, 60_000);

  // 80 % / 100 % / grace / stopped mails to the owners, each once a month.
  sendQuotaMailsInBackground(usage.orgId, usage.period, usage.notifications);

  if (isNewGuest) {
    dispatchWebhook({
      restaurantId: restaurant.id,
      event: "guest.created",
      data: { guest },
    });
  }

  dispatchWebhook({
    restaurantId: restaurant.id,
    event: "reservation.created",
    data: { reservation, guest },
  });
  if (status === "confirmed") {
    dispatchWebhook({
      restaurantId: restaurant.id,
      event: "reservation.confirmed",
      data: { reservation, guest },
    });
  }

  // What the confirmation screen needs, and nothing the caller did not send:
  // no table, no internal ids, no stored guest data. `id` is the reference a
  // client passes on when it links an activity booking to this reservation.
  const publicReservation = {
    id: reservation.id,
    status: reservation.status,
    date: reservation.date,
    time,
    partySize: reservation.partySize,
    durationMinutes: reservation.durationMinutes,
    guest: { firstName, lastName, email },
  };

  // Always derive guest-facing URLs from the trusted app base URL so a forged
  // Host header cannot rewrite where manage/verify links point.
  const base = appBaseUrl();
  // With the form's language, so the page opens in the language of the mail.
  const manageUrl = withGuestLang(`${base}/${slug}/manage?token=${encodeURIComponent(manageToken)}`, reservation);

  // If email verification required, send verification email instead of confirmation
  if (verifyToken) {
    const verifyUrl = withGuestLang(`${base}/${slug}/verify?token=${encodeURIComponent(verifyToken)}`, reservation);

    sendBookingVerificationEmail({
      guestEmail: guest.email,
      guestName: `${guest.firstName} ${guest.lastName}`,
      restaurantName: restaurant.name,
      restaurantAddress: formatRestaurantAddress(restaurant.address, restaurant.city),
      restaurantPhone: restaurant.phone || "",
      restaurantId: restaurant.id,
      restaurantEmail: restaurant.email,
      verifyUrl,
      date,
      time,
      partySize,
      lang,
    });

    await notBefore(startedAt);
    return Response.json(
      { ...publicReservation, verificationRequired: true },
      { status: 201, headers: CORS }
    );
  }

  // Send confirmation or pending email (source is always "online" here, not walkin)
  const emailParams = {
    guestEmail: guest.email,
    guestFirstName: guest.firstName,
    guestLastName: guest.lastName,
    restaurantName: restaurant.name,
    restaurantAddress: formatRestaurantAddress(restaurant.address, restaurant.city),
    restaurantPhone: restaurant.phone || "",
    restaurantId: restaurant.id,
    restaurantEmail: restaurant.email,
    date,
    time,
    partySize,
    manageUrl,
    lang,
    occasion: reservation.occasion,
    notes: reservation.notes,
    customFields: reservation.customFields,
  };

  if (status === "confirmed") {
    sendBookingConfirmedEmail(emailParams);
  } else {
    sendBookingPendingEmail(emailParams);
  }

  await notBefore(startedAt);
  return Response.json(publicReservation, { status: 201, headers: CORS });
}

/**
 * The mail for an exact repeat: the one the standing booking got, with a new
 * link (links are stored hashed and cannot be sent again). A booking still
 * waiting for its e-mail confirmation gets a new confirmation link, which
 * replaces the one before; one that waits for the restaurant gets the
 * request mail; a confirmed one the confirmation. At most one per hour.
 */
async function resendForRepeat(
  repeat: Repeat,
  ctx: {
    slug: string;
    restaurant: typeof restaurants.$inferSelect;
    lang: ReturnType<typeof resolveBookingLang>;
  },
): Promise<void> {
  const { reservation, guest } = repeat;
  if (!(await rateLimitDb(`reserve:again:${reservation.id}`, 1, 3_600_000)).ok) return;
  const { slug, restaurant, lang } = ctx;
  const base = appBaseUrl();
  const common = {
    restaurantName: restaurant.name,
    restaurantAddress: formatRestaurantAddress(restaurant.address, restaurant.city),
    restaurantPhone: restaurant.phone || "",
    restaurantId: restaurant.id,
    restaurantEmail: restaurant.email,
    date: reservation.date,
    time: reservation.time.slice(0, 5),
    partySize: reservation.partySize,
    lang,
  };

  const [open] = await db
    .select({ id: bookingVerifications.id })
    .from(bookingVerifications)
    .where(and(eq(bookingVerifications.reservationId, reservation.id), isNull(bookingVerifications.verifiedAt)))
    .limit(1);
  if (open) {
    const verifyToken = generateSecureToken(32);
    await db
      .update(bookingVerifications)
      .set({ token: hashToken(verifyToken) })
      .where(and(eq(bookingVerifications.id, open.id), isNull(bookingVerifications.verifiedAt)));
    await sendBookingVerificationEmail({
      ...common,
      guestEmail: guest.email,
      guestName: `${guest.firstName} ${guest.lastName}`,
      verifyUrl: withGuestLang(`${base}/${slug}/verify?token=${encodeURIComponent(verifyToken)}`, { lang }),
    });
    return;
  }

  const params = {
    ...common,
    guestEmail: guest.email,
    guestFirstName: guest.firstName,
    guestLastName: guest.lastName,
    manageUrl: withGuestLang(await newReservationManageUrl(slug, reservation.id), { lang }),
    occasion: reservation.occasion,
    notes: reservation.notes,
    customFields: reservation.customFields,
  };
  if (reservation.status === "confirmed") await sendBookingConfirmedEmail(params);
  else await sendBookingPendingEmail(params);
}

