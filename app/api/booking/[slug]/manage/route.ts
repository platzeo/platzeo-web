import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  restaurants,
  reservations,
  guests,
  tables,
  reservationManageTokens,
  resources,
  resourceBookings,
  resourceBookingManageTokens,
  events,
  eventSignups,
} from "@/lib/db/schema";
import { eq, and, inArray } from "drizzle-orm";
import {
  sendBookingCancelledEmail,
  sendEventSignupCancelledEmail,
  sendResourceBookingCancelledEmail,
} from "@/lib/email";
import { dispatchWebhook } from "@/lib/webhooks";
import { change, recordEvent, recordReservationChanged, shortGuestName } from "@/lib/events";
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
import { releaseReservationQuota } from "@/lib/billing/quota";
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
import { formatRestaurantAddress } from "@/lib/restaurant-address";
import { guestLangOf } from "@/lib/guest-language";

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
  booking: { status: string; startsAt: Date; cancellationHours?: number | null },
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

async function findReservation(token: string) {
  const [manageToken] = await db
    .select()
    .from(reservationManageTokens)
    .where(eq(reservationManageTokens.token, hashToken(token)))
    .limit(1);
  if (!manageToken) return null;
  const [reservation] = await db
    .select()
    .from(reservations)
    .where(eq(reservations.id, manageToken.reservationId))
    .limit(1);
  return reservation ?? null;
}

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

/** GET /api/booking/[slug]/manage?token=… | resource_token=… | event_token=… */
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
      .select({
        firstName: guests.firstName,
        lastName: guests.lastName,
        email: guests.email,
        phone: guests.phone,
      })
      .from(guests)
      .where(eq(guests.id, booking.guestId))
      .limit(1);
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
        cancellationHours: resource.cancellationHours,
      },
      guest: guest ?? null,
      restaurant: publicRestaurant(restaurant),
      ...cancelState(
        { status: booking.status, startsAt: booking.startsAt, cancellationHours: resource.cancellationHours },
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
      guest: {
        firstName: signup.firstName,
        lastName: signup.lastName,
        email: signup.email,
        phone: signup.phone,
      },
      restaurant: publicRestaurant(restaurant),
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
    .select({
      firstName: guests.firstName,
      lastName: guests.lastName,
      email: guests.email,
      phone: guests.phone,
    })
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

  return Response.json({
    kind: "reservation",
    reservation: {
      id: reservation.id,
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
    restaurant: publicRestaurant(restaurant),
    ...cancelState({ status: reservation.status, startsAt }, now),
  });
}

/** POST /api/booking/[slug]/manage - cancel a reservation, an activity booking or an event sign-up */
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

  if (body?.action !== "cancel") {
    return bookingErrorResponse("INVALID_ACTION", 400, requested ?? "de");
  }

  const ip = clientIp(request);
  const rl = await rateLimitDb(`manage:cancel:${ip}`, 10, 60_000);
  if (!rl.ok) {
    return bookingErrorResponse("RATE_LIMITED", 429, requested ?? "de", undefined, {
      "Retry-After": String(rl.retryAfter),
    });
  }

  if (input.kind === "resource") return cancelResourceBooking(slug, input.token, requested);
  if (input.kind === "event") return cancelEventSignup(slug, input.token, requested);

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
  // Only pending and confirmed reservations, and only before they start.
  const refusal = cancelRefusal({ status: reservation.status, startsAt }, now);
  if (refusal) return refusalResponse(refusal, lang);

  // Cancel the reservation. A reservation that was counted against the
  // monthly quota and is cancelled before its start gives its unit back
  // (decision B4); both happen in one transaction. The status condition makes
  // a double click cancel (and release) once.
  const updated = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(reservations)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(
        and(
          eq(reservations.id, reservation.id),
          inArray(reservations.status, ["pending", "confirmed"]),
        ),
      )
      .returning();
    if (row) await releaseReservationQuota(tx, row.id);
    if (row) await recordReservationChanged({ guest: null }, { before: reservation, after: row }, tx);
    return row;
  });
  if (!updated) {
    return bookingErrorResponse("ALREADY_CANCELLED", 400, lang);
  }

  // Fetch guest for email
  const [guest] = await db
    .select()
    .from(guests)
    .where(eq(guests.id, reservation.guestId))
    .limit(1);

  if (guest) {
    sendBookingCancelledEmail({
      guestEmail: guest.email,
      guestFirstName: guest.firstName,
      guestLastName: guest.lastName,
      restaurantName: restaurant.name,
      restaurantAddress: formatRestaurantAddress(restaurant.address, restaurant.city),
      restaurantPhone: restaurant.phone || "",
      restaurantId: restaurant.id,
      restaurantEmail: restaurant.email,
      date: reservation.date,
      time: reservation.time,
      partySize: reservation.partySize,
      lang,
      occasion: reservation.occasion,
      notes: reservation.notes,
      customFields: reservation.customFields,
    });
  }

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
  });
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
  const refusal = cancelRefusal(
    { status: booking.status, startsAt: booking.startsAt, cancellationHours: resource.cancellationHours },
    now,
  );
  if (refusal) return refusalResponse(refusal, lang, resource.cancellationHours);

  const [guest] = await db.select().from(guests).where(eq(guests.id, booking.guestId)).limit(1);

  const updated = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(resourceBookings)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(
        and(
          eq(resourceBookings.id, booking.id),
          inArray(resourceBookings.status, ["pending", "confirmed"]),
        ),
      )
      .returning();
    if (row) {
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
          changes: change("status", booking.status, row.status),
          realtime: { date: dateStrInTz(row.startsAt) },
        },
        tx,
      );
    }
    return row;
  });
  if (!updated) return bookingErrorResponse("ALREADY_CANCELLED", 400, lang);

  if (guest) {
    void sendResourceBookingCancelledEmail({
      to: guest.email,
      guestName: `${guest.firstName} ${guest.lastName}`,
      restaurantName: restaurant.name,
      restaurantPhone: restaurant.phone || "",
      restaurantId: restaurant.id,
      restaurantEmail: restaurant.email,
      resourceName: resource.name,
      startsAt: booking.startsAt,
      endsAt: booking.endsAt,
      partySize: booking.partySize,
      lang,
    }).catch((err) => console.error("resource cancellation mail failed", err));
  }

  return Response.json({ status: "cancelled", booking: { id: updated.id, status: updated.status } });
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
    const [row] = await tx
      .update(eventSignups)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(
        and(eq(eventSignups.id, signup.id), inArray(eventSignups.status, ["pending", "confirmed"])),
      )
      .returning();
    if (row) {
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
    }
    return row;
  });
  if (!updated) return bookingErrorResponse("ALREADY_CANCELLED", 400, lang);

  void sendEventSignupCancelledEmail({
    to: signup.email,
    guestName: `${signup.firstName} ${signup.lastName}`,
    restaurantName: restaurant.name,
    restaurantPhone: restaurant.phone || "",
    restaurantId: restaurant.id,
    restaurantEmail: restaurant.email,
    eventTitle: event.title,
    eventStartsAt: event.startsAt,
    eventEndsAt: event.endsAt,
    partySize: signup.partySize,
    lang,
  }).catch((err) => console.error("event cancellation mail failed", err));

  return Response.json({ status: "cancelled", signup: { id: updated.id, status: updated.status } });
}
