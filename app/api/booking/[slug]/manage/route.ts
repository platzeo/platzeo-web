import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  restaurants,
  guests,
  tables,
  resources,
  resourceBookings,
  resourceBookingManageTokens,
  events,
  eventSignups,
} from "@/lib/db/schema";
import { eq, and, inArray } from "drizzle-orm";
import { queueActivityMail, queueReservationMail, queueSignupMail } from "@/lib/events/mail/guest-queue";
import { dispatchActivityBooking, dispatchSignup, dispatchWebhook } from "@/lib/webhooks";
import { change, recordEvent, shortGuestName } from "@/lib/events";
import { shortDate } from "@/lib/events/diff";
import { clientIp, hashToken } from "@/lib/security";
import { isDeclinedReservation } from "@/lib/reservation-declined";
import { rateLimitDb } from "@/lib/api-rate-limit";
import {
  bookingErrorResponse,
  requestedBookingLang,
  resolveBookingLang,
  type BookingErrorCode,
  type BookingErrorParams,
  type BookingLang,
} from "@/lib/booking-errors";
import { awaitsVerification, changeReservation, markGuestComing } from "@/lib/reservation-change";
import { changeByGuest, openChangeRequests, withdrawChangeRequest } from "@/lib/guest-change";
import { hasPayment } from "@/lib/guest-change/payment";
import { changeDeadline, changeRefusal } from "@/lib/guest-change/rules";
import { reservationOfToken } from "@/lib/guest-change/token";
import { bookingFieldErrors } from "@/lib/booking-errors";
import { guestChangeSchema } from "@/lib/validations";
import { largestGroup } from "@/lib/public-restaurant";
import { dateStrInTz, timeStrInTz } from "@/lib/dates";
import {
  cancelDeadline,
  cancelRefusal,
  eventSignupIdFromToken,
  manageLinkExpired,
  reservationStart,
  type CancelRefusal,
  type ManageKind,
} from "@/lib/manage-links";
import { guestLangOf } from "@/lib/guest-language";
import { managePayment } from "@/lib/payments/manage";
import { cancelUntilOf, ticketCancelled, ticketSmaller } from "@/lib/tickets/cancel";
import { lockSubject } from "@/lib/payments/subjects";
import { guestTicket } from "@/lib/tickets/manage";

/**
 * The manage page is reached via an e-mailed link, so the restaurant (and
 * therefore its booking language) is only known once the token resolves.
 * Errors before that point fall back to German; a cheap slug lookup would
 * let a probing client learn a restaurant's language, which is harmless, so
 * we do it for the token errors that guests actually see.
 */
async function langForSlug(slug: string, requested: BookingLang | null = null): Promise<BookingLang> {
  // The language the caller asked for (`?lang=en`) comes first.
  if (requested) return requested;
  const [row] = await db
    .select({ bookingLanguage: restaurants.bookingLanguage })
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);
  return resolveBookingLang(row?.bookingLanguage);
}

/** What the page shows of the restaurant: public data, in its booking look. */
const RESTAURANT_COLUMNS = {
  id: restaurants.id,
  orgId: restaurants.orgId,
  slug: restaurants.slug,
  name: restaurants.name,
  address: restaurants.address,
  city: restaurants.city,
  phone: restaurants.phone,
  email: restaurants.email,
  primaryColor: restaurants.primaryColor,
  logoUrl: restaurants.logoUrl,
  heroImageUrl: restaurants.heroImageUrl,
  themeMode: restaurants.themeMode,
  fontFamily: restaurants.fontFamily,
  cornerRadius: restaurants.cornerRadius,
  buttonStyle: restaurants.buttonStyle,
  heroStyle: restaurants.heroStyle,
  customCss: restaurants.customCss,
  pageTitle: restaurants.pageTitle,
  welcomeText: restaurants.welcomeText,
  bookingLanguage: restaurants.bookingLanguage,
  // What a change can be made to (lib/guest-change).
  minPartySize: restaurants.minPartySize,
  maxPartySize: restaurants.maxPartySize,
  maxAdvanceDays: restaurants.maxAdvanceDays,
  guestChangeHours: restaurants.guestChangeHours,
  groupRequestsEnabled: restaurants.groupRequestsEnabled,
};

