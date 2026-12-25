import { hasNulByte } from "@/lib/api-errors";
import { apiCaller } from "@/lib/api-v1-caller";
import { type NextRequest } from "next/server";
import { loadOpening } from "@/lib/closures";
import { db } from "@/lib/db";
import {
  restaurants,
  guests,
  tables,
  areas,
  reservations,
  bookingVerifications,
  events,
} from "@/lib/db/schema";
import { eq, and, sql, gte, lte, inArray, isNull, getTableColumns } from "drizzle-orm";
import { holdUntilLinkIsSent, queueReservationMail } from "@/lib/events/mail/guest-queue";
import { bookingReserveApiSchema } from "@/lib/validations";
import { matchCustomFieldAnswers } from "@/lib/booking-fields";
import { dispatchWebhook } from "@/lib/webhooks";
import { recordEvent, recordReservationCreated, shortGuestName } from "@/lib/events";
import { newsletterConsentText } from "@/lib/consent-text";
import { newsletterOffered, scheduleNewsletterDrain, wantNewsletter } from "@/lib/integrations/newsletter";
import {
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
  checkPartySize,
  closedDayParams,
  datesInReach,
  eventBlocksForDate,
  filterOnlineTables,
  findFreeTables,
  freeOnlineSeats,
  hoursOfDay,
  isRequestMode,
  NOT_BOOKABLE_CODES,
  notBookableParams,
  onlineTableOptions,
  relativeToDate,
  resolveBookableSlot,
  startTimeHasRoom,
  wholeHouseBlocked,
} from "@/lib/availability";
import {
  bookingErrorResponse,
  bookingFieldErrors,
  requestedBookingLang,
  resolveBookingLang,
  phoneMissing,
} from "@/lib/booking-errors";
// Which reservations hold a table, and when a table is not free right now,
// is one rule for the whole product: lib/table-state.ts.
import { HOLDING_STATUSES, notFreeRightNow, rightNow } from "@/lib/table-state";
import { asksFirst } from "@/lib/no-shows";
import { loadBookingGate } from "@/lib/billing/gate";
import { consumeReservationQuota, type ConsumeResult } from "@/lib/billing/quota";
import { sendQuotaMailsInBackground } from "@/lib/billing/notify";
import { tellPaymentsStopped } from "@/lib/payments/account";
import {
  accountStillThere,
  guaranteeOf,
  guestPayment,
  holdForPayment,
  paymentFromSameBrowser,
} from "@/lib/payments/booking";
import { termsId } from "@/lib/payments/guarantee";
import { bookingLink, type PaymentLink } from "@/lib/payments/token";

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

  // Throttle unauthenticated booking creation to curb DB/email floods. A key
  // or token of the public API has a limit of its own.
  const api = apiCaller();
  const ip = clientIp(request);
  const rlIp = api ? null : await rateLimitDb(`reserve:ip:${ip}`, 10, 60_000);
  if (rlIp && !rlIp.ok) {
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
    .select({ ...getTableColumns(restaurants), newsletterOffered })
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
  const noPhone = phoneMissing(restaurant, phone, lang);
  if (noPhone) return bookingErrorResponse("VALIDATION_FAILED", 400, lang, undefined, CORS, noPhone);

  // Validate party size
  const partyReason = checkPartySize(restaurant, partySize);
  if (partyReason) {
    return bookingErrorResponse(
      NOT_BOOKABLE_CODES[partyReason],
      400,
      lang,
      notBookableParams(partyReason, restaurant),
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
  const customFieldAnswers = [...customFieldMatch.answers];

  // Marketing opt-in is only honoured when the restaurant actually shows the
  // newsletter checkbox, so a forged request can't subscribe a guest silently.
  const marketingConsent =
    restaurant.newsletterOffered && parsed.data.newsletterOptIn === true;

  // The requested slot must be one the public slots endpoint would have
  // offered: inside the hours of that date, on the slot grid, within the
  // advance window, and the restaurant must be accepting online bookings at all.
  const now = new Date();
  const day = hoursOfDay(await loadOpening(restaurant, date), date);

  // Billing gate: platform lock, paused or ended subscription, restaurant
  // limit, used-up quota. The guest only ever learns "not bookable online".
  const gate = await loadBookingGate(restaurant, now);

  const resolved = resolveBookableSlot(
    restaurant,
    day.shifts,
    date,
    time,
    partySize,
    now,
    undefined,
    gate.table,
  );
  if (!resolved.ok) {
    const details = resolved.reason === "closed" ? closedDayParams(day) : resolved.params;
    return bookingErrorResponse(resolved.code, resolved.status, lang, details, CORS);
  }
  const { durationMinutes, bufferMinutes, interval: slot } = resolved;

  // Determine confirmation mode
  const requestMode = isRequestMode(restaurant, partySize);

  const asRequest = requestMode || restaurant.confirmationMode === "request";

  // No-show protection: a card on file or a deposit (lib/payments). The guest
  // has read its terms and sends back which ones; a form that did not show
  // them, or showed others, gets them with the refusal.
  const guarantee = await guaranteeOf(restaurant, { date, time, partySize, request: asRequest, lang }, now);
  const awaitsPayment = !!guarantee?.usable;
  if (guarantee && awaitsPayment && parsed.data.guarantee !== termsId(guarantee.terms)) {
    const { kind, amount, text, button } = guarantee.terms;
    return bookingErrorResponse("GUARANTEE_REQUIRED", 409, lang, undefined, CORS, {
      guarantee: { id: termsId(guarantee.terms), kind, amount, text, button },
    });
  }

  // Somebody who stayed away too often, if the restaurant set a rule for it.
  // The terms above are the same for everybody: other ones would tell whoever
  // types an address that there is such a rule for it.
  const byHand = await asksFirst(restaurant, { email, phone });
  if (guarantee && byHand) guarantee.terms.request = true;

  // Who pays has shown that the booking is meant: no mail to confirm on top.
  const needsVerification = restaurant.requireEmailVerification && !awaitsPayment;

  // If email verification is required, reservation stays pending until verified
  const status = needsVerification || awaitsPayment || asRequest || byHand ? "pending" : "confirmed";

  // Candidate tables, single or joined (online-bookable, fitting, area
  // rules), smallest first. The slots route asks for the same.
  // An area the guest picked narrows them, where the restaurant offers that.
  const areaId = restaurant.areaChoiceEnabled ? (parsed.data.areaId ?? null) : null;
  const [allTables, allAreas] = await Promise.all([
    db
      .select()
      .from(tables)
      .where(and(eq(tables.restaurantId, restaurant.id), ...(areaId ? [eq(tables.areaId, areaId)] : []))),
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

  let result:
    | {
        repeat?: undefined;
        reservation: typeof reservations.$inferSelect;
        guest: typeof guests.$inferSelect;
        isNewGuest: boolean;
        usage: ConsumeResult;
        /** The guarantee of this booking: to be paid now, or missing (`usable` false). */
        paymentLink: PaymentLink | null;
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

      // As many guests as the restaurant takes at this start time.
      if (
        !startTimeHasRoom(
          resolved.shift,
          resolved.slotMinutes,
          partySize,
          existingReservations,
          restaurant.slotIntervalMinutes,
        )
      ) {
        if (repeat) {
          conflict = BookingConflictError.code("SLOT_NOT_AVAILABLE", lang);
          return { repeat };
        }
        throw BookingConflictError.code("SLOT_NOT_AVAILABLE", lang);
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
      if (repeat) {
        await api?.onBooked?.(tx, repeat.reservation.id);
        return { repeat };
      }

      // Find or create guest atomically (unique on restaurantId + email).
      //
      // A known address: the guest row takes the name and phone number typed
      // now, so the reservation, the mail and the staff's list show who is
      // coming (a partner who books with the family address, a new number).
      // Marketing consent is different: a booking proves nothing about who
      // owns the address, so it is set for a new guest only and never
      // switched on for an existing one from here. The time and the sentence
      // are stored for both: the restaurant has to be able to show them when
      // the guest confirms at the newsletter service.
      const consentText = newsletterConsentText(restaurant.newsletterLabel, lang);
      const consentOnRecord = sql`(${guests.marketingConsent} AND ${guests.marketingConsentText} IS NOT NULL)`;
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
            ? { marketingConsentAt: new Date(), marketingConsentText: consentText }
            : {}),
        })
        .onConflictDoUpdate({
          target: [guests.restaurantId, guests.email],
          set: {
            firstName,
            lastName,
            ...(phone ? { phone } : {}),
            // A consent that has its sentence keeps it.
            ...(marketingConsent
              ? {
                  marketingConsentAt: sql`CASE WHEN ${consentOnRecord} THEN ${guests.marketingConsentAt} ELSE now() END`,
                  marketingConsentText: sql`CASE WHEN ${consentOnRecord} THEN ${guests.marketingConsentText} ELSE ${consentText} END`,
                }
              : {}),
            updatedAt: new Date(),
          },
        })
        .returning({
          ...getTableColumns(guests),
          inserted: sql<boolean>`(xmax = 0)`,
        });
      const { inserted, ...guest } = guestRow;

      // The newsletter service asks the mailbox itself (double opt-in), so a
      // known guest can be sent there too.
      if (marketingConsent) await wantNewsletter(tx, guest);

      // A known guest is not marked as subscribed here (see above): only the
      // service learns whether the mailbox said yes. The wish goes into the
      // activity log of the restaurant.
      if (!inserted && marketingConsent && !guest.marketingConsent) {
        await recordEvent(
          { guest },
          {
            action: "guest.updated",
            restaurantId: restaurant.id,
            organisationId: restaurant.orgId,
            entity: { type: "guest", id: guest.id, label: shortGuestName(guest) },
            summary: `Newsletter bei der Online-Buchung gewünscht, Bestätigung per E-Mail angefragt: ${shortGuestName(guest)}`,
            // Read back when the guest is deleted (askedInLog).
            meta: { askedToConfirm: true },
            realtime: false,
          },
          tx,
        );
      }

      // A request without a table would lose the area; the restaurant reads
      // it with the answers.
      const wished = !free && areaId ? allAreas.find((a) => a.id === areaId) : undefined;
      if (wished) customFieldAnswers.push({ id: "area", label: lang === "en" ? "Area" : "Bereich", value: wished.name });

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
          waitingFor: awaitsPayment ? "payment" : needsVerification ? "verification" : null,
          occasion: parsed.data.occasion || null,
          notes: parsed.data.notes || null,
          customFields: customFieldAnswers.length > 0 ? customFieldAnswers : null,
          source: api ? "api" : (parsed.data.from ?? "online"),
          lang: formLang,
          // Only our own form shows it.
          reviewNotice: api ? null : parsed.data.reviewNotice,
          phone: phone || null,
        })
        .returning();

      if (needsVerification) {
        // The link and its half hour come with the mail
        // (lib/events/mail/guest-build.ts). Until it is sent the booking
        // does not run out.
        await tx.insert(bookingVerifications).values({
          reservationId: reservation.id,
          token: hashToken(generateSecureToken(32)),
          expiresAt: holdUntilLinkIsSent(reservation),
        });
      }

      let paymentLink: PaymentLink | null = null;
      if (guarantee) {
        // The owner disconnected the account in this very moment: the terms
        // the guest accepted do not hold any more.
        if (!(await accountStillThere(tx, guarantee.account))) throw BookingConflictError.code("SLOT_NOT_AVAILABLE", lang);
        paymentLink = await holdForPayment(tx, { reservation, guarantee, browserKey: parsed.data.browserKey, now });
      }

      await recordReservationCreated(
        api?.ctx ?? { guest },
        { reservation, guest, awaitingVerification: needsVerification, awaitingPayment: awaitsPayment, online: true },
        tx,
      );

      // The mail to the guest: the link that confirms the booking, the
      // confirmation, or that the request arrived. While the guest pays there
      // is nothing to say yet (lib/payments/settle.ts).
      if (!awaitsPayment) await queueReservationMail(tx, guestMailFor(reservation, needsVerification), reservation);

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
      await api?.onBooked?.(tx, reservation.id);

      return { reservation, guest, isNewGuest: inserted, usage, paymentLink };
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
    // The answer to the first request got lost, or the guest pressed twice:
    // the browser that made the booking goes on with its payment. Whoever
    // only knows the address, the day and the time does not.
    const own = await paymentFromSameBrowser(result.repeat.reservation.id, parsed.data.browserKey);
    const payment = own && (await guestPayment(bookingLink(own), slug));
    if (payment) {
      await notBefore(startedAt);
      return Response.json(
        {
          id: result.repeat.reservation.id,
          status: payment.reservation.status,
          date,
          time,
          partySize,
          durationMinutes,
          guest: { firstName, lastName, email },
          ...(payment.state === "open" ? { payment } : {}),
        },
        { status: 201, headers: CORS },
      );
    }
    // The address hears again what stands, at most once an hour per
    // booking. Nothing of this is awaited: the answer must not wait for
    // what only a repeat does.
    void resendForRepeat(
      result.repeat.reservation,
      formLang ?? resolveBookingLang(result.repeat.reservation.lang ?? restaurant.bookingLanguage),
    ).catch((err) => console.error("repeated booking mail failed", err));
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
    // Where a first booking would have to pay, the guest is told to look into
    // the mailbox, whether this one is paid for, waits or was made by hand.
    if (awaitsPayment) return Response.json({ ...answer, repeated: true }, { status: 201, headers: CORS });
    return Response.json(needsVerification ? { ...answer, verificationRequired: true } : answer, {
      status: 201,
      headers: CORS,
    });
  }

  const { reservation, guest, isNewGuest, usage } = result;
  if (marketingConsent) scheduleNewsletterDrain();

  // One more booking for this restaurant in this minute (see slugLimitKey).
  await rateLimitDb(slugLimitKey, 60, 60_000);

  // 80 % / 100 % / packs used up / closed mails to the owners, each once a month.
  sendQuotaMailsInBackground(usage.orgId, usage.period, usage.notifications);

  if (result.paymentLink && awaitsPayment) {
    // Mails, devices and webhooks hear of the booking once it is paid.
    const payment = await guestPayment(result.paymentLink, slug);
    await notBefore(startedAt);
    return Response.json(
      {
        id: reservation.id,
        // Confirmed already when Stripe refused and the booking goes without.
        status: payment?.reservation.status ?? reservation.status,
        date: reservation.date,
        time,
        partySize: reservation.partySize,
        durationMinutes: reservation.durationMinutes,
        guest: { firstName, lastName, email },
        ...(payment?.state === "open" ? { payment } : {}),
      },
      { status: 201, headers: CORS },
    );
  }
  if (guarantee && !guarantee.usable) {
    void tellPaymentsStopped(guarantee.account).catch((err) => console.error("[payments] owner could not be told", err));
  }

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

  await notBefore(startedAt);
  return Response.json(needsVerification ? { ...publicReservation, verificationRequired: true } : publicReservation, {
    status: 201,
    headers: CORS,
  });
}

