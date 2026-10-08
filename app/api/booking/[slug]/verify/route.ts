import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  bookingVerifications,
  reservations,
  restaurants,
  guests,
} from "@/lib/db/schema";
import { eq, and, isNull } from "drizzle-orm";
import {
  sendBookingConfirmedEmail,
  sendBookingPendingEmail,
} from "@/lib/email";
import { hashToken } from "@/lib/security";
import { dispatchWebhook } from "@/lib/webhooks";
import { recordReservationChanged, recordReservationVerified } from "@/lib/events";
import { isRequestMode } from "@/lib/availability";
import {
  bookingErrorResponse,
  resolveBookingLang,
  type BookingErrorCode,
  type BookingLang,
} from "@/lib/booking-errors";
import { releaseReservationQuota } from "@/lib/billing/quota";
import { newReservationManageUrl } from "@/lib/manage-links";
import { formatRestaurantAddress } from "@/lib/restaurant-address";

type VerifyFailure = "invalid" | "expired" | "already_verified" | "cancelled";

/** Thrown inside the verify transaction to roll it back. */
class CancelledMeanwhile extends Error {}

const VERIFY_CODES: Record<VerifyFailure, BookingErrorCode> = {
  invalid: "TOKEN_INVALID",
  expired: "TOKEN_EXPIRED",
  already_verified: "ALREADY_VERIFIED",
  cancelled: "ALREADY_CANCELLED",
};

/**
 * Failure body for the verify page: `{ valid: false, error, code }` like every
 * other booking API error — `error` is the localised message, the page
 * (app/[slug]/verify/verify-client.tsx) branches on `code`
 * (TOKEN_INVALID | TOKEN_EXPIRED | ALREADY_VERIFIED | ALREADY_CANCELLED).
 */
function verifyFailure(reason: VerifyFailure, lang: BookingLang, status = 200) {
  return bookingErrorResponse(VERIFY_CODES[reason], status, lang, undefined, undefined, {
    valid: false,
  });
}

async function langForSlug(slug: string): Promise<BookingLang> {
  const [row] = await db
    .select({ bookingLanguage: restaurants.bookingLanguage })
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);
  return resolveBookingLang(row?.bookingLanguage);
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const token = request.nextUrl.searchParams.get("token");

  if (!token) {
    return bookingErrorResponse("TOKEN_REQUIRED", 400, await langForSlug(slug), undefined, undefined, {
      valid: false,
    });
  }

  // Find verification token (stored hashed at rest)
  const [verification] = await db
    .select()
    .from(bookingVerifications)
    .where(eq(bookingVerifications.token, hashToken(token)))
    .limit(1);

  if (!verification) {
    return verifyFailure("invalid", await langForSlug(slug), 400);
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
    return verifyFailure("invalid", await langForSlug(slug), 400);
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
    return verifyFailure("invalid", await langForSlug(slug), 400);
  }
  const lang = resolveBookingLang(restaurant.bookingLanguage);

  const [guest] = await db
    .select()
    .from(guests)
    .where(eq(guests.id, reservation.guestId))
    .limit(1);

  if (verification.verifiedAt) {
    return verifyFailure("already_verified", lang);
  }

  // The link confirms a reservation that is waiting for it, nothing else. If
  // staff declined or cancelled it in the meantime (or it ran out), it stays
  // that way: opening the link must not bring it back and mail a
  // confirmation for a table that may be gone.
  if (reservation.status !== "pending") {
    return verifyFailure(reservation.status === "cancelled" ? "cancelled" : "already_verified", lang);
  }

  if (new Date() > verification.expiresAt) {
    // Cancel the unverified reservation (only if it is still pending — the
    // reminder cron may already have done this).
    // The unit it used of the monthly quota goes back with it (decision B4).
    const cancelled = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(reservations)
        .set({ status: "cancelled", updatedAt: new Date() })
        .where(
          and(
            eq(reservations.id, verification.reservationId),
            eq(reservations.status, "pending"),
          ),
        )
        .returning();
      if (row) await releaseReservationQuota(tx, row.id);
      if (row) {
        await recordReservationChanged({ system: "system" }, { before: reservation, after: row, guest, expired: true }, tx);
      }
      return row;
    });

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

    return verifyFailure("expired", lang);
  }

  // Determine the correct status now that email is verified
  const newStatus =
    isRequestMode(restaurant, reservation.partySize) ||
    restaurant.confirmationMode === "request"
      ? "pending"
      : "confirmed";

  // Use the link and change the reservation in one step, each only if it is
  // still as it was read above: two requests with the same link, or a
  // cancellation at the same moment, cannot both win.
  const outcome = await db.transaction(async (tx) => {
    const [used] = await tx
      .update(bookingVerifications)
      .set({ verifiedAt: new Date() })
      .where(and(eq(bookingVerifications.id, verification.id), isNull(bookingVerifications.verifiedAt)))
      .returning({ id: bookingVerifications.id });
    if (!used) return "already_verified" as const;
    const [row] = await tx
      .update(reservations)
      .set({ status: newStatus, updatedAt: new Date() })
      .where(and(eq(reservations.id, reservation.id), eq(reservations.status, "pending")))
      .returning();
    // Cancelled between the read and here: leave the transaction, so the
    // link stays unused.
    if (!row) throw new CancelledMeanwhile();
    await recordReservationVerified({ guest }, { before: reservation, after: row, guest }, tx);
    return row;
  }).catch((err: unknown) => {
    if (err instanceof CancelledMeanwhile) return "cancelled" as const;
    throw err;
  });
  if (outcome === "already_verified" || outcome === "cancelled") {
    return verifyFailure(outcome, lang);
  }
  const updated = outcome;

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
    // Manage tokens are stored hashed, so the link from the booking request
    // cannot be repeated here. This mail is the first one that says the
    // reservation stands, so it gets a link of its own.
    const emailParams = {
      guestEmail: guest.email,
      guestFirstName: guest.firstName,
      guestLastName: guest.lastName,
      restaurantName: restaurant.name,
      restaurantAddress: formatRestaurantAddress(restaurant.address, restaurant.city),
      restaurantPhone: restaurant.phone || "",
      restaurantEmail: restaurant.email,
      date: reservation.date,
      time: reservation.time,
      partySize: reservation.partySize,
      manageUrl: await newReservationManageUrl(slug, reservation.id),
      lang,
      occasion: reservation.occasion,
      notes: reservation.notes,
      customFields: reservation.customFields,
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