type RestaurantRow = Awaited<ReturnType<typeof loadRestaurant>>;

/** The restaurant a booking belongs to, only under the slug in the URL. */
async function loadRestaurant(restaurantId: string, slug: string) {
  const [row] = await db
    .select(RESTAURANT_COLUMNS)
    .from(restaurants)
    .where(and(eq(restaurants.id, restaurantId), eq(restaurants.slug, slug)))
    .limit(1);
  return row ?? null;
}

function publicRestaurant(restaurant: NonNullable<RestaurantRow>) {
  // Internal ids stay on the server, and so does the restaurant's e-mail
  // address: it is only read for the Reply-To of the mails sent from here.
  const { id: _id, orgId: _orgId, email: _email, ...rest } = restaurant;
  void _id;
  void _orgId;
  void _email;
  return rest;
}

const REFUSAL_CODES: Record<CancelRefusal, BookingErrorCode> = {
  already_cancelled: "ALREADY_CANCELLED",
  not_allowed: "CANCELLATION_NOT_ALLOWED",
  too_late: "CANCELLATION_TOO_LATE",
};

function refusalResponse(refusal: CancelRefusal, lang: BookingLang, hours?: number | null) {
  const params: BookingErrorParams | undefined =
    refusal === "too_late" && hours && hours > 0 ? { hours } : undefined;
  return bookingErrorResponse(REFUSAL_CODES[refusal], 400, lang, params);
}

/** What a guest may do with the booking right now. */
function cancelState(
  booking: { status: string; startsAt: Date; cancellationHours?: number | null; cancelUntil?: Date | null },
  now: Date,
) {
  return {
    canCancel: cancelRefusal(booking, now) === null,
    cancelUntil: cancelDeadline(booking).toISOString(),
  };
}

type TokenInput = { kind: ManageKind; token: string };

/** The kind of booking and its token, from the query or the body. */
function readToken(source: {
  token?: unknown;
  resource_token?: unknown;
  resourceToken?: unknown;
  event_token?: unknown;
  eventToken?: unknown;
  kind?: unknown;
}): TokenInput | null {
  const text = (v: unknown) => (typeof v === "string" && v.length > 0 && v.length <= 512 ? v : null);
  const resource = text(source.resource_token) ?? text(source.resourceToken);
  if (resource) return { kind: "resource", token: resource };
  const event = text(source.event_token) ?? text(source.eventToken);
  if (event) return { kind: "event", token: event };
  const token = text(source.token);
  if (!token) return null;
  const kind = source.kind === "resource" || source.kind === "event" ? source.kind : "reservation";
  return { kind, token };
}

// ─── Lookups ────────────────────────────────────────────────────────

const findReservation = (token: string) => reservationOfToken(token);

async function findResourceBooking(token: string) {
  const [manageToken] = await db
    .select()
    .from(resourceBookingManageTokens)
    .where(eq(resourceBookingManageTokens.token, hashToken(token)))
    .limit(1);
  if (!manageToken) return null;
  const [row] = await db
    .select({ booking: resourceBookings, resource: resources })
    .from(resourceBookings)
    .innerJoin(resources, eq(resources.id, resourceBookings.resourceId))
    .where(eq(resourceBookings.id, manageToken.bookingId))
    .limit(1);
  return row ?? null;
}

async function findEventSignup(token: string) {
  const signupId = eventSignupIdFromToken(token);
  if (!signupId) return null;
  const [row] = await db
    .select({ signup: eventSignups, event: events })
    .from(eventSignups)
    .innerJoin(events, eq(events.id, eventSignups.eventId))
    .where(eq(eventSignups.id, signupId))
    .limit(1);
  return row ?? null;
}

