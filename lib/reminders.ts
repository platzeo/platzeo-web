/**
 * What the reminder cron does (GET /api/cron/reminders, every 15 minutes).
 * Four jobs, in this order, each whether or not the one before failed:
 *
 *  1. Bookings whose e-mail address was never confirmed and whose time to do
 *     so ran out are cancelled, and the guest is told so by mail. First, so
 *     that nothing below still sees them as open.
 *  2. Reminders ("Wir freuen uns auf morgen").
 *     Only for a reservation that is confirmed: a request nobody answered
 *     and a booking that still waits for its e-mail confirmation are not a
 *     visit anybody may look forward to.
 *  3. Requests for tomorrow that the restaurant has not answered: the
 *     restaurant is told again (the mail to the restaurant, lib/events/mail),
 *     and the guest gets an honest mail: not confirmed yet, the restaurant
 *     was reminded, here is its phone number. Nothing is cancelled and
 *     nothing is confirmed by a machine; the restaurant decides.
 *  4. The mail that asks for a review after a visit (lib/reviews), for
 *     restaurants that switched it on.
 *
 * When: as the restaurant chose (lib/reminder-time.ts), from the start about
 * 24 hours before the visit: a dinner at 19:30 is announced at 19:30 the day
 * before, not with the first run after midnight. A reservation that was made
 * less than twelve hours before its reminder would be due gets none: its
 * confirmation is hardly older. A request has to be at least six hours old before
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
 *    queued, so a restaurant that is unlocked in time is reminded with the
 *    next run.
 *  - Job 1 runs for all of them: an unconfirmed booking holds a table and a
 *    unit of the plan, whatever state the restaurant is in.
 *
 * The mails to guests are queued here and sent by the outbox (lib/events/
 * mail/guest-drain.ts): right away at the end of the run, later when the
 * mail server is away, so a restart or an outage loses no reminder. Which
 * visits were reminded already is read from the outbox by date and time: a
 * reservation that moved is reminded again, and a mail that was dropped does
 * not count. `reminder_sent_at` is set when the mail is queued. It only says
 * that the reservation is taken care of, for a server process of an older
 * version that runs next to this one during a deploy.
 *
 * Every function takes `now`, for the tests.
 */
