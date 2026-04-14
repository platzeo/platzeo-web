import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  bookingVerifications,
  reservations,
  restaurants,
  guests,
  reservationManageTokens,
} from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import {
  sendBookingConfirmedEmail,
  sendBookingPendingEmail,
} from "@/lib/email";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const token = request.nextUrl.searchParams.get("token");

  if (!token) {
    return Response.json({ error: "Kein Token angegeben" }, { status: 400 });
  }

  // Find verification token
  const [verification] = await db
    .select()
    .from(bookingVerifications)
    .where(eq(bookingVerifications.token, token))
    .limit(1);

  if (!verification) {
    return Response.json(
      { valid: false, error: "invalid" },
      { status: 400 }
    );
  }

  if (verification.verifiedAt) {
    return Response.json({ valid: false, error: "already_verified" });
  }

  if (new Date() > verification.expiresAt) {
    // Cancel the unverified reservation
    await db
      .update(reservations)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(eq(reservations.id, verification.reservationId));

    return Response.json({ valid: false, error: "expired" });
  }

  // Mark as verified
  await db
    .update(bookingVerifications)
    .set({ verifiedAt: new Date() })
    .where(eq(bookingVerifications.id, verification.id));

  // Get the reservation and restaurant to determine final status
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

  // Determine the correct status now that email is verified
  const isRequestMode =
    restaurant.requestModeAbovePartySize != null &&
    reservation.partySize > restaurant.requestModeAbovePartySize;

  const newStatus =
    isRequestMode || restaurant.confirmationMode === "request"
      ? "pending"
      : "confirmed";

  await db
    .update(reservations)
    .set({ status: newStatus, updatedAt: new Date() })
    .where(eq(reservations.id, reservation.id));

  // Get guest info for email
  const [guest] = await db
    .select()
    .from(guests)
    .where(eq(guests.id, reservation.guestId))
    .limit(1);

  if (guest) {
    // Look up manage token for this reservation
    const [manageTokenRow] = await db
      .select()
      .from(reservationManageTokens)
      .where(eq(reservationManageTokens.reservationId, reservation.id))
      .limit(1);

    const host = request.headers.get("host") || "localhost:3000";
    const protocol = request.headers.get("x-forwarded-proto") || "http";
    const manageUrl = manageTokenRow
      ? `${protocol}://${host}/${slug}/manage?token=${manageTokenRow.token}`
      : undefined;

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
      manageUrl,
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