/**
 * GET /api/booking/[slug]/manage?token=… | resource_token=… | event_token=…
 *
 * Of the guest only the first name. A link lives in an old mail, which is
 * passed on, and after two records were merged it belongs to a guest whose
 * address and number the person with the link may never have seen.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  // The language the caller asked for (`?lang=en`); see langForSlug.
  const requested = requestedBookingLang(request);
  const query = request.nextUrl.searchParams;
  const input = readToken({
    token: query.get("token"),
    resource_token: query.get("resource_token"),
    event_token: query.get("event_token"),
  });

  if (!input) {
    return bookingErrorResponse("TOKEN_REQUIRED", 400, requested ?? "de");
  }

  const ip = clientIp(request);
  const rl = await rateLimitDb(`manage:get:${ip}`, 30, 60_000);
  if (!rl.ok) {
    return bookingErrorResponse("RATE_LIMITED", 429, requested ?? "de", undefined, {
      "Retry-After": String(rl.retryAfter),
    });
  }

  const now = new Date();

  if (input.kind === "resource") {
    const found = await findResourceBooking(input.token);
    if (!found) return bookingErrorResponse("TOKEN_INVALID", 404, await langForSlug(slug, requested));
    const { booking, resource } = found;
    const restaurant = await loadRestaurant(booking.restaurantId, slug);
    if (!restaurant) return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, await langForSlug(slug, requested));
    const lang = guestLangOf(booking, restaurant.bookingLanguage);
    if (manageLinkExpired(booking.startsAt, now)) {
      return bookingErrorResponse("TOKEN_EXPIRED", 410, lang);
    }
    const [guest] = await db
      .select({ firstName: guests.firstName })
      .from(guests)
      .where(eq(guests.id, booking.guestId))
      .limit(1);
    const cancelUntil = await cancelUntilOf(db, { type: "activity", row: booking, resource });
    return Response.json({
      kind: "resource",
      booking: {
        id: booking.id,
        resourceName: resource.name,
        date: dateStrInTz(booking.startsAt),
        time: timeStrInTz(booking.startsAt),
        endTime: timeStrInTz(booking.endsAt),
        startsAt: booking.startsAt,
        endsAt: booking.endsAt,
        partySize: booking.partySize,
        status: booking.status,
        notes: booking.notes,
        priceCents: booking.priceCents,
        cancellationHours: cancelUntil ? null : resource.cancellationHours,
      },
      guest: guest ?? null,
      restaurant: publicRestaurant(restaurant),
      ticket: await guestTicket({ type: "activity", row: booking, resource }, lang, now),
      ...cancelState(
        { status: booking.status, startsAt: booking.startsAt, cancellationHours: resource.cancellationHours, cancelUntil },
        now,
      ),
    });
  }

  if (input.kind === "event") {
    const found = await findEventSignup(input.token);
    if (!found) return bookingErrorResponse("TOKEN_INVALID", 404, await langForSlug(slug, requested));
    const { signup, event } = found;
    const restaurant = await loadRestaurant(event.restaurantId, slug);
    if (!restaurant) return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, await langForSlug(slug, requested));
    const lang = guestLangOf(signup, restaurant.bookingLanguage);
    if (manageLinkExpired(event.startsAt, now)) {
      return bookingErrorResponse("TOKEN_EXPIRED", 410, lang);
    }
    return Response.json({
      kind: "event",
      signup: {
        id: signup.id,
        eventTitle: event.title,
        date: dateStrInTz(event.startsAt),
        time: timeStrInTz(event.startsAt),
        startsAt: event.startsAt,
        endsAt: event.endsAt,
        partySize: signup.partySize,
        status: signup.status,
        notes: signup.notes,
        priceCents: event.signupPriceCents,
      },
      guest: { firstName: signup.firstName },
      restaurant: publicRestaurant(restaurant),
      ticket: await guestTicket({ type: "signup", row: signup, event }, lang, now),
      ...cancelState({ status: signup.status, startsAt: event.startsAt }, now),
    });
  }

  const reservation = await findReservation(input.token);
  if (!reservation) {
    return bookingErrorResponse("TOKEN_INVALID", 404, await langForSlug(slug, requested));
  }

  const restaurant = await loadRestaurant(reservation.restaurantId, slug);
  if (!restaurant) {
    return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, await langForSlug(slug, requested));
  }
  const lang = guestLangOf(reservation, restaurant.bookingLanguage);
  const startsAt = reservationStart(reservation);
  if (manageLinkExpired(startsAt, now)) {
    return bookingErrorResponse("TOKEN_EXPIRED", 410, lang);
  }

  const [guest] = await db
    .select({ firstName: guests.firstName })
    .from(guests)
    .where(eq(guests.id, reservation.guestId))
    .limit(1);

  const [table] = reservation.tableId
    ? await db
        .select({ name: tables.name })
        .from(tables)
        .where(eq(tables.id, reservation.tableId))
        .limit(1)
    : [null];

  // A request the restaurant turned down is stored as cancelled. The guest
  // did not cancel anything, so the page must not say so (V2A-401).
  const declined =
    reservation.status === "cancelled" &&
    (await isDeclinedReservation(reservation.restaurantId, reservation.id));

  const changeRefused = changeRefusal(reservation, restaurant, now, {
    awaitingGuest: await awaitsVerification(db, reservation.id),
    hasPayment: await hasPayment(db, reservation.id),
  });

  return Response.json({
    kind: "reservation",
    change: {
      allowed: changeRefused === null,
      /** Why not, as a code of lib/booking-errors.ts. */
      refusal: changeRefused,
      until: changeDeadline(startsAt, restaurant.guestChangeHours).toISOString(),
      /** What the guest asked for and the restaurant has not answered. */
      request: (await openChangeRequests([reservation.id])).get(reservation.id) ?? null,
    },
    reservation: {
      id: reservation.id,
      revision: reservation.revision,
      coming: reservation.guestComingAt !== null,
      date: reservation.date,
      // "19:00", not the "19:00:00" the time column returns.
      time: reservation.time.slice(0, 5),
      partySize: reservation.partySize,
      durationMinutes: reservation.durationMinutes,
      status: reservation.status,
      declined,
      occasion: reservation.occasion,
      notes: reservation.notes,
      customFields: reservation.customFields ?? [],
    },
    guest,
    table: table ? { name: table.name } : null,
    // `groupMax`: up to so many guests the restaurant answers a request.
    restaurant: { ...publicRestaurant(restaurant), groupMax: await largestGroup(restaurant) },
    /** The card or deposit in sentences for the page (lib/payments/manage.ts), or null. */
    payment: await managePayment(reservation, lang, now),
    ...cancelState({ status: reservation.status, startsAt }, now),
  });
}

