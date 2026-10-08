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
import { eq, and, sql, gte, lte, getTableColumns } from "drizzle-orm";
import {
  sendBookingConfirmedEmail,
  sendBookingPendingEmail,
  sendBookingVerificationEmail,
} from "@/lib/email";
import { bookingReserveApiSchema, zodFieldErrors } from "@/lib/validations";
import { matchCustomFieldAnswers } from "@/lib/booking-fields";
import { dispatchWebhook } from "@/lib/webhooks";
import { recordReservationCreated } from "@/lib/events";
import {
  appBaseUrl,
  clientIp,
  generateSecureToken,
  hashToken,
} from "@/lib/security";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { addDaysStr, zonedMidnight } from "@/lib/dates";
import {
  BookingConflictError,
  bookingLock,
  eventBlocksForDate,
  filterOnlineBookableTables,
  findFreeTable,
  isRequestMode,
  resolveBookableSlot,
  wholeHouseBlocked,
} from "@/lib/availability";
import { bookingErrorResponse, resolveBookingLang } from "@/lib/booking-errors";
import { loadBookingGate } from "@/lib/billing/gate";
import { consumeReservationQuota, type ConsumeResult } from "@/lib/billing/quota";
import { sendQuotaMailsInBackground } from "@/lib/billing/notify";