import { and, eq, gte, inArray, isNull, lt, lte, ne, notInArray, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { bookingVerifications, guests, reservations, restaurants } from "@/lib/db/schema";
import { ARCHIVED_STATUS } from "@/lib/billing/gate";
import { attempt } from "@/lib/cron";
import { addDaysStr, dateStrInTz, zonedDateTime } from "@/lib/dates";
import { recordEvent, type Tx } from "@/lib/events";
import { drainGuestMail, type GuestMailReport } from "@/lib/events/mail/guest-drain";
import { guestMailsOf, queueReservationMail, queueReservationText, reservationKey } from "@/lib/events/mail/guest-queue";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";
import { reminderDueAt } from "@/lib/reminder-time";
import { awaitsVerification, changeReservation } from "@/lib/reservation-change";
import { queueReviewMails } from "@/lib/reviews";
import { smsConfigured } from "@/lib/sms/seven";
import { dispatchWebhook } from "@/lib/webhooks";

const HOUR = 3_600_000;
/** A reservation made later than this before its reminder is due gets none. */
export const REMINDER_MIN_AGE_HOURS = 12;
/** A request younger than this is not chased yet. */
export const REQUEST_NUDGE_MIN_AGE_HOURS = 6;
/** A run that comes this late still catches a visit whose day has begun by now. */
const CATCH_UP_HOURS = 6;
/** Reservations per transaction. */
const BATCH = 50;

/** Null: that job failed, and the next run does it. */
export type ReminderReport = {
  /** Reminders queued by this run. */
  reminders: number | null;
  requestsNudged: number | null;
  expiredCancelled: number | null;
  expiredNotified: number | null;
  /** Requests for a review queued by this run. */
  reviews: number | null;
  /** What the outbox sent at the end of the run. */
  mail: GuestMailReport;
};

type Reservation = typeof reservations.$inferSelect;
type Due = { reservation: Reservation; email: string; dueAt: Date };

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

const visitAt = (r: { date: string; time: string }) => zonedDateTime(r.date, r.time.slice(0, 5));

/**
 * Reservations in `status` that are due and that nobody was written to yet
 * about this date and time, in restaurants that are not locked by the
 * platform. Reminders are due when the restaurant wants them, open requests
 * a day before the visit.
 */
async function findDue(status: "confirmed" | "pending", now: Date, keep: (row: Reservation, dueAt: Date) => boolean): Promise<Due[]> {
  const today = dateStrInTz(now);
  const candidates = await db
    .select({ reservation: reservations, email: guests.email, sendAt: restaurants.reminderSendAt })
    .from(reservations)
    .innerJoin(guests, eq(guests.id, reservations.guestId))
    .innerJoin(restaurants, eq(restaurants.id, reservations.restaurantId))
    .where(
      and(
        gte(reservations.date, today),
        lte(reservations.date, addDaysStr(today, 2)),
        eq(reservations.status, status),
        ne(reservations.source, "walkin"),
        notInArray(reservations.restaurantId, platformLocked()),
      ),
    )
    // Always the same order, so two runs at once never wait for each other.
    .orderBy(reservations.id);
  const near = candidates
    .map(({ sendAt, ...d }) => ({ ...d, dueAt: reminderDueAt(d.reservation, status === "confirmed" ? sendAt : "day_before") }))
    .filter(
      ({ reservation: r, dueAt }) =>
        dueAt <= now &&
        keep(r, dueAt) &&
        visitAt(r) > now &&
        // Today's visits only when the run just missed them.
        (r.date > today || now.getTime() - dueAt.getTime() < CATCH_UP_HOURS * HOUR),
    );
  if (near.length === 0) return [];

  const written = await guestMailsOf(
    near.map((d) => d.reservation.id),
    ["reservation.reminder", "reservation.unanswered"],
  );
  return near.filter(({ reservation: r, dueAt }) => {
    const mine = written.filter((mail) => mail.entityId === r.id);
    if (mine.some((mail) => mail.about === reservationKey(r) && mail.status !== "skipped")) return false;
    if (mine.length > 0 || !r.reminderSentAt) return true;
    // Marked without a mail in the outbox: by an older version, or so long
    // ago that the mail is cleaned up. The mark is about this visit unless
    // it is older than any reminder for it could be.
    return r.reminderSentAt.getTime() < dueAt.getTime() - 60_000;
  });
}

/**
 * Runs `step` for each of them, a batch per transaction. The claim: the row
 * is locked, and only if it still has the date, the time and the status it
 * was selected for. Staff may move or cancel a reservation in between, and
 * the mail would then speak of a visit that is a week away.
 */
async function claimDue(due: Due[], now: Date, step: (tx: Tx, claimed: Due) => Promise<void>): Promise<void> {
  for (let i = 0; i < due.length; i += BATCH) {
    const batch = due.slice(i, i + BATCH);
    await db.transaction(async (tx) => {
      const unchanged = await tx
        .select({ id: reservations.id })
        .from(reservations)
        .where(
          or(
            ...batch.map(({ reservation: r }) =>
              and(
                eq(reservations.id, r.id),
                eq(reservations.date, r.date),
                eq(reservations.time, r.time),
                eq(reservations.status, r.status),
              ),
            ),
          ),
        )
        .orderBy(reservations.id)
        .for("update");
      if (unchanged.length === 0) return;
      const claimed = new Set(unchanged.map((r) => r.id));
      await tx.update(reservations).set({ reminderSentAt: now }).where(inArray(reservations.id, [...claimed]));
      for (const d of batch) if (claimed.has(d.reservation.id)) await step(tx, d);
    });
  }
}

// ─── Job 1: expired e-mail verifications ────────────────────────────

/**
 * The guest is told: one who overlooked the first mail would stand at the
 * door without a table. Not for a visit that is already over.
 */
async function tellExpired(tx: Tx, row: Reservation, now: Date): Promise<boolean> {
  if (visitAt(row) < now) return false;
  const [guest] = await tx.select({ email: guests.email }).from(guests).where(eq(guests.id, row.guestId)).limit(1);
  if (!guest || isPlaceholderEmail(guest.email)) return false;
  await queueReservationMail(tx, "reservation.expired", row, { now });
  return true;
}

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

  const cancelledRows: Reservation[] = [];
  let notified = 0;
  for (const { reservationId, restaurantId } of expired) {
    try {
      let told = false;
      const change = await changeReservation({
        restaurantId,
        id: reservationId,
        by: { system: "cron" },
        now,
        record: { expired: true },
        // The guest may have used the link this very moment.
        patch: async (current, tx) =>
          current.status === "pending" && (await awaitsVerification(tx, reservationId)) ? { status: "cancelled" } : null,
        also: async (tx, { after }) => {
          told = await tellExpired(tx, after, now);
        },
      });
      if (!change.ok) continue;
      cancelledRows.push(change.after);
      if (told) notified++;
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

  return { cancelled: cancelledRows.length, notified };
}

// ─── Job 2: reminders for confirmed reservations ────────────────────

export async function queueReminders(now: Date = new Date()): Promise<number> {
  const due = (
    await findDue("confirmed", now, (r, dueAt) => r.createdAt.getTime() <= dueAt.getTime() - REMINDER_MIN_AGE_HOURS * HOUR)
    // Without an address a text is still possible.
  ).filter((d) => !isPlaceholderEmail(d.email) || smsConfigured());
  let queued = 0;
  await claimDue(due, now, async (tx, { reservation, email }) => {
    if (isPlaceholderEmail(email)) {
      if ((await queueReservationText(tx, "reservation.reminder", reservation, { now })) !== null) queued++;
      return;
    }
    // Null: a run at the same moment queued it.
    if ((await queueReservationMail(tx, "reservation.reminder", reservation, { now })) !== null) queued++;
  });
  return queued;
}

// ─── Job 3: requests nobody answered ────────────────────────────────

export async function nudgeUnansweredRequests(now: Date = new Date()): Promise<number> {
  // Pending for three reasons: the restaurant has not answered, the guest
  // has not confirmed the e-mail address, or has not paid. Only the first is
  // chased here; the second has its own mail and its own deadline (job 1),
  // the third ends within the hour (lib/payments/work.ts).
  const unverified = await db
    .select({ id: bookingVerifications.reservationId })
    .from(bookingVerifications)
    .where(isNull(bookingVerifications.verifiedAt));
  const waitingForGuest = new Set(unverified.map((v) => v.id));

  const due = await findDue(
    "pending",
    now,
    // A table offered to the waitlist waits for the guest (lib/waitlist), and
    // so does one whose guest is still paying.
    (r) =>
      !r.offeredUntil &&
      r.waitingFor !== "payment" &&
      !waitingForGuest.has(r.id) &&
      r.createdAt.getTime() <= now.getTime() - REQUEST_NUDGE_MIN_AGE_HOURS * HOUR,
  );
  let nudged = 0;
  await claimDue(due, now, async (tx, { reservation, email }) => {
    if (!isPlaceholderEmail(email) && (await queueReservationMail(tx, "reservation.unanswered", reservation, { now })) === null) {
      return;
    }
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
          dedupe: `day-before:${reservationKey(reservation)}`,
          payload: { reminder: true },
        },
      },
      tx,
    );
    nudged++;
  });
  return nudged;
}

export async function runReminderJobs(now: Date = new Date()): Promise<ReminderReport> {
  const expired = await attempt("reminders", "unconfirmed bookings", () => cancelExpiredVerifications(now));
  const reminders = await attempt("reminders", "reminders", () => queueReminders(now));
  const requestsNudged = await attempt("reminders", "unanswered requests", () => nudgeUnansweredRequests(now));
  const reviews = await attempt("reminders", "reviews", () => queueReviewMails(now));
  return {
    reminders,
    requestsNudged,
    expiredCancelled: expired?.cancelled ?? null,
    expiredNotified: expired?.notified ?? null,
    reviews,
    mail: await drainGuestMail({ now }),
  };
}