/**
 * POST /api/booking/[slug]/manage { token, action }
 *   cancel            a reservation, an activity booking or an event sign-up
 *   fewer             an event sign-up for `partySize` people, fewer than before
 *   change            another day, time or number of guests, `asRequest` to ask
 *                     the restaurant when it is not possible at once, then
 *                     with `terms`, the id of those the 409 showed, if any
 *   withdraw_change   take back what was asked
 *   coming            the answer to the reminder, `partySize` when fewer
 *                     guests come than were expected. Never on a GET: a mail
 *                     scanner that opens the link must not answer.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  // The language the caller asked for (`?lang=en`); see langForSlug.
  const requested = requestedBookingLang(request);
  let body: Record<string, unknown> | null;
  try {
    const parsed: unknown = await request.json();
    body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return bookingErrorResponse("INVALID_JSON", 400, requested ?? "de");
  }

  const input = body ? readToken(body) : null;
  if (!input) {
    return bookingErrorResponse("TOKEN_REQUIRED", 400, requested ?? "de");
  }

  const action = body?.action;
  const known = action === "cancel" || (input.kind === "event" && action === "fewer") || (input.kind === "reservation" && RESERVATION_ACTIONS.has(action as string));
  if (!known) return bookingErrorResponse("INVALID_ACTION", 400, requested ?? "de");

  const ip = clientIp(request);
  const rl = await rateLimitDb(`manage:cancel:${ip}`, 10, 60_000);
  if (!rl.ok) {
    return bookingErrorResponse("RATE_LIMITED", 429, requested ?? "de", undefined, {
      "Retry-After": String(rl.retryAfter),
    });
  }

  if (input.kind === "resource") return cancelResourceBooking(slug, input.token, requested);
  if (input.kind === "event") {
    return action === "fewer" ? fewerPeople(slug, input.token, body?.partySize, requested) : cancelEventSignup(slug, input.token, requested);
  }

  const reservation = await findReservation(input.token);
  if (!reservation) {
    return bookingErrorResponse("TOKEN_INVALID", 404, await langForSlug(slug, requested));
  }

  // Verify restaurant slug matches
  const restaurant = await loadRestaurant(reservation.restaurantId, slug);
  if (!restaurant) {
    return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, await langForSlug(slug, requested));
  }
  // Errors and the cancellation mail in the language the guest booked in.
  const lang = guestLangOf(reservation, restaurant.bookingLanguage);

  const now = new Date();
  const startsAt = reservationStart(reservation);
  if (manageLinkExpired(startsAt, now)) {
    return bookingErrorResponse("TOKEN_EXPIRED", 410, lang);
  }
  if (action === "change") return changeBooking(restaurant.id, reservation.id, body, lang);
  if (action === "withdraw_change") {
    // The restaurant was faster: the page shows what it answered.
    if (!(await withdrawChangeRequest(restaurant.id, reservation.id))) return bookingErrorResponse("CHANGE_STALE", 409, lang);
    return Response.json({ status: "withdrawn" });
  }
  if (action === "coming") {
    if (reservation.status !== "confirmed" || startsAt <= now) return bookingErrorResponse("CHANGE_NOT_ALLOWED", 400, lang);
    // "Wir kommen, aber nur zu dritt": fewer guests are always fine.
    const partySize = body?.partySize;
    if (typeof partySize === "number" && partySize < reservation.partySize) {
      const visit = { date: reservation.date, time: reservation.time.slice(0, 5), partySize };
      const changed = await changeBooking(restaurant.id, reservation.id, { ...visit, revision: body?.revision }, lang);
      if (!changed.ok) return changed;
    }
    await markGuestComing(restaurant.id, reservation.id, now);
    return Response.json({ status: "coming" });
  }

  // Only pending and confirmed reservations, and only before they start.
  const refusal = cancelRefusal({ status: reservation.status, startsAt }, now);
  if (refusal) return refusalResponse(refusal, lang);

  // Decided once more on the locked row: staff may have moved or ended the
  // visit since the guest opened the page, and a double click cancels once.
  const result = await changeReservation({
    restaurantId: restaurant.id,
    id: reservation.id,
    by: { guest: null },
    patch: (current) =>
      cancelRefusal({ status: current.status, startsAt: reservationStart(current) }, now) ? null : { status: "cancelled" },
    also: async (tx, { after }) => {
      await queueReservationMail(tx, "reservation.cancelled", after, { moment: after.updatedAt, noText: true });
    },
  });
  if (!result.ok) {
    const late =
      result.reason === "not_applicable" &&
      cancelRefusal({ status: result.current.status, startsAt: reservationStart(result.current) }, now);
    return late ? refusalResponse(late, lang) : bookingErrorResponse("ALREADY_CANCELLED", 400, lang);
  }
  const updated = result.after;

  const [guest] = await db
    .select()
    .from(guests)
    .where(eq(guests.id, reservation.guestId))
    .limit(1);

  dispatchWebhook({
    restaurantId: restaurant.id,
    event: "reservation.cancelled",
    data: { reservation: updated, guest: guest ?? null, source: "guest_self_service" },
  });
  dispatchWebhook({
    restaurantId: restaurant.id,
    event: "reservation.updated",
    data: { reservation: updated },
  });

  // The page needs the new status; the row itself stays on the server.
  return Response.json({
    status: "cancelled",
    reservation: { id: updated.id, status: updated.status },
    payment: await managePayment(updated, lang, now),
  });
}

const RESERVATION_ACTIONS = new Set(["change", "withdraw_change", "coming"]);

/** Another day, time or number of guests (lib/guest-change). */
async function changeBooking(
  restaurantId: string,
  reservationId: string,
  body: unknown,
  lang: BookingLang,
): Promise<Response> {
  const parsed = guestChangeSchema.safeParse(body);
  if (!parsed.success) {
    return bookingErrorResponse("VALIDATION_FAILED", 400, lang, undefined, undefined, bookingFieldErrors(parsed.error, lang));
  }
  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.id, restaurantId)).limit(1);
  const { asRequest, terms, revision, ...wish } = parsed.data;
  const result = await changeByGuest(restaurant, reservationId, wish, { lang, asRequest, termsRead: terms, revision });
  switch (result.kind) {
    case "changed":
      dispatchWebhook({ restaurantId, event: "reservation.updated", data: { reservation: result.after } });
      return Response.json({ status: "changed" });
    case "requested":
      return Response.json({ status: "requested" });
    case "ask":
      // Nothing was changed. The page offers to send it as a request.
      return bookingErrorResponse("NO_TABLES_AVAILABLE", 409, lang, undefined, undefined, { canRequest: true, reason: result.reason, terms: result.terms });
    case "refused":
      return bookingErrorResponse(result.code, result.code === "RESERVATION_NOT_FOUND" ? 404 : 400, lang, result.params);
  }
}

