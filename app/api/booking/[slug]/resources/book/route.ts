import { hasNulByte } from "@/lib/api-errors";
import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  restaurants,
  guests,
  reservations,
  resources,
  resourceBookings,
  resourceBlocks,
} from "@/lib/db/schema";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { resourceBookingPublicSchema } from "@/lib/validations";
import { clientIp } from "@/lib/security";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { computeResourcePriceCents } from "@/lib/resource-pricing";
import { queueActivityMail } from "@/lib/events/mail/guest-queue";
import { dateStrInTz, timeStrInTz } from "@/lib/dates";
import {
  BookingConflictError,
  resourceLocks,
  checkResourceAdvance,
  unitsInUse,
  resourceBlockConflicts,
  restaurantIsLive,
} from "@/lib/availability";
import {
  bookingErrorResponse,
  bookingFieldErrors,
  requestedBookingLang,
  resolveBookingLang,
  type BookingErrorCode,
  type BookingErrorParams,
} from "@/lib/booking-errors";
import { resourceTimeProblem } from "@/lib/resource-hours";
import { isOfferedDuration } from "@/lib/resource-slots";
import { inHouseBlock, loadHouseBlocks } from "@/lib/resource-event-blocks";
import { loadBookingGate } from "@/lib/billing/gate";
import { inInactiveCategory } from "@/lib/resource-category";
import { recordEvent, initial, shortGuestName } from "@/lib/events";
import { shortDate } from "@/lib/events/diff";
import { dispatchActivityBooking } from "@/lib/webhooks";
import { accountForPayment } from "@/lib/payments/account";
import { accountStillThere, guestPayment, openPayment } from "@/lib/payments/booking";
import { paymentsConfigured } from "@/lib/payments/config";
import type { PaymentLink } from "@/lib/payments/token";
import { activityTerms, ownActivityBooking } from "@/lib/tickets/activity";
import { canSell, isSmallBusiness } from "@/lib/tickets/settings";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const ADVANCE_CODES: Record<"date_past" | "too_far_ahead" | "too_soon", BookingErrorCode> = {
  date_past: "DATE_IN_PAST",
  too_far_ahead: "TOO_FAR_AHEAD",
  too_soon: "TOO_SOON",
};

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  // The language the caller asked for (`?lang=en`), else the restaurant's.
  const requested = requestedBookingLang(request);

  const ip = clientIp(request);
  const rl = await rateLimitDb(`resource-book:ip:${ip}`, 10, 60_000);
  if (!rl.ok) {
    return bookingErrorResponse("RATE_LIMITED", 429, requested ?? "de", undefined, {
      ...CORS,
      "Retry-After": String(rl.retryAfter),
    });
  }

  // Restaurant first so validation errors are already in its language.
  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);
  if (!restaurant) {
    return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, requested ?? "de", undefined, CORS);
  }
  // The restaurant's language until the form has said its own (below).
  let lang = requested ?? resolveBookingLang(restaurant.bookingLanguage);
  // Resource bookings are not counted against the quota, but they follow
  // every pause state.
  if (!restaurantIsLive(restaurant) || !(await loadBookingGate(restaurant)).extras.open) {
    return bookingErrorResponse("BOOKING_DISABLED", 403, lang, undefined, CORS);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return bookingErrorResponse("INVALID_JSON", 400, lang, undefined, CORS);
  }
  // A NUL byte in a name or a note: the database would answer with an error.
  if (hasNulByte(body)) return bookingErrorResponse("INVALID_JSON", 400, lang, undefined, CORS);
  const parsed = resourceBookingPublicSchema.safeParse(body);
  if (!parsed.success) {
    return bookingErrorResponse(
      "VALIDATION_FAILED",
      400,
      lang,
      undefined,
      CORS,
      bookingFieldErrors(parsed.error, lang),
    );
  }
  const data = parsed.data;
  // The language the guest saw the form in (`/embed?lang=en` on a German
  // restaurant): the errors from here on and the mail are in it, and the
  // booking keeps it for every later mail. Not sent: the restaurant's.
  const formLang = data.lang ?? requested ?? null;
  lang = formLang ?? lang;
  const startsAt = new Date(data.startsAt);
  const endsAt = new Date(data.endsAt);
  if (isNaN(startsAt.getTime()) || isNaN(endsAt.getTime())) {
    return bookingErrorResponse("RESOURCE_INVALID_RANGE", 400, lang, undefined, CORS);
  }
  // Whole minutes only. An end of 17:30:25 used to be rounded to an offered
  // length and stored with its seconds, and the slot after it was then
  // offered but refused as taken.
  if (startsAt.getTime() % 60_000 !== 0 || endsAt.getTime() % 60_000 !== 0) {
    return bookingErrorResponse("RESOURCE_INVALID_RANGE", 400, lang, undefined, CORS);
  }
  const candidate = { startsAt, endsAt };

  const [resource] = await db
    .select()
    .from(resources)
    .where(
      and(
        eq(resources.id, data.resourceId),
        eq(resources.restaurantId, restaurant.id),
        eq(resources.isActive, true),
        eq(resources.isOnlineBookable, true),
      ),
    )
    .limit(1);
  if (!resource || (await inInactiveCategory(resource))) {
    return bookingErrorResponse("RESOURCE_NOT_FOUND", 404, lang, undefined, CORS);
  }

  const durationMinutes = Math.round((endsAt.getTime() - startsAt.getTime()) / 60000);
  if (
    durationMinutes < resource.minDurationMinutes ||
    durationMinutes > resource.maxDurationMinutes
  ) {
    return bookingErrorResponse(
      "RESOURCE_DURATION_OUT_OF_RANGE",
      400,
      lang,
      { min: resource.minDurationMinutes, max: resource.maxDurationMinutes },
      CORS,
    );
  }
  // Only the durations the page offers: from the minimum in steps of the
  // slot grid. 75 minutes used to be accepted where the page has 60 and 90.
  if (!isOfferedDuration(resource, durationMinutes)) {
    return bookingErrorResponse(
      "RESOURCE_DURATION_NOT_OFFERED",
      400,
      lang,
      { min: resource.minDurationMinutes, step: Math.max(5, resource.slotIntervalMinutes || 30) },
      CORS,
    );
  }
  if (data.partySize > resource.maxPartySize) {
    return bookingErrorResponse(
      "RESOURCE_PARTY_SIZE_TOO_LARGE",
      400,
      lang,
      { max: resource.maxPartySize },
      CORS,
    );
  }

  const now = new Date();
  const advanceReason = checkResourceAdvance(resource, startsAt, now);
  if (advanceReason) {
    const params: BookingErrorParams | undefined =
      advanceReason === "too_soon"
        ? { hours: resource.minAdvanceHours }
        : advanceReason === "too_far_ahead"
          ? { days: resource.maxAdvanceDays }
          : undefined;
    return bookingErrorResponse(ADVANCE_CODES[advanceReason], 400, lang, params, CORS);
  }

  // Only what the slots route would have offered: not on a closed day, not
  // outside the opening hours, not off the slot grid.
  const timeProblem = await resourceTimeProblem(resource, startsAt, durationMinutes);
  if (timeProblem) {
    return bookingErrorResponse(
      timeProblem === "closed" ? "RESOURCE_CLOSED" : "RESOURCE_OUTSIDE_HOURS",
      400,
      lang,
      undefined,
      CORS,
    );
  }

  // No activity while an event closes the whole house (VG-05): the slots
  // route shows these times as taken.
  if (inHouseBlock(await loadHouseBlocks(restaurant.id, startsAt, endsAt), startsAt, endsAt)) {
    return bookingErrorResponse("EVENT_BLOCKED", 409, lang, undefined, CORS);
  }

  // A linked table reservation must belong to this restaurant.
  const linkedReservationId = data.linkedReservationId ?? null;
  if (linkedReservationId) {
    const [linked] = await db
      .select({ id: reservations.id })
      .from(reservations)
      .where(
        and(
          eq(reservations.id, linkedReservationId),
          eq(reservations.restaurantId, restaurant.id),
        ),
      )
      .limit(1);
    if (!linked) {
      return bookingErrorResponse(
        "RESOURCE_LINKED_RESERVATION_INVALID",
        400,
        lang,
        undefined,
        CORS,
      );
    }
  }

  const email = data.email.trim().toLowerCase();
  const quantity = Math.max(1, resource.quantity);
  const bufferMs = resource.bufferMinutes * 60_000;

  const priceCents = computeResourcePriceCents({
    priceMode: resource.priceMode,
    priceCents: resource.priceCents,
    durationMinutes,
    partySize: data.partySize,
  });

  const byRequest = resource.confirmationMode === "request";
  // Paid with the booking, or after the yes to a request. Nothing is sold
  // while the restaurant's account takes no money.
  const online = resource.paymentMode === "online" && priceCents > 0;
  const paysNow = online && !byRequest;
  const { account, usable } = paysNow && paymentsConfigured() ? await accountForPayment(restaurant.orgId) : { account: null, usable: false };
  if (online && !(paysNow ? usable : await canSell(restaurant.orgId))) {
    return bookingErrorResponse("TICKETS_UNAVAILABLE", 409, lang, undefined, CORS);
  }
  const status = byRequest || paysNow ? "pending" : "confirmed";

  let created: { booking: typeof resourceBookings.$inferSelect; guest: typeof guests.$inferSelect; paymentLink: PaymentLink | null };

  try {
    created = await db.transaction(async (tx) => {
      // Serialise bookings of this activity on the days it touches so the
      // unit count below and the insert are atomic.
      for (const lock of resourceLocks(resource, candidate)) await tx.execute(lock);

      // Pressed again after a lost answer: the same browser goes on with its
      // own payment, which holds the unit it would find taken below.
      const own = paysNow && data.browserKey ? await ownActivityBooking(tx, data.browserKey, { resourceId: resource.id, startsAt, endsAt, partySize: data.partySize }) : null;
      if (own) return own;

      // Candidate rows from a slightly wider window; the exact overlap
      // semantics (buffer after both bookings, strict comparison) live in
      // lib/availability so the public slots endpoint agrees with us.
      const overlapWindowStart = new Date(startsAt.getTime() - bufferMs);
      const overlapWindowEnd = new Date(endsAt.getTime() + bufferMs);
      const nearbyBookings = await tx
        .select({
          startsAt: resourceBookings.startsAt,
          endsAt: resourceBookings.endsAt,
        })
        .from(resourceBookings)
        .where(
          and(
            eq(resourceBookings.resourceId, resource.id),
            sql`${resourceBookings.status} NOT IN ('cancelled', 'no_show')`,
            lt(resourceBookings.startsAt, overlapWindowEnd),
            gt(resourceBookings.endsAt, overlapWindowStart),
          ),
        );
      if (unitsInUse(nearbyBookings, candidate, resource.bufferMinutes) >= quantity) {
        throw BookingConflictError.code("RESOURCE_SLOT_TAKEN", lang);
      }

      const nearbyBlocks = await tx
        .select({ startsAt: resourceBlocks.startsAt, endsAt: resourceBlocks.endsAt })
        .from(resourceBlocks)
        .where(
          and(
            eq(resourceBlocks.resourceId, resource.id),
            lt(resourceBlocks.startsAt, overlapWindowEnd),
            gt(resourceBlocks.endsAt, startsAt),
          ),
        );
      if (nearbyBlocks.some((b) => resourceBlockConflicts(b, candidate, resource.bufferMinutes))) {
        throw BookingConflictError.code("RESOURCE_BLOCKED", lang);
      }

      // Find or create guest (per-restaurant) without a select/insert race.
      await tx
        .insert(guests)
        .values({
          restaurantId: restaurant.id,
          firstName: data.firstName,
          lastName: data.lastName,
          email,
          phone: data.phone ?? "",
        })
        .onConflictDoNothing({ target: [guests.restaurantId, guests.email] });
      const [guest] = await tx
        .select()
        .from(guests)
        .where(and(eq(guests.restaurantId, restaurant.id), eq(guests.email, email)))
        .limit(1);
      if (!guest) {
        throw new Error("guest upsert failed");
      }

      const [booking] = await tx
        .insert(resourceBookings)
        .values({
          restaurantId: restaurant.id,
          resourceId: resource.id,
          guestId: guest.id,
          linkedReservationId,
          startsAt,
          endsAt,
          partySize: data.partySize,
          status,
          waitingFor: paysNow ? "payment" : null,
          priceCents,
          notes: data.notes ?? null,
          source: "online",
          lang: formLang,
        })
        .returning();
      let paymentLink: PaymentLink | null = null;
      if (paysNow) {
        if (!account || !(await accountStillThere(tx, account))) throw BookingConflictError.code("TICKETS_UNAVAILABLE", lang);
        paymentLink = await openPayment(tx, {
          restaurantId: restaurant.id,
          subject: { type: "activity", id: booking.id },
          guestId: guest.id,
          terms: activityTerms(resource, booking, { lang, smallBusiness: await isSmallBusiness(restaurant.orgId, tx), now }),
          account,
          usable: true,
          browserKey: data.browserKey,
          now,
        });
      }

      await recordEvent(
        { guest: { id: guest.id, firstName: guest.firstName, lastName: guest.lastName } },
        {
          action: "resource.booking.created",
          restaurantId: restaurant.id,
          organisationId: restaurant.orgId,
          entity: {
            type: "resource_booking",
            id: booking.id,
            label: `${shortGuestName(guest)}, ${resource.name}, ${shortDate(dateStrInTz(startsAt))} ${timeStrInTz(startsAt)} Uhr`,
          },
          changes: initial(booking, ["status", "partySize"]),
          realtime: { date: dateStrInTz(startsAt) },
          // The restaurant hears of it when it is paid (lib/tickets/settle.ts).
          ...(paysNow ? { summary: `Buchung angelegt, wartet auf die Zahlung: ${shortGuestName(guest)}, ${resource.name}`, mail: null } : {}),
        },
        tx,
      );
      if (!paysNow) await queueActivityMail(tx, byRequest ? "activity.received" : "activity.confirmed", booking);

      return { booking, guest, paymentLink };
    });
  } catch (err) {
    if (err instanceof BookingConflictError) {
      return bookingErrorResponse(err.code, err.status, lang, err.params, CORS);
    }
    throw err;
  }

  const { booking, paymentLink } = created;
  const payment = paymentLink && (await guestPayment(paymentLink, slug));
  if (!paymentLink) dispatchActivityBooking(restaurant.id, { resource, guest: created.guest }, null, booking, "guest");

  return Response.json(
    {
      success: true,
      booking: {
        id: booking.id,
        status: booking.status,
        startsAt: booking.startsAt,
        endsAt: booking.endsAt,
        priceCents: booking.priceCents,
      },
      ...(payment ? { payment } : {}),
    },
    { headers: CORS, status: 201 },
  );
}
