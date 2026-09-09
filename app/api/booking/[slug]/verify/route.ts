import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  bookingVerifications,
  reservations,
  restaurants,
  guests,
} from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import {
  sendBookingConfirmedEmail,
  sendBookingPendingEmail,
} from "@/lib/email";
import { hashToken } from "@/lib/security";
import { dispatchWebhook } from "@/lib/webhooks";
import { isRequestMode } from "@/lib/availability";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const token = request.nextUrl.searchParams.get("token");

  if (!token) {
    return Response.json({ error: "Kein Token angegeben" }, { status: 400 });
  }

  // Find verification token (stored hashed at rest)
  const [verification] = await db
    .select()
    .from(bookingVerifications)
    .where(eq(bookingVerifications.token, hashToken(token)))
    .limit(1);

  if (!verification) {
    return Response.json(
      { valid: false, error: "invalid" },
      { status: 400 }
    );
  }

  // Resolve reservation + restaurant and check the slug BEFORE the token is
  // consumed or the reservation is touched, so a token can only be used on
  // the booking page it was issued for.
  const [reservation] = await db
    .select()
    .from(reservations)
    .where(eq(reservations.id, verification.reservationId))
    .limit(1);

  if (!reservation) {
    return Response.json({ valid: false, error: "invalid" }, { status: 400 });
  }

  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(
      and(
        eq(restaurants.id, reservation.restaurantId),
        eq(restaurants.slug, slug)
      )
    )
    .limit(1);

  if (!restaurant) {
    return Response.json({ valid: false, error: "invalid" }, { status: 400 });
  }

  const [guest] = await db
    .select()
    .from(guests)
    .where(eq(guests.id, reservation.guestId))
    .limit(1);

  if (verification.verifiedAt) {
    return Response.json({ valid: false, error: "already_verified" });
  }

  if (new Date() > verification.expiresAt) {
    // Cancel the unverified reservation (only if it is still pending — the
    // reminder cron may already have done this).
    const [cancelled] = await db
      .update(reservations)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(
        and(
          eq(reservations.id, verification.reservationId),
          eq(reservations.status, "pending"),
        ),
      )
      .returning();

    if (cancelled) {
      dispatchWebhook({
        restaurantId: restaurant.id,
        event: "reservation.cancelled",
        data: { reservation: cancelled, guest: guest ?? null, source: "verification_expired" },
      });
      dispatchWebhook({
        restaurantId: restaurant.id,
        event: "reservation.updated",
        data: { reservation: cancelled },
      });
    }

    return Response.json({ valid: false, error: "expired" });
  }

  // Mark as verified
  await db
    .update(bookingVerifications)
    .set({ verifiedAt: new Date() })
    .where(eq(bookingVerifications.id, verification.id));

  // Determine the correct status now that email is verified
  const newStatus =
    isRequestMode(restaurant, reservation.partySize) ||
    restaurant.confirmationMode === "request"
      ? "pending"
      : "confirmed";

  const [updated] = await db
    .update(reservations)
    .set({ status: newStatus, updatedAt: new Date() })
    .where(eq(reservations.id, reservation.id))
    .returning();

  if (newStatus === "confirmed") {
    dispatchWebhook({
      restaurantId: restaurant.id,
      event: "reservation.confirmed",
      data: { reservation: updated ?? reservation, guest: guest ?? null },
    });
  }
  dispatchWebhook({
    restaurantId: restaurant.id,
    event: "reservation.updated",
    data: { reservation: updated ?? reservation },
  });

  if (guest) {
    // Manage tokens are stored hashed at rest; the raw URL was delivered
    // in the original booking-created email and can't be rebuilt here.
    const emailParams = {
      guestEmail: guest.email,
      guestFirstName: guest.firstName,
      guestLastName: guest.lastName,
      restaurantName: restaurant.name,
      restaurantAddress: `${restaurant.address || ""}, ${restaurant.city || ""}`.replace(/^, |, $/g, ""),
      restaurantPhone: restaurant.phone || "",
      date: reservation.date,
      time: reservation.time,
      partySize: reservation.partySize,
    };

    if (newStatus === "confirmed") {
      sendBookingConfirmedEmail(emailParams);
    } else {
      sendBookingPendingEmail(emailParams);
    }
  }

  return Response.json({
    valid: true,
    status: newStatus,
  });
}