async function cancelResourceBooking(slug: string, token: string, requested: BookingLang | null): Promise<Response> {
  const found = await findResourceBooking(token);
  if (!found) return bookingErrorResponse("TOKEN_INVALID", 404, await langForSlug(slug, requested));
  const { booking, resource } = found;
  const restaurant = await loadRestaurant(booking.restaurantId, slug);
  if (!restaurant) return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, await langForSlug(slug, requested));
  const lang = guestLangOf(booking, restaurant.bookingLanguage);

  const now = new Date();
  if (manageLinkExpired(booking.startsAt, now)) {
    return bookingErrorResponse("TOKEN_EXPIRED", 410, lang);
  }
  const [guest] = await db.select().from(guests).where(eq(guests.id, booking.guestId)).limit(1);

  const result = await db.transaction(async (tx) => {
    // As it is now: the payment may have arrived while the page was open.
    const subject = await lockSubject(tx, "activity", booking.id);
    if (subject?.type !== "activity") return null;
    const { row: before } = subject;
    const cancelUntil = await cancelUntilOf(tx, subject);
    const { cancellationHours } = subject.resource;
    const refusal = cancelRefusal({ status: before.status, startsAt: before.startsAt, cancellationHours, cancelUntil }, now);
    if (refusal) return { refusal, hours: cancelUntil ? null : cancellationHours };
    const [row] = await tx
      .update(resourceBookings)
      .set({ status: "cancelled", waitingFor: null, updatedAt: new Date() })
      .where(eq(resourceBookings.id, before.id))
      .returning();
    await ticketCancelled(tx, subject, { by: { guest: null }, now });
    await recordEvent(
      { guest: guest ? { id: guest.id, firstName: guest.firstName, lastName: guest.lastName } : null },
      {
        action: "resource.booking.cancelled",
        restaurantId: restaurant.id,
        organisationId: restaurant.orgId,
        entity: {
          type: "resource_booking",
          id: row.id,
          label: `${guest ? shortGuestName(guest) + ", " : ""}${resource.name}, ${shortDate(dateStrInTz(row.startsAt))} ${timeStrInTz(row.startsAt)} Uhr`,
        },
        changes: change("status", before.status, row.status),
        realtime: { date: dateStrInTz(row.startsAt) },
      },
      tx,
    );
    await queueActivityMail(tx, "activity.cancelled", row);
    return { before, updated: row };
  });
  if (!result) return bookingErrorResponse("ALREADY_CANCELLED", 400, lang);
  if (result.refusal) return refusalResponse(result.refusal, lang, result.hours);

  const { before, updated } = result;
  if (before.waitingFor !== "payment") dispatchActivityBooking(restaurant.id, { resource, guest }, before, updated, "guest");
  return Response.json({
    status: "cancelled",
    booking: { id: updated.id, status: updated.status },
    ticket: await guestTicket({ type: "activity", row: updated, resource }, lang, now),
  });
}

