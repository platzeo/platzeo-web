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
import { clientIp, hashToken } from "@/lib/security";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { dispatchWebhook } from "@/lib/webhooks";
import { recordReservationChanged, recordReservationVerified } from "@/lib/events";
import { isRequestMode } from "@/lib/availability";
import {
  bookingErrorResponse,
  requestedBookingLang,
  resolveBookingLang,
  type BookingErrorCode,
  type BookingLang,
} from "@/lib/booking-errors";
import { releaseReservationQuota } from "@/lib/billing/quota";
import { newReservationManageUrl } from "@/lib/manage-links";
import { formatRestaurantAddress } from "@/lib/restaurant-address";
import { guestLangOf, withGuestLang } from "@/lib/guest-language";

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

/**
 * GET  /api/booking/[slug]/verify?token=…   look at the booking the link is for
 * POST /api/booking/[slug]/verify { token }  confirm it
 *
 * Opening the link used to confirm the reservation. Mail scanners and link
 * previews open links too, so a reservation could be confirmed without the
 * guest ever seeing the mail. Now the GET only answers what the link is for
 * (`status: "awaiting_confirmation"` with date, time and party size) and the
 * page asks for one click, which sends the POST.
 *
 * Both answer the same failures. A link that has run out cancels its
 * reservation on either call, as the cron does anyway.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  return verify(request, slug, request.nextUrl.searchParams.get("token"), false);
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const requested = requestedBookingLang(request);
  let token: unknown = null;
  try {
    const body: unknown = await request.json();
    if (body && typeof body === "object" && !Array.isArray(body)) token = (body as { token?: unknown }).token;
  } catch {
    return bookingErrorResponse("INVALID_JSON", 400, await langForSlug(slug, requested), undefined, undefined, {
      valid: false,
    });
  }
  return verify(request, slug, typeof token === "string" ? token : null, true);
}

async function verify(request: NextRequest, slug: string, token: string | null, confirm: boolean) {
  // The language the caller asked for (`?lang=en`); see langForSlug.
  const requested = requestedBookingLang(request);
  // The token is 32 random bytes; the limit only keeps the route from being
  // used to hammer the database.
  const rl = await rateLimitDb(`verify:${clientIp(request)}`, 30, 60_000);
  if (!rl.ok) {
    return bookingErrorResponse("RATE_LIMITED", 429, await langForSlug(slug, requested), undefined, {
      "Retry-After": String(rl.retryAfter),
    }, { valid: false });
  }

  if (!token) {
    return bookingErrorResponse("TOKEN_REQUIRED", 400, await langForSlug(slug, requested), undefined, undefined, {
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
    return verifyFailure("invalid", await langForSlug(slug, requested), 400);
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
    return verifyFailure("invalid", await langForSlug(slug, requested), 400);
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
    return verifyFailure("invalid", await langForSlug(slug, requested), 400);
  }
  // The language the guest booked in, where the reservation has one.
  const lang = guestLangOf(reservation, restaurant.bookingLanguage);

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

  if (!confirm) {
    // Looking is all a GET does: the guest sees what they are about to
    // confirm, and nothing changes.
    return Response.json({
      valid: true,
      status: "awaiting_confirmation",
      reservation: {
        date: reservation.date,
        time: reservation.time.slice(0, 5),
        partySize: reservation.partySize,
      },
    });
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
      restaurantId: restaurant.id,
      restaurantEmail: restaurant.email,
      date: reservation.date,
      time: reservation.time,
      partySize: reservation.partySize,
      manageUrl: withGuestLang(await newReservationManageUrl(slug, reservation.id), reservation),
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
