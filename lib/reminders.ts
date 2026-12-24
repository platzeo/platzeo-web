/**
 * What the reminder cron does (GET /api/cron/reminders, every 15 minutes).
 * Three jobs, in this order:
 *
 *  1. Bookings whose e-mail address was never confirmed and whose time to do
 *     so ran out are cancelled, and the guest is told so by mail. First, so
 *     that nothing below still sees them as open.
 *  2. Reminders ("Wir freuen uns auf morgen") for reservations of tomorrow.
 *     Only for a reservation that is confirmed: a request nobody answered
 *     and a booking that still waits for its e-mail confirmation are not a
 *     visit anybody may look forward to.
 *  3. Requests for tomorrow that the restaurant has not answered: the
 *     restaurant is told again (the mail to the restaurant, lib/events/mail),
 *     and the guest gets an honest mail: not confirmed yet, the restaurant
 *     was reminded, here is its phone number. Nothing is cancelled and
 *     nothing is confirmed by a machine; the restaurant decides.
 *
 * When: about 24 hours before the visit. A reminder goes out with the first
 * run after "tomorrow at this time or earlier" is true, so a dinner at 19:30
 * is announced at 19:30 the day before, not with the first run after
 * midnight. A reservation that was made less than 36 hours before the visit
 * gets no reminder: its confirmation is at most half a day older than the
 * reminder would be. A request has to be at least six hours old before
 * anybody is nudged about it.
 *
 * Which restaurants: every one whose team can see its bookings.
 *  - Paused (subscription): reminded as usual. The admin and the staff app
 *    keep working, and the guest turns up either way (decision B8).
 *  - Archived by its organisation: reminded as usual. The bookings it kept
 *    are still looked after by its team, who can confirm and cancel them
 *    (lib/permissions/tenant.ts). Whoever archives a restaurant that will
 *    not open again cancels them in the same step, and a cancelled booking
 *    is never reminded.
 *  - Locked by the platform: jobs 2 and 3 skip it. Nobody of the team can
 *    open the admin or the staff app, so "Das Team freut sich auf Ihren
 *    Besuch" and "the restaurant was reminded" would both be untrue. The
 *    same for a restaurant that was locked when it was archived. Nothing is
 *    marked as sent, so a restaurant that is unlocked in time is reminded
 *    with the next run.
 *  - Job 1 runs for all of them: an unconfirmed booking holds a table and a
 *    unit of the plan, whatever state the restaurant is in.
 *
 * Every function takes `now`, for the tests.
 */
import { and, eq, inArray, isNull, lt, lte, ne, notInArray, or } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  bookingVerifications,
  guests,
  reservationManageTokens,
  reservations,
  restaurants,
} from "@/lib/db/schema";
import { ARCHIVED_STATUS } from "@/lib/billing/gate";
import { addDaysStr, dateStrInTz, timeStrInTz, zonedDateTime } from "@/lib/dates";
import {
  sendBookingExpiredEmail,
  sendBookingReminderEmail,
  sendBookingUnansweredEmail,
  type SendReservationEmailParams,
} from "@/lib/email";
import { recordEvent } from "@/lib/events";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";
import { guestLangOf, withGuestLang } from "@/lib/guest-language";
import { awaitsVerification, changeReservation } from "@/lib/reservation-change";
import { restaurantOrigin } from "@/lib/restaurant-url";
import { appBaseUrl, generateSecureToken, hashToken } from "@/lib/security";
import { dispatchWebhook } from "@/lib/webhooks";

const HOUR = 3_600_000;
/** A reservation made later than this before the visit gets no reminder. */
export const REMINDER_MIN_LEAD_HOURS = 36;
/** A request younger than this is not chased yet. */
export const REQUEST_NUDGE_MIN_AGE_HOURS = 6;

export type ReminderReport = {
  sent: number;
  failed: number;
  total: number;
  expiredCancelled: number;
  expiredNotified: number;
  requestsNudged: number;
};

type Row = {
  reservation: typeof reservations.$inferSelect;
  guest: typeof guests.$inferSelect;
  restaurant: typeof restaurants.$inferSelect;
};

function mailParams(row: Row, manageUrl?: string): SendReservationEmailParams {
  const { reservation, guest, restaurant } = row;
  return {
    guestEmail: guest.email,
    guestFirstName: guest.firstName,
    guestLastName: guest.lastName,
    restaurantName: restaurant.name,
    restaurantAddress: `${restaurant.address || ""}, ${restaurant.city || ""}`.replace(/^, |, $/g, ""),
    restaurantPhone: restaurant.phone || "",
    restaurantId: restaurant.id,
    restaurantEmail: restaurant.email,
    date: reservation.date,
    time: reservation.time,
    partySize: reservation.partySize,
    // In the language the guest booked in; the restaurant's without one.
    manageUrl: withGuestLang(manageUrl, reservation),
    lang: guestLangOf(reservation, restaurant.bookingLanguage),
    occasion: reservation.occasion,
    notes: reservation.notes,
    customFields: reservation.customFields,
  };
}