async function cancelEventSignup(slug: string, token: string, requested: BookingLang | null): Promise<Response> {
  const found = await findEventSignup(token);
  if (!found) return bookingErrorResponse("TOKEN_INVALID", 404, await langForSlug(slug, requested));
  const { signup, event } = found;
  const restaurant = await loadRestaurant(event.restaurantId, slug);
  if (!restaurant) return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, await langForSlug(slug, requested));
  const lang = guestLangOf(signup, restaurant.bookingLanguage);

  const now = new Date();
  if (manageLinkExpired(event.startsAt, now)) {
    return bookingErrorResponse("TOKEN_EXPIRED", 410, lang);
  }
  const refusal = cancelRefusal({ status: signup.status, startsAt: event.startsAt }, now);
  if (refusal) return refusalResponse(refusal, lang);

  const updated = await db.transaction(async (tx) => {
    // As it is now: the event may have been moved while the page was open.
    const subject = await lockSubject(tx, "signup", signup.id);
    if (subject?.type !== "signup") return undefined;
    const [row] = await tx
      .update(eventSignups)
      .set({ status: "cancelled", waitingFor: null, updatedAt: new Date() })
      .where(
        and(eq(eventSignups.id, signup.id), inArray(eventSignups.status, ["pending", "confirmed"])),
      )
      .returning();
    if (row) {
      await ticketCancelled(tx, subject, { by: { guest: null }, now });
      await recordEvent(
        { guest: { firstName: row.firstName, lastName: row.lastName } },
        {
          action: "event.signup.updated",
          restaurantId: restaurant.id,
          organisationId: restaurant.orgId,
          entity: {
            type: "event_signup",
            id: row.id,
            label: `${shortGuestName(row)}, ${event.title}`,
          },
          summary: `Anmeldung storniert: ${shortGuestName(row)}, ${event.title}`,
          changes: change("status", signup.status, row.status),
        },
        tx,
      );
      await queueSignupMail(tx, "signup.cancelled", restaurant.id, event, row);
    }
    return row;
  });
  if (!updated) return bookingErrorResponse("ALREADY_CANCELLED", 400, lang);

  if (signup.waitingFor !== "payment") dispatchSignup(restaurant.id, event, signup, updated, "guest");
  return Response.json({
    status: "cancelled",
    signup: { id: updated.id, status: updated.status },
    ticket: await guestTicket({ type: "signup", row: updated, event }, lang, now),
  });
}