/** Which mail tells the guest how an online booking stands. */
function guestMailFor(reservation: { status: string }, awaitingGuest: boolean) {
  if (awaitingGuest) return "reservation.verify" as const;
  return reservation.status === "confirmed" ? ("reservation.confirmed" as const) : ("reservation.received" as const);
}

/**
 * The mail for an exact repeat: the one the standing booking got. One still
 * waiting for its e-mail confirmation gets the confirmation link, one that
 * waits for the restaurant the request mail, a confirmed one the
 * confirmation. At most one per hour.
 */
async function resendForRepeat(
  reservation: Repeat["reservation"],
  lang: ReturnType<typeof resolveBookingLang>,
): Promise<void> {
  if (reservation.waitingFor === "payment") {
    // The link to the payment, to the address of the booking and to nobody else.
    if (!(await rateLimitDb(`reserve:pay-link:${reservation.id}`, 1, 600_000)).ok) return;
    await db.transaction((tx) => queueReservationMail(tx, "reservation.pay", reservation, { lang, again: true, moment: new Date() }));
    return;
  }
  if (!(await rateLimitDb(`reserve:again:${reservation.id}`, 1, 3_600_000)).ok) return;
  const [open] = await db
    .select({ id: bookingVerifications.id })
    .from(bookingVerifications)
    .where(and(eq(bookingVerifications.reservationId, reservation.id), isNull(bookingVerifications.verifiedAt)))
    .limit(1);
  await db.transaction((tx) =>
    queueReservationMail(tx, guestMailFor(reservation, !!open), reservation, { lang, again: true, moment: new Date() }),
  );
}