async function loadRows(ids: string[]): Promise<Row[]> {
  if (ids.length === 0) return [];
  return db
    .select({ reservation: reservations, guest: guests, restaurant: restaurants })
    .from(reservations)
    .innerJoin(guests, eq(reservations.guestId, guests.id))
    .innerJoin(restaurants, eq(reservations.restaurantId, restaurants.id))
    .where(inArray(reservations.id, ids));
}

/**
 * Manage tokens are stored hashed, so an existing row only tells us the
 * guest was issued a self-service link. For those a fresh token is minted
 * (batched) so the mail carries a working manage URL.
 */
async function freshManageUrls(rows: Row[]): Promise<Map<string, string>> {
  const ids = rows.map((r) => r.reservation.id);
  if (ids.length === 0) return new Map();
  const tokenRows = await db
    .select({ reservationId: reservationManageTokens.reservationId })
    .from(reservationManageTokens)
    .where(inArray(reservationManageTokens.reservationId, ids));
  const hasToken = new Set(tokenRows.map((t) => t.reservationId));

  const urls = new Map<string, string>();
  const inserts: (typeof reservationManageTokens.$inferInsert)[] = [];
  const base = appBaseUrl();
  for (const { reservation, restaurant } of rows) {
    if (!hasToken.has(reservation.id)) continue;
    const raw = generateSecureToken(32);
    inserts.push({ reservationId: reservation.id, token: hashToken(raw) });
    urls.set(reservation.id, `${base}/${restaurant.slug}/manage?token=${encodeURIComponent(raw)}`);
  }
  if (inserts.length > 0) await db.insert(reservationManageTokens).values(inserts);
  return urls;
}

/**
 * Restaurants the platform has locked, also one that was locked when its
 * organisation's place was freed by archiving it: nobody of the team can see
 * a booking there, so no guest is told that the team expects them.
 */
const platformLocked = () =>
  db
    .select({ id: restaurants.id })
    .from(restaurants)
    .where(
      or(
        eq(restaurants.status, "suspended"),
        and(eq(restaurants.status, ARCHIVED_STATUS), eq(restaurants.statusBeforeArchive, "suspended")),
      ),
    );

/**
 * Reservations of tomorrow in `status` whose time of day has come (so the
 * visit is at most 24 hours away) and that nobody was written to yet, in
 * restaurants that are not locked by the platform.
 * Claimed with `reminder_sent_at`, so an overlapping run cannot send twice.
 */
async function claimDue(status: "confirmed" | "pending", now: Date, keep: (row: typeof reservations.$inferSelect) => boolean) {
  const tomorrow = addDaysStr(dateStrInTz(now), 1);
  const clock = `${timeStrInTz(now)}:59`;
  const candidates = await db
    .select()
    .from(reservations)
    .where(
      and(
        eq(reservations.date, tomorrow),
        eq(reservations.status, status),
        ne(reservations.source, "walkin"),
        isNull(reservations.reminderSentAt),
        lte(reservations.time, clock),
        notInArray(reservations.restaurantId, platformLocked()),
      ),
    );
  const due = candidates.filter(keep).map((r) => r.id);
  if (due.length === 0) return [];
  const claimed = await db
    .update(reservations)
    .set({ reminderSentAt: now })
    .where(and(inArray(reservations.id, due), isNull(reservations.reminderSentAt), eq(reservations.status, status)))
    .returning({ id: reservations.id });
  return claimed.map((c) => c.id);
}

async function release(reservationId: string): Promise<void> {
  await db
    .update(reservations)
    .set({ reminderSentAt: null })
    .where(eq(reservations.id, reservationId))
    .catch((e) => console.error("[cron/reminders] could not release claim", e));
}

const visitAt = (r: { date: string; time: string }) => zonedDateTime(r.date, r.time.slice(0, 5));

// ─── Job 1: expired e-mail verifications ────────────────────────────

