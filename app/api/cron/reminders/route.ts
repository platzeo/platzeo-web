import { db } from "@/lib/db";
import {
  reservations,
  guests,
  restaurants,
  reservationManageTokens,
  bookingVerifications,
} from "@/lib/db/schema";
import { eq, and, sql, isNull, inArray, lt } from "drizzle-orm";
import { sendBookingReminderEmail } from "@/lib/email";
import { appBaseUrl, generateSecureToken, hashToken, safeEqual } from "@/lib/security";
import { addDaysStr, todayStr } from "@/lib/dates";
import { dispatchWebhook } from "@/lib/webhooks";
import { recordReservationChanged } from "@/lib/events";
import { releaseReservationQuota } from "@/lib/billing/quota";

/**
 * GET /api/cron/reminders
 *
 * Authenticated with `Authorization: Bearer <CRON_SECRET>` and nothing else.
 * The secret is not accepted in the query string: a URL ends up in access
 * logs, in the process list and in the mail cron sends about a failed run.
 *
 * Job 1 – reminder emails for tomorrow's reservations.
 * Job 2 – cancel reservations whose email verification expired unanswered.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const authHeader = request.headers.get("authorization") ?? "";
  const presented = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

  if (!presented || !safeEqual(presented, secret)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const reminders = await sendReminders();
  const expired = await cancelExpiredVerifications();

  return Response.json({
    sent: reminders.sent,
    failed: reminders.failed,
    total: reminders.total,
    expiredCancelled: expired.cancelled,
  });
}

// ─── Job 1: reminders ───────────────────────────────────────────────

async function sendReminders(): Promise<{ sent: number; failed: number; total: number }> {
  // "Tomorrow" in the restaurant timezone, not the DB session's CURRENT_DATE.
  const targetDate = addDaysStr(todayStr(), 1);

  // Candidates: tomorrow, confirmed/pending, not walk-in, not yet reminded.
  // No restaurant is skipped: a guest with a booking turns up whether the
  // restaurant's subscription is paused or the tenant is locked (decision B8).
  const candidates = await db
    .select({ id: reservations.id })
    .from(reservations)
    .innerJoin(restaurants, eq(reservations.restaurantId, restaurants.id))
    .where(
      and(
        eq(reservations.date, targetDate),
        sql`${reservations.status} IN ('confirmed', 'pending')`,
        sql`${reservations.source} != 'walkin'`,
        isNull(reservations.reminderSentAt),
      ),
    );

  if (candidates.length === 0) return { sent: 0, failed: 0, total: 0 };

  // Claim first so a concurrent/overlapping cron run cannot send twice.
  const claimed = await db
    .update(reservations)
    .set({ reminderSentAt: new Date() })
    .where(
      and(
        inArray(
          reservations.id,
          candidates.map((c) => c.id),
        ),
        isNull(reservations.reminderSentAt),
      ),
    )
    .returning({ id: reservations.id });

  if (claimed.length === 0) return { sent: 0, failed: 0, total: 0 };
  const claimedIds = claimed.map((c) => c.id);

  const rows = await db
    .select({
      reservation: reservations,
      guest: guests,
      restaurant: restaurants,
    })
    .from(reservations)
    .innerJoin(guests, eq(reservations.guestId, guests.id))
    .innerJoin(restaurants, eq(reservations.restaurantId, restaurants.id))
    .where(inArray(reservations.id, claimedIds));

  // Manage tokens are stored hashed, so an existing row only tells us the
  // guest was issued a self-service link. For those we mint a fresh token
  // (batched) so the reminder carries a working manage URL.
  const tokenRows = await db
    .select({ reservationId: reservationManageTokens.reservationId })
    .from(reservationManageTokens)
    .where(inArray(reservationManageTokens.reservationId, claimedIds));
  const hasManageToken = new Set(tokenRows.map((t) => t.reservationId));

  const freshTokens = new Map<string, string>();
  const tokenInserts: (typeof reservationManageTokens.$inferInsert)[] = [];
  for (const { reservation } of rows) {
    if (!hasManageToken.has(reservation.id)) continue;
    const raw = generateSecureToken(32);
    freshTokens.set(reservation.id, raw);
    tokenInserts.push({ reservationId: reservation.id, token: hashToken(raw) });
  }
  if (tokenInserts.length > 0) {
    await db.insert(reservationManageTokens).values(tokenInserts);
  }

  const base = appBaseUrl();
  let sent = 0;
  let failed = 0;

  for (const { reservation, guest, restaurant } of rows) {
    const raw = freshTokens.get(reservation.id);
    const manageUrl = raw
      ? `${base}/${restaurant.slug}/manage?token=${encodeURIComponent(raw)}`
      : undefined;

    try {
      await sendBookingReminderEmail({
        guestEmail: guest.email,
        guestFirstName: guest.firstName,
        guestLastName: guest.lastName,
        restaurantName: restaurant.name,
        restaurantAddress: `${restaurant.address || ""}, ${restaurant.city || ""}`.replace(/^, |, $/g, ""),
        restaurantPhone: restaurant.phone || "",
        restaurantEmail: restaurant.email,
        date: reservation.date,
        time: reservation.time,
        partySize: reservation.partySize,
        manageUrl,
        lang: restaurant.bookingLanguage,
        occasion: reservation.occasion,
        notes: reservation.notes,
        customFields: reservation.customFields,
      });
      sent++;
    } catch (err) {
      failed++;
      console.error("[cron/reminders] reminder failed", {
        reservationId: reservation.id,
        restaurantId: restaurant.id,
        err,
      });
      // Release the claim so the next run retries this one.
      await db
        .update(reservations)
        .set({ reminderSentAt: null })
        .where(eq(reservations.id, reservation.id))
        .catch((e) => console.error("[cron/reminders] could not release claim", e));
    }
  }

  return { sent, failed, total: rows.length };
}

// ─── Job 2: expired email verifications ─────────────────────────────

async function cancelExpiredVerifications(): Promise<{ cancelled: number }> {
  const now = new Date();

  const expired = await db
    .select({
      reservationId: bookingVerifications.reservationId,
      restaurantId: reservations.restaurantId,
    })
    .from(bookingVerifications)
    .innerJoin(reservations, eq(bookingVerifications.reservationId, reservations.id))
    .innerJoin(restaurants, eq(reservations.restaurantId, restaurants.id))
    .where(
      and(
        isNull(bookingVerifications.verifiedAt),
        lt(bookingVerifications.expiresAt, now),
        eq(reservations.status, "pending"),
      ),
    );

  if (expired.length === 0) return { cancelled: 0 };

  // Cancel and give the quota units back in one transaction (decision B4).
  const cancelledRows = await db.transaction(async (tx) => {
    const rows = await tx
      .update(reservations)
      .set({ status: "cancelled", updatedAt: now })
      .where(
        and(
          inArray(
            reservations.id,
            expired.map((e) => e.reservationId),
          ),
          eq(reservations.status, "pending"),
        ),
      )
      .returning();
    for (const row of rows) await releaseReservationQuota(tx, row.id, { now });
    for (const row of rows) {
      await recordReservationChanged({ system: "cron" }, { before: { ...row, status: "pending" }, after: row, expired: true }, tx);
    }
    return rows;
  });

  for (const reservation of cancelledRows) {
    try {
      dispatchWebhook({
        restaurantId: reservation.restaurantId,
        event: "reservation.cancelled",
        data: { reservation, source: "verification_expired" },
      });
      dispatchWebhook({
        restaurantId: reservation.restaurantId,
        event: "reservation.updated",
        data: { reservation },
      });
    } catch (err) {
      console.error("[cron/reminders] webhook dispatch failed", {
        reservationId: reservation.id,
        err,
      });
    }
  }

  return { cancelled: cancelledRows.length };
}