/** Somebody of the party stays at home. What was paid for them goes back until the deadline. */
async function fewerPeople(slug: string, token: string, wanted: unknown, requested: BookingLang | null): Promise<Response> {
  const found = await findEventSignup(token);
  if (!found) return bookingErrorResponse("TOKEN_INVALID", 404, await langForSlug(slug, requested));
  const { event } = found;
  const restaurant = await loadRestaurant(event.restaurantId, slug);
  if (!restaurant) return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, await langForSlug(slug, requested));
  const lang = guestLangOf(found.signup, restaurant.bookingLanguage);
  const now = new Date();
  if (manageLinkExpired(event.startsAt, now)) return bookingErrorResponse("TOKEN_EXPIRED", 410, lang);
  const partySize = typeof wanted === "number" && Number.isInteger(wanted) && wanted > 0 ? wanted : null;

  const result = await db.transaction(async (tx) => {
    const subject = await lockSubject(tx, "signup", found.signup.id);
    if (subject?.type !== "signup") return null;
    const { row: before } = subject;
    if (!partySize || before.status !== "confirmed" || subject.event.startsAt <= now || partySize >= before.partySize) return null;
    const [after] = await tx.update(eventSignups).set({ partySize, updatedAt: now }).where(eq(eventSignups.id, before.id)).returning();
    const by = { guest: { firstName: after.firstName, lastName: after.lastName } };
    await ticketSmaller(tx, subject, partySize, { by, now });
    await recordEvent(
      by,
      {
        action: "event.signup.updated",
        restaurantId: restaurant.id,
        organisationId: restaurant.orgId,
        entity: { type: "event_signup", id: after.id, label: `${shortGuestName(after)}, ${event.title}` },
        changes: change("partySize", before.partySize, after.partySize),
      },
      tx,
    );
    return { before, after };
  });
  if (!result) return bookingErrorResponse("CHANGE_NOT_ALLOWED", 400, lang);
  dispatchSignup(restaurant.id, event, result.before, result.after, "guest");
  return Response.json({ status: "changed" });
}
