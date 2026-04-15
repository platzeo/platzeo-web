import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  restaurants,
  reservations,
  guests,
  tables,
  reservationManageTokens,
} from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { sendBookingCancelledEmail } from "@/lib/email";
import { dispatchWebhook } from "@/lib/webhooks";
import { clientIp, hashToken, rateLimit } from "@/lib/security";

/** GET /api/booking/[slug]/manage?token=xxx - fetch reservation details */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const token = request.nextUrl.searchParams.get("token");

  if (!token) {
    return Response.json({ error: "Token is required" }, { status: 400 });
  }

  const ip = clientIp(request);
  const rl = rateLimit(`manage:get:${ip}`, 30, 60_000);
  if (!rl.ok) {
    return Response.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfter) } }
    );
  }

  // Look up token (stored hashed at rest)
  const [manageToken] = await db
    .select()
    .from(reservationManageTokens)
    .where(eq(reservationManageTokens.token, hashToken(token)))
    .limit(1);

  if (!manageToken) {
    return Response.json({ error: "Invalid or expired link" }, { status: 404 });
  }

  // Fetch reservation with guest and restaurant
  const [reservation] = await db
    .select()
    .from(reservations)
    .where(eq(reservations.id, manageToken.reservationId))
    .limit(1);

  if (!reservation) {
    return Response.json({ error: "Reservation not found" }, { status: 404 });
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
      themeMode: restaurants.themeMode,
    })
    .from(restaurants)
    .where(and(eq(restaurants.id, reservation.restaurantId), eq(restaurants.slug, slug)))
    .limit(1);

  if (!restaurant) {
    return Response.json({ error: "Restaurant not found" }, { status: 404 });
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
  const body = await request.json();
  const { token, action } = body;

  if (!token) {
    return Response.json({ error: "Token is required" }, { status: 400 });
  }

  if (action !== "cancel") {
    return Response.json({ error: "Invalid action" }, { status: 400 });
  }

  const ip = clientIp(request);
  const rl = rateLimit(`manage:cancel:${ip}`, 10, 60_000);
  if (!rl.ok) {
    return Response.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfter) } }
    );
  }

  // Look up token (stored hashed at rest)
  const [manageToken] = await db
    .select()
    .from(reservationManageTokens)
    .where(eq(reservationManageTokens.token, hashToken(token)))
    .limit(1);

  if (!manageToken) {
    return Response.json({ error: "Invalid or expired link" }, { status: 404 });
  }

  // Fetch reservation
  const [reservation] = await db
    .select()
    .from(reservations)
    .where(eq(reservations.id, manageToken.reservationId))
    .limit(1);

  if (!reservation) {
    return Response.json({ error: "Reservation not found" }, { status: 404 });
  }

  // Only allow cancellation of pending/confirmed reservations
  if (!["pending", "confirmed"].includes(reservation.status)) {
    return Response.json(
      { error: "This reservation cannot be cancelled" },
      { status: 400 }
    );
  }

  // Verify restaurant slug matches
  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(and(eq(restaurants.id, reservation.restaurantId), eq(restaurants.slug, slug)))
    .limit(1);

  if (!restaurant) {
    return Response.json({ error: "Restaurant not found" }, { status: 404 });
  }

  // Cancel the reservation
  const [updated] = await db
    .update(reservations)
    .set({ status: "cancelled", updatedAt: new Date() })
    .where(eq(reservations.id, reservation.id))
    .returning();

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
