import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  restaurants,
  reservations,
  guests,
  tables,
  reservationManageTokens,
} from "@/lib/db/schema";
import { eq, and, inArray } from "drizzle-orm";
import { sendBookingCancelledEmail } from "@/lib/email";
import { dispatchWebhook } from "@/lib/webhooks";
import { recordReservationChanged } from "@/lib/events";
import { clientIp, hashToken } from "@/lib/security";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { bookingErrorResponse, resolveBookingLang } from "@/lib/booking-errors";
import { releaseReservationQuota } from "@/lib/billing/quota";

/**
 * The manage page is reached via an e-mailed link, so the restaurant (and
 * therefore its booking language) is only known once the token resolves.
 * Errors before that point fall back to German; a cheap slug lookup would
 * let a probing client learn a restaurant's language, which is harmless, so
 * we do it for the token errors that guests actually see.
 */
async function langForSlug(slug: string): Promise<"de" | "en"> {
  const [row] = await db
    .select({ bookingLanguage: restaurants.bookingLanguage })
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);
  return resolveBookingLang(row?.bookingLanguage);
}

/** GET /api/booking/[slug]/manage?token=xxx - fetch reservation details */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const token = request.nextUrl.searchParams.get("token");

  if (!token) {
    return bookingErrorResponse("TOKEN_REQUIRED", 400, "de");
  }

  const ip = clientIp(request);
  const rl = await rateLimitDb(`manage:get:${ip}`, 30, 60_000);
  if (!rl.ok) {
    return bookingErrorResponse("RATE_LIMITED", 429, "de", undefined, {
      "Retry-After": String(rl.retryAfter),
    });
  }

  // Look up token (stored hashed at rest)
  const [manageToken] = await db
    .select()
    .from(reservationManageTokens)
    .where(eq(reservationManageTokens.token, hashToken(token)))
    .limit(1);

  if (!manageToken) {
    return bookingErrorResponse("TOKEN_INVALID", 404, await langForSlug(slug));
  }

  // Fetch reservation with guest and restaurant
  const [reservation] = await db
    .select()
    .from(reservations)
    .where(eq(reservations.id, manageToken.reservationId))
    .limit(1);

  if (!reservation) {
    return bookingErrorResponse("RESERVATION_NOT_FOUND", 404, await langForSlug(slug));
  }

  const [restaurant] = await db
    .select({
      id: restaurants.id,
      slug: restaurants.slug,
      name: restaurants.name,
      address: restaurants.address,
      city: restaurants.city,
      phone: restaurants.phone,
      email: restaurants.email,
      primaryColor: restaurants.primaryColor,
      logoUrl: restaurants.logoUrl,
      heroImageUrl: restaurants.heroImageUrl,
      // Design settings, so any client of this endpoint (staff app, plugins)
      // can render the reservation in the restaurant's booking-page look.
      themeMode: restaurants.themeMode,
      fontFamily: restaurants.fontFamily,
      cornerRadius: restaurants.cornerRadius,
      buttonStyle: restaurants.buttonStyle,
      heroStyle: restaurants.heroStyle,
      customCss: restaurants.customCss,
      pageTitle: restaurants.pageTitle,
      welcomeText: restaurants.welcomeText,
      bookingLanguage: restaurants.bookingLanguage,
    })
    .from(restaurants)
    .where(and(eq(restaurants.id, reservation.restaurantId), eq(restaurants.slug, slug)))
    .limit(1);

  if (!restaurant) {
    return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, await langForSlug(slug));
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

  return Response.json({
    reservation: {
      id: reservation.id,
      date: reservation.date,
      time: reservation.time,
      partySize: reservation.partySize,
      durationMinutes: reservation.durationMinutes,
      status: reservation.status,
      occasion: reservation.occasion,
      notes: reservation.notes,
      customFields: reservation.customFields ?? [],
      source: reservation.source,
      createdAt: reservation.createdAt,
    },
    guest,
    table: table ? { name: table.name } : null,
    restaurant,
  });
}

/** POST /api/booking/[slug]/manage - cancel reservation */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  let body: { token?: unknown; action?: unknown };
  try {
    body = await request.json();
  } catch {
    return bookingErrorResponse("INVALID_JSON", 400, "de");
  }
  const { token, action } = body ?? {};

  if (!token || typeof token !== "string") {
    return bookingErrorResponse("TOKEN_REQUIRED", 400, "de");
  }

  if (action !== "cancel") {
    return bookingErrorResponse("INVALID_ACTION", 400, "de");
  }

  const ip = clientIp(request);
  const rl = await rateLimitDb(`manage:cancel:${ip}`, 10, 60_000);
  if (!rl.ok) {
    return bookingErrorResponse("RATE_LIMITED", 429, "de", undefined, {
      "Retry-After": String(rl.retryAfter),
    });
  }

  // Look up token (stored hashed at rest)
  const [manageToken] = await db
    .select()
    .from(reservationManageTokens)
    .where(eq(reservationManageTokens.token, hashToken(token)))
    .limit(1);

  if (!manageToken) {
    return bookingErrorResponse("TOKEN_INVALID", 404, await langForSlug(slug));
  }

  // Fetch reservation
  const [reservation] = await db
    .select()
    .from(reservations)
    .where(eq(reservations.id, manageToken.reservationId))
    .limit(1);

  if (!reservation) {
    return bookingErrorResponse("RESERVATION_NOT_FOUND", 404, await langForSlug(slug));
  }

  // Verify restaurant slug matches
  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(and(eq(restaurants.id, reservation.restaurantId), eq(restaurants.slug, slug)))
    .limit(1);

  if (!restaurant) {
    return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, await langForSlug(slug));
  }
  const lang = resolveBookingLang(restaurant.bookingLanguage);

  // Only allow cancellation of pending/confirmed reservations
  if (reservation.status === "cancelled") {
    return bookingErrorResponse("ALREADY_CANCELLED", 400, lang);
  }
  if (!["pending", "confirmed"].includes(reservation.status)) {
    return bookingErrorResponse("CANCELLATION_NOT_ALLOWED", 400, lang);
  }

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
      restaurantAddress: `${restaurant.address || ""}, ${restaurant.city || ""}`.replace(/^, |, $/g, ""),
      restaurantPhone: restaurant.phone || "",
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

  return Response.json({ status: "cancelled", reservation: updated });
}