const CORS = { "Access-Control-Allow-Origin": "*" };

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

  // Throttle unauthenticated booking creation to curb DB/email floods.
  const ip = clientIp(request);
  const rlIp = await rateLimitDb(`reserve:ip:${ip}`, 10, 60_000);
  if (!rlIp.ok) {
    return bookingErrorResponse("RATE_LIMITED", 429, "de", undefined, {
      ...CORS,
      "Retry-After": String(rlIp.retryAfter),
    });
  }
  const rlSlug = await rateLimitDb(`reserve:slug:${slug}`, 60, 60_000);
  if (!rlSlug.ok) {
    return bookingErrorResponse("RATE_LIMITED", 429, "de", undefined, {
      ...CORS,
      "Retry-After": String(rlSlug.retryAfter),
    });
  }

  // Fetch restaurant first so every error below is in its booking language.
  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);

  if (!restaurant) {
    return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, "de", undefined, CORS);
  }
  const lang = resolveBookingLang(restaurant.bookingLanguage);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return bookingErrorResponse("INVALID_JSON", 400, lang, undefined, CORS);
  }

  const parsed = bookingReserveApiSchema.safeParse(body);
  if (!parsed.success) {
    return bookingErrorResponse("VALIDATION_FAILED", 400, lang, undefined, CORS, {
      errors: zodFieldErrors(parsed.error),
    });
  }

  const { date, time, partySize, firstName, lastName } = parsed.data;
  const email = parsed.data.email.trim().toLowerCase();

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

  // Candidate tables (online-bookable, fitting, area rules), smallest first.
  const [allTables, allAreas] = await Promise.all([
    db.select().from(tables).where(eq(tables.restaurantId, restaurant.id)),
    db.select().from(areas).where(eq(areas.restaurantId, restaurant.id)),
  ]);
  const availableTables = filterOnlineBookableTables(allTables, allAreas, partySize);

  if (availableTables.length === 0) {
    return bookingErrorResponse("NO_TABLES_AVAILABLE", 409, lang, undefined, CORS);
  }

  const dayStart = zonedMidnight(date);
  const dayEnd = zonedMidnight(addDaysStr(date, 2));

  const manageToken = generateSecureToken(32);
  const verifyToken = needsVerification ? generateSecureToken(32) : null;

  let result: {
    reservation: typeof reservations.$inferSelect;
    guest: typeof guests.$inferSelect;
    isNewGuest: boolean;
    usage: ConsumeResult;
  };

  try {
    result = await db.transaction(async (tx) => {
      // Serialise all bookings for this restaurant + date so the conflict
      // check below and the insert cannot interleave with another request.
      await tx.execute(bookingLock(restaurant.id, date));

      const existingReservations = await tx
        .select()
        .from(reservations)
        .where(
          and(
            eq(reservations.restaurantId, restaurant.id),
            eq(reservations.date, date),
            sql`${reservations.status} NOT IN ('cancelled', 'no_show')`
          )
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
            eq(events.published, true),
            eq(events.blockEnabled, true),
            lte(events.startsAt, dayEnd),
            gte(events.endsAt, dayStart),
          ),
        );
      const eventBlocks = eventBlocksForDate(blockingEventsForDay, date);

      if (wholeHouseBlocked(eventBlocks, slot)) {
        throw BookingConflictError.code("EVENT_BLOCKED", lang);
      }

      const table = findFreeTable(
        availableTables,
        slot,
        existingReservations,
        eventBlocks,
        bufferMinutes,
      );
      if (!table) {
        throw BookingConflictError.code("NO_TABLES_AVAILABLE", lang);
      }

      // Find or create guest atomically (unique on restaurantId + email).
      // Existing guests keep their name; we only ever *upgrade* the
      // marketing consent, never silently revoke it.
      const [guestRow] = await tx
        .insert(guests)
        .values({
          restaurantId: restaurant.id,
          firstName,
          lastName,
          email,
          phone: parsed.data.phone || "",
          marketingConsent,
        })
        .onConflictDoUpdate({
          target: [guests.restaurantId, guests.email],
          set: {
            marketingConsent: sql`${guests.marketingConsent} OR ${marketingConsent}`,
            updatedAt: new Date(),
          },
        })
        .returning({
          ...getTableColumns(guests),
          inserted: sql<boolean>`(xmax = 0)`,
        });
      const { inserted, ...guest } = guestRow;

      const [reservation] = await tx
        .insert(reservations)
        .values({
          restaurantId: restaurant.id,
          guestId: guest.id,
          tableId: table.id,
          date,
          time,
          partySize,
          durationMinutes,
          status,
          occasion: parsed.data.occasion || null,
          notes: parsed.data.notes || null,
          customFields: customFieldAnswers.length > 0 ? customFieldAnswers : null,
          source: "online",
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
      return bookingErrorResponse(err.code, err.status, lang, err.params, CORS);
    }
    throw err;
  }

  const { reservation, guest, isNewGuest, usage } = result;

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

  // Always derive guest-facing URLs from the trusted app base URL so a forged
  // Host header cannot rewrite where manage/verify links point.
  const base = appBaseUrl();
  const manageUrl = `${base}/${slug}/manage?token=${encodeURIComponent(manageToken)}`;

  // If email verification required, send verification email instead of confirmation
  if (verifyToken) {
    const verifyUrl = `${base}/${slug}/verify?token=${encodeURIComponent(verifyToken)}`;

    sendBookingVerificationEmail({
      guestEmail: guest.email,
      guestName: `${guest.firstName} ${guest.lastName}`,
      restaurantName: restaurant.name,
      verifyUrl,
      date,
      time,
      partySize,
      lang,
    });

    return Response.json(
      {
        ...reservation,
        verificationRequired: true,
        guest: { firstName: guest.firstName, lastName: guest.lastName, email: guest.email },
      },
      { status: 201, headers: CORS }
    );
  }

  // Send confirmation or pending email (source is always "online" here, not walkin)
  const emailParams = {
    guestEmail: guest.email,
    guestFirstName: guest.firstName,
    guestLastName: guest.lastName,
    restaurantName: restaurant.name,
    restaurantAddress: `${restaurant.address || ""}, ${restaurant.city || ""}`.replace(/^, |, $/g, ""),
    restaurantPhone: restaurant.phone || "",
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

  return Response.json(
    {
      ...reservation,
      guest: { firstName: guest.firstName, lastName: guest.lastName, email: guest.email },
    },
    { status: 201, headers: CORS }
  );
}