export async function cancelExpiredVerifications(now: Date = new Date()): Promise<{ cancelled: number; notified: number }> {
  const expired = await db
    .select({ reservationId: reservations.id, restaurantId: reservations.restaurantId })
    .from(bookingVerifications)
    .innerJoin(reservations, eq(bookingVerifications.reservationId, reservations.id))
    .where(
      and(
        isNull(bookingVerifications.verifiedAt),
        lt(bookingVerifications.expiresAt, now),
        eq(reservations.status, "pending"),
      ),
    );
  if (expired.length === 0) return { cancelled: 0, notified: 0 };

  const cancelledRows: (typeof reservations.$inferSelect)[] = [];
  for (const { reservationId, restaurantId } of expired) {
    try {
      const change = await changeReservation({
        restaurantId,
        id: reservationId,
        by: { system: "cron" },
        now,
        record: { expired: true },
        // The guest may have used the link this very moment.
        patch: async (current, tx) =>
          current.status === "pending" && (await awaitsVerification(tx, reservationId)) ? { status: "cancelled" } : null,
      });
      if (change.ok) cancelledRows.push(change.after);
    } catch (err) {
      console.error("[cron/reminders] could not cancel an unconfirmed booking", { reservationId, err });
    }
  }

  for (const reservation of cancelledRows) {
    try {
      dispatchWebhook({
        restaurantId: reservation.restaurantId,
        event: "reservation.cancelled",
        data: { reservation, source: "verification_expired" },
      });
    } catch (err) {
      console.error("[cron/reminders] webhook dispatch failed", { reservationId: reservation.id, err });
    }
  }

  // The guest is told: until now the booking simply disappeared, and a guest
  // who had overlooked the first mail stood at the door without a table.
  let notified = 0;
  for (const row of await loadRows(cancelledRows.map((r) => r.id))) {
    if (isPlaceholderEmail(row.guest.email)) continue;
    // Not for a visit that is already over.
    if (visitAt(row.reservation).getTime() < now.getTime()) continue;
    try {
      await sendBookingExpiredEmail({ ...mailParams(row), bookingUrl: withGuestLang(restaurantOrigin(row.restaurant.slug), row.reservation) });
      notified++;
    } catch (err) {
      console.error("[cron/reminders] expiry mail failed", { reservationId: row.reservation.id, err });
    }
  }
  return { cancelled: cancelledRows.length, notified };
}

// ─── Job 2: reminders for confirmed reservations ────────────────────

export async function sendReminders(now: Date = new Date()): Promise<{ sent: number; failed: number; total: number }> {
  const ids = await claimDue(
    "confirmed",
    now,
    (r) => r.createdAt.getTime() <= visitAt(r).getTime() - REMINDER_MIN_LEAD_HOURS * HOUR,
  );
  const rows = (await loadRows(ids)).filter((row) => !isPlaceholderEmail(row.guest.email));
  const manageUrls = await freshManageUrls(rows);

  let sent = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      await sendBookingReminderEmail(mailParams(row, manageUrls.get(row.reservation.id)));
      sent++;
    } catch (err) {
      failed++;
      console.error("[cron/reminders] reminder failed", {
        reservationId: row.reservation.id,
        restaurantId: row.restaurant.id,
        err,
      });
      // Release the claim so the next run retries this one.
      await release(row.reservation.id);
    }
  }
  return { sent, failed, total: rows.length };
}

// ─── Job 3: requests nobody answered ────────────────────────────────

export async function nudgeUnansweredRequests(now: Date = new Date()): Promise<{ nudged: number }> {
  // Pending for two reasons: the restaurant has not answered, or the guest
  // has not confirmed the e-mail address. Only the first is chased here; the
  // second has its own mail and its own deadline (job 1).
  const unverified = db
    .select({ id: bookingVerifications.reservationId })
    .from(bookingVerifications)
    .where(isNull(bookingVerifications.verifiedAt));
  const waitingForGuest = new Set((await unverified).map((v) => v.id));

  const ids = await claimDue(
    "pending",
    now,
    (r) =>
      !waitingForGuest.has(r.id) && r.createdAt.getTime() <= now.getTime() - REQUEST_NUDGE_MIN_AGE_HOURS * HOUR,
  );
  const rows = await loadRows(ids);
  const manageUrls = await freshManageUrls(rows);

  let nudged = 0;
  for (const row of rows) {
    const { reservation } = row;
    // The restaurant, once more. The mail is built when it is sent and is
    // dropped if the request was answered in the meantime.
    await recordEvent(
      { system: "cron" },
      {
        action: "reservation.updated",
        restaurantId: reservation.restaurantId,
        entity: { type: "reservation", id: reservation.id },
        audit: false,
        realtime: false,
        mail: {
          kind: "reservation.request",
          entityId: reservation.id,
          dedupe: "day-before",
          payload: { reminder: true },
        },
      },
    );
    nudged++;
    if (isPlaceholderEmail(row.guest.email)) continue;
    try {
      await sendBookingUnansweredEmail(mailParams(row, manageUrls.get(reservation.id)));
    } catch (err) {
      console.error("[cron/reminders] mail about an open request failed", { reservationId: reservation.id, err });
      await release(reservation.id);
      nudged--;
    }
  }
  return { nudged };
}

export async function runReminderJobs(now: Date = new Date()): Promise<ReminderReport> {
  const expired = await cancelExpiredVerifications(now);
  const reminders = await sendReminders(now);
  const requests = await nudgeUnansweredRequests(now);
  return {
    sent: reminders.sent,
    failed: reminders.failed,
    total: reminders.total,
    expiredCancelled: expired.cancelled,
    expiredNotified: expired.notified,
    requestsNudged: requests.nudged,
  };
}
