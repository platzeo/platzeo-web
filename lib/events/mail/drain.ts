/**
 * Sends the mails to restaurants that are waiting in `restaurant_mail_outbox`.
 *
 * The row is written by recordEvent() in the transaction of the guest's
 * action (lib/events/record.ts), so a mail is due exactly when the booking
 * exists, and the guest's request never waits for an SMTP server or fails
 * with it. Sending happens here, afterwards.
 *
 * Who drains, as with push (lib/events/push/drain.ts):
 *  - every server process right after commit (the NOTIFY of the change),
 *  - the cron job every minute as the net under it; it also queues the
 *    summary of the day for the restaurants that asked for one.
 *
 * What is decided at send time, not when the row is written:
 *  - the settings of the restaurant and who the mail goes to,
 *  - whether the restaurant is locked by the platform (then nothing is sent),
 *  - whether the mail would still be true: a request that staff confirmed in
 *    the meantime, or a reservation that was cancelled before its "new
 *    reservation" mail went out, is not announced any more.
 * The facts (name, phone, notes) are read at send time too; the outbox holds
 * ids and dates only.
 *
 * A row is claimed with a lease that is renewed before its mail is sent, so
 * two drains never send the same mail. If a process dies between the SMTP
 * server's answer and the update of the row, that one mail is sent again
 * when the lease runs out.
 */
import { and, asc, eq, inArray, lt, ne, sql } from "drizzle-orm";
import type { Broken } from "@/lib/cron";
import { db } from "@/lib/db";
import {
  eventSignups,
  events,
  guests,
  reservations,
  resourceBookings,
  resources,
  restaurantMailOutbox,
  reservationChangeRequests,
  reservationSeries,
  restaurants,
  tables,
  waitlistEntries,
} from "@/lib/db/schema";
import { dateStrInTz, minuteOfDayInTz, timeStrInTz } from "@/lib/dates";
import {
  activityBookingNotice,
  dailySummary,
  eventSignupNotice,
  reservationNotice,
  seriesNotice,
  unpaidNotice,
  waitlistNotice,
  type NoticeGuest,
  type NoticeMail,
  type NoticeRestaurant,
} from "@/lib/email/restaurant-notices";
import { sendMail } from "@/lib/email/transport";
import { reportError } from "@/lib/error-report";
import { isDeletedGuestEmail, isPlaceholderEmail } from "@/lib/guest-placeholder";
import { buildDisputeMail, buildFeeDueMail, buildRefundFailedMail, buildWithdrawalMail, queueFeeDueMails } from "@/lib/payments/owner-mails";
import { stillPaid } from "./guest-money";
import type { SeriesOutcome } from "@/lib/series/make";
import { paymentOf } from "@/lib/payments/store";
import { aboutPayment, adminTarget } from "@/lib/payments/subjects";
import { goesToOwner, wantsMail, type RestaurantMailKind } from "./kinds";
import { loadNotificationSettings, resolveOwners, resolveRecipients } from "./settings";

/** A mail that could not be sent within this time is given up. */
export const MAIL_MAX_AGE_MS = 24 * 60 * 60_000;
export const MAIL_MAX_ATTEMPTS = 8;
/** Minutes to wait after a failed attempt, by attempt number. */
const BACKOFF_MINUTES = [1, 2, 5, 15, 30, 60, 120];
const LEASE_SECONDS = 300;
const BATCH = 20;

/** The summary of the day is queued between these times of day (restaurant time). */
export const SUMMARY_FROM_MINUTE = 7 * 60;
export const SUMMARY_UNTIL_MINUTE = 12 * 60;

export type MailDrainReport = {
  rows: number;
  sent: number;
  skipped: number;
  failed: number;
  expired: number;
  summariesQueued: number;
} & Broken;

type OutboxRow = typeof restaurantMailOutbox.$inferSelect;

/** What goes out, for the tests' stand-in transport. */
export type OutgoingMail = NoticeMail & { to: string[]; fromName: string; replyTo: string | null };
export type MailSender = (mail: OutgoingMail) => Promise<boolean>;

type Built = { mail: NoticeMail; replyTo: string | null } | { skip: string };

function adminOrigin(): string {
  return (process.env.AUTH_URL || process.env.NEXT_PUBLIC_APP_URL || "https://www.platzeo.de").replace(/\/+$/, "");
}

/**
 * Links in the mails go through /admin/open, which makes the mail's
 * restaurant the active one first (a person can work in several).
 */
export function adminOpenUrl(restaurantId: string, target: Record<string, string>): string {
  const query = new URLSearchParams({ r: restaurantId, ...target });
  return `${adminOrigin()}/admin/open?${query.toString()}`;
}

function noticeGuest(g: { firstName: string | null; lastName: string | null; email: string | null; phone: string | null }): NoticeGuest {
  return {
    name: `${g.firstName ?? ""} ${g.lastName ?? ""}`.trim(),
    phone: (g.phone ?? "").trim(),
    email: g.email && !isPlaceholderEmail(g.email) ? g.email : "",
  };
}

async function tableNamesOf(ids: readonly (string | null | undefined)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => !!id))];
  if (wanted.length === 0) return new Map();
  const rows = await db.select({ id: tables.id, name: tables.name }).from(tables).where(inArray(tables.id, wanted));
  return new Map(rows.map((t) => [t.id, t.name]));
}

function tablesOf(r: { tableId: string | null; combinedTableIds: string[] | null }, names: Map<string, string>): string[] {
  const ids = [...new Set([r.tableId, ...(r.combinedTableIds ?? [])].filter((id): id is string => !!id))];
  return ids.map((id) => names.get(id)).filter((name): name is string => !!name);
}

// ── One builder per kind ──────────────────────────────────────────

async function buildReservation(row: OutboxRow, restaurant: NoticeRestaurant): Promise<Built> {
  if (!row.entityId) return { skip: "gone" };
  const [found] = await db
    .select({ reservation: reservations, guest: guests })
    .from(reservations)
    .innerJoin(guests, eq(guests.id, reservations.guestId))
    .where(and(eq(reservations.id, row.entityId), eq(reservations.restaurantId, row.restaurantId)))
    .limit(1);
  if (!found || isDeletedGuestEmail(found.guest.email)) return { skip: "gone" };
  const { reservation: r, guest } = found;

  const kind = row.kind as RestaurantMailKind;
  // Would the mail still be true?
  if (kind === "reservation.request" && (r.status !== "pending" || r.waitingFor === "payment")) return { skip: "outdated" };
  if (kind === "reservation.confirmed" && (r.status === "cancelled" || r.status === "no_show")) return { skip: "outdated" };
  if (kind === "reservation.cancelled" && r.status !== "cancelled") return { skip: "outdated" };
  if (kind === "reservation.changed" && r.status === "cancelled") return { skip: "outdated" };

  let wish: { date: string; time: string; partySize: number } | null = null;
  if (kind === "reservation.change_requested") {
    const [asked] = await db
      .select()
      .from(reservationChangeRequests)
      .where(and(eq(reservationChangeRequests.reservationId, r.id), eq(reservationChangeRequests.status, "open")))
      .limit(1);
    if (!asked) return { skip: "outdated" };
    wish = { date: asked.date, time: asked.time.slice(0, 5), partySize: asked.partySize };
  }

  const names = await tableNamesOf([r.tableId, ...(r.combinedTableIds ?? [])]);
  const previous = (row.payload as { previous?: { date?: unknown; time?: unknown; partySize?: unknown } }).previous;
  const person = noticeGuest(guest);
  return {
    replyTo: person.email || null,
    mail: reservationNotice({
      kind:
        kind === "reservation.request"
          ? // Queued again the day before the visit (lib/reminders.ts).
            (row.payload as { reminder?: unknown }).reminder === true
            ? "unanswered"
            : "request"
          : kind === "reservation.cancelled"
            ? "cancelled"
            : kind === "reservation.changed"
              ? "changed"
              : wish
                ? "change_requested"
                : "confirmed",
      wish,
      restaurant,
      guest: person,
      date: r.date,
      time: r.time.slice(0, 5),
      partySize: r.partySize,
      tables: tablesOf(r, names),
      occasion: r.occasion,
      notes: r.notes,
      customFields: r.customFields,
      previous:
        kind === "reservation.changed" &&
        previous &&
        typeof previous.date === "string" &&
        typeof previous.time === "string" &&
        typeof previous.partySize === "number"
          ? { date: previous.date, time: previous.time.slice(0, 5), partySize: previous.partySize }
          : null,
      adminUrl: adminOpenUrl(row.restaurantId, { reservation: r.id }),
    }),
  };
}

/** Somebody on the waitlist whose table is free. Entries that are gone or served are left out. */
async function buildWaitlist(row: OutboxRow, restaurant: NoticeRestaurant): Promise<Built> {
  const { date, entryIds, seatsOnly } = row.payload as { date?: unknown; entryIds?: unknown; seatsOnly?: unknown };
  const withoutTable = new Set(Array.isArray(seatsOnly) ? seatsOnly : []);
  const ids = Array.isArray(entryIds) ? entryIds.filter((id): id is string => typeof id === "string") : [];
  if (typeof date !== "string" || ids.length === 0) return { skip: "gone" };
  const rows = await db
    .select()
    .from(waitlistEntries)
    .where(
      and(
        eq(waitlistEntries.restaurantId, row.restaurantId),
        inArray(waitlistEntries.id, ids),
        eq(waitlistEntries.status, "waiting"),
        sql`${waitlistEntries.fitsAt} IS NOT NULL`,
      ),
    )
    .orderBy(asc(waitlistEntries.createdAt));
  if (rows.length === 0) return { skip: "outdated" };
  return {
    replyTo: null,
    mail: waitlistNotice({
      restaurant,
      date,
      rows: rows.map((e) => ({
        guestName: noticeGuest(e).name,
        time: (e.fitsAt ?? e.timeFrom).slice(0, 5),
        partySize: e.partySize,
        seatsOnly: withoutTable.has(e.id),
      })),
      adminUrl: adminOpenUrl(row.restaurantId, { date }),
    }),
  };
}

/** What the nightly job could not do for a reservation that repeats (lib/series). */
async function buildSeriesGaps(row: OutboxRow, restaurant: NoticeRestaurant): Promise<Built> {
  if (!row.entityId) return { skip: "gone" };
  const [found] = await db
    .select({ series: reservationSeries, guest: guests })
    .from(reservationSeries)
    .innerJoin(guests, eq(guests.id, reservationSeries.guestId))
    .where(and(eq(reservationSeries.id, row.entityId), eq(reservationSeries.restaurantId, row.restaurantId)))
    .limit(1);
  if (!found) return { skip: "gone" };
  const { closed = [], withoutTable = [], otherTable = [] } = row.payload as Partial<
    Pick<SeriesOutcome, "closed" | "withoutTable" | "otherTable">
  >;
  const [first] = [...withoutTable, ...otherTable.map((o) => o.date), ...closed].sort();
  if (!first) return { skip: "empty" };
  return {
    replyTo: null,
    mail: seriesNotice({
      restaurant,
      guestName: noticeGuest(found.guest).name,
      time: found.series.time.slice(0, 5),
      partySize: found.series.partySize,
      closed,
      withoutTable,
      otherTable,
      adminUrl: adminOpenUrl(row.restaurantId, { date: first }),
    }),
  };
}

async function buildEventSignup(row: OutboxRow, restaurant: NoticeRestaurant): Promise<Built> {
  if (!row.entityId) return { skip: "gone" };
  const [found] = await db
    .select({ signup: eventSignups, event: events })
    .from(eventSignups)
    .innerJoin(events, eq(events.id, eventSignups.eventId))
    .where(and(eq(eventSignups.id, row.entityId), eq(events.restaurantId, row.restaurantId)))
    .limit(1);
  if (!found || isDeletedGuestEmail(found.signup.email)) return { skip: "gone" };
  const { signup, event } = found;

  const created = row.kind === "event.signup";
  if (created && signup.status === "cancelled") return { skip: "outdated" };
  if (!created && signup.status !== "cancelled") return { skip: "outdated" };

  const [{ taken }] = await db
    .select({ taken: sql<number>`COALESCE(SUM(${eventSignups.partySize}), 0)::int` })
    .from(eventSignups)
    .where(and(eq(eventSignups.eventId, event.id), ne(eventSignups.status, "cancelled")));

  const person = noticeGuest(signup);
  return {
    replyTo: person.email || null,
    mail: eventSignupNotice({
      kind: created ? "created" : "cancelled",
      restaurant,
      guest: person,
      eventTitle: event.title,
      date: dateStrInTz(event.startsAt),
      time: timeStrInTz(event.startsAt),
      partySize: signup.partySize,
      paid: await stillPaid({ type: "signup", id: signup.id }, "de"),
      notes: signup.notes,
      seatsTaken: taken,
      capacity: event.signupCapacity,
      adminUrl: adminOpenUrl(row.restaurantId, { event: event.id }),
    }),
  };
}

async function buildActivityBooking(row: OutboxRow, restaurant: NoticeRestaurant): Promise<Built> {
  if (!row.entityId) return { skip: "gone" };
  const [found] = await db
    .select({ booking: resourceBookings, resource: resources, guest: guests })
    .from(resourceBookings)
    .innerJoin(resources, eq(resources.id, resourceBookings.resourceId))
    .innerJoin(guests, eq(guests.id, resourceBookings.guestId))
    .where(and(eq(resourceBookings.id, row.entityId), eq(resourceBookings.restaurantId, row.restaurantId)))
    .limit(1);
  if (!found || isDeletedGuestEmail(found.guest.email)) return { skip: "gone" };
  const { booking, resource, guest } = found;

  const created = row.kind === "resource.booking";
  if (created && (booking.status === "cancelled" || booking.waitingFor === "payment")) return { skip: "outdated" };
  if (!created && booking.status !== "cancelled") return { skip: "outdated" };

  const person = noticeGuest(guest);
  return {
    replyTo: person.email || null,
    mail: activityBookingNotice({
      kind: !created ? "cancelled" : booking.status === "pending" ? "request" : "confirmed",
      restaurant,
      guest: person,
      activityName: resource.name,
      date: dateStrInTz(booking.startsAt),
      time: timeStrInTz(booking.startsAt),
      endTime: timeStrInTz(booking.endsAt),
      partySize: booking.partySize,
      paid: await stillPaid({ type: "activity", id: booking.id }, "de"),
      notes: booking.notes,
      adminUrl: adminOpenUrl(row.restaurantId, { activity: booking.id }),
    }),
  };
}

/** A yes that ended because nobody paid. */
async function buildUnpaid(row: OutboxRow, restaurant: NoticeRestaurant): Promise<Built> {
  if (!row.entityId) return { skip: "gone" };
  const type = (row.payload as { of?: unknown }).of === "activity" ? "activity" : "reservation";
  const about = await aboutPayment(db, { id: row.entityId, subjectType: type, subjectId: row.entityId });
  if (!about?.guest || isDeletedGuestEmail(about.guest.email)) return { skip: "gone" };
  if (about.status !== "cancelled") return { skip: "outdated" };
  const person = noticeGuest(about.guest);
  const refused = !!(await paymentOf(type, row.entityId))?.refusedAt;
  return {
    replyTo: person.email || null,
    mail: unpaidNotice({
      why: refused ? "refused" : (row.payload as { offer?: unknown }).offer === true ? "offer" : "late",
      restaurant,
      guest: person,
      title: about.title,
      date: dateStrInTz(about.start),
      time: timeStrInTz(about.start),
      partySize: about.partySize,
      adminUrl: adminOpenUrl(row.restaurantId, adminTarget(about)),
    }),
  };
}

async function buildSummary(row: OutboxRow, restaurant: NoticeRestaurant, now: Date): Promise<Built> {
  const date = (row.payload as { date?: unknown }).date;
  // Yesterday's summary, sent today, would be wrong.
  if (typeof date !== "string" || date !== dateStrInTz(now)) return { skip: "outdated" };

  const rows = await db
    .select({ reservation: reservations, guest: guests })
    .from(reservations)
    .innerJoin(guests, eq(guests.id, reservations.guestId))
    .where(
      and(
        eq(reservations.restaurantId, row.restaurantId),
        eq(reservations.date, date),
        inArray(reservations.status, ["pending", "confirmed", "seated"]),
        // A guest who is still paying has no reservation yet.
        sql`${reservations.waitingFor} IS DISTINCT FROM 'payment'`,
      ),
    )
    .orderBy(asc(reservations.time), asc(reservations.createdAt));
  // A day without reservations is not worth a mail.
  if (rows.length === 0) return { skip: "empty" };

  const names = await tableNamesOf(rows.flatMap(({ reservation: r }) => [r.tableId, ...(r.combinedTableIds ?? [])]));
  return {
    replyTo: null,
    mail: dailySummary({
      restaurant,
      date,
      rows: rows.map(({ reservation: r, guest }) => ({
        time: r.time.slice(0, 5),
        partySize: r.partySize,
        guestName: noticeGuest(guest).name,
        tables: tablesOf(r, names),
        pending: r.status === "pending",
        notes: r.notes,
      })),
      adminUrl: adminOpenUrl(row.restaurantId, { date }),
    }),
  };
}

async function buildPayment(row: OutboxRow, restaurant: NoticeRestaurant, now: Date): Promise<Built> {
  const about = { id: row.restaurantId, name: restaurant.name };
  const linkTo = (target: Record<string, string>) => adminOpenUrl(row.restaurantId, target);
  const built =
    row.kind === "payment.fee_due"
      ? await buildFeeDueMail(about, linkTo, now)
      : !row.entityId
        ? { skip: "gone" }
        : row.kind === "payment.refund_failed"
          ? await buildRefundFailedMail(row.entityId, about, linkTo)
          : row.kind === "payment.withdrawal"
            ? await buildWithdrawalMail(row.entityId, about, linkTo)
          : await buildDisputeMail(row.entityId, about, linkTo);
  return "skip" in built ? built : { mail: built.mail, replyTo: null };
}

function build(row: OutboxRow, restaurant: NoticeRestaurant, now: Date): Promise<Built> {
  switch (row.kind as RestaurantMailKind) {
    case "reservation.request":
    case "reservation.confirmed":
    case "reservation.cancelled":
    case "reservation.changed":
    case "reservation.change_requested":
      return buildReservation(row, restaurant);
    case "series.gaps":
      return buildSeriesGaps(row, restaurant);
    case "waitlist.fits":
      return buildWaitlist(row, restaurant);
    case "event.signup":
    case "event.signup.cancelled":
      return buildEventSignup(row, restaurant);
    case "resource.booking":
    case "resource.booking.cancelled":
      return buildActivityBooking(row, restaurant);
    case "booking.unpaid":
      return buildUnpaid(row, restaurant);
    case "summary.daily":
      return buildSummary(row, restaurant, now);
    case "payment.dispute":
    case "payment.refund_failed":
    case "payment.fee_due":
    case "payment.withdrawal":
      return buildPayment(row, restaurant, now);
    default:
      return Promise.resolve({ skip: "unknown_kind" });
  }
}

// ── The outbox ────────────────────────────────────────────────────

async function claim(now: Date): Promise<OutboxRow[]> {
  const result = await db.execute(sql`
    UPDATE restaurant_mail_outbox
    SET attempts = attempts + 1,
        next_attempt_at = ${now.toISOString()}::timestamptz + make_interval(secs => ${LEASE_SECONDS})
    WHERE id IN (
      SELECT id FROM restaurant_mail_outbox
      WHERE status = 'pending' AND next_attempt_at <= ${now.toISOString()}::timestamptz
      ORDER BY id
      LIMIT ${BATCH}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id
  `);
  const ids = (result as unknown as { id: number | string }[]).map((r) => Number(r.id));
  if (ids.length === 0) return [];
  return db
    .select()
    .from(restaurantMailOutbox)
    .where(inArray(restaurantMailOutbox.id, ids))
    .orderBy(restaurantMailOutbox.id);
}

/**
 * Take the lease anew right before the mail is sent: with a slow mail server
 * the rows at the end of a batch wait longer than the first lease lasts.
 * False when another drain has the row by now (it counted an attempt more).
 */
async function stillMine(row: OutboxRow, now: Date): Promise<boolean> {
  const renewed = await db
    .update(restaurantMailOutbox)
    .set({ nextAttemptAt: new Date(now.getTime() + LEASE_SECONDS * 1000) })
    .where(
      and(
        eq(restaurantMailOutbox.id, row.id),
        eq(restaurantMailOutbox.attempts, row.attempts),
        eq(restaurantMailOutbox.status, "pending"),
      ),
    )
    .returning({ id: restaurantMailOutbox.id });
  return renewed.length > 0;
}

async function finish(
  row: OutboxRow,
  result: { status: "sent" | "skipped" | "failed" | "expired"; reason?: string | null; error?: string | null; recipients?: number },
  now: Date,
) {
  await db
    .update(restaurantMailOutbox)
    .set({
      status: result.status,
      reason: result.reason ?? null,
      lastError: result.error ?? null,
      recipientCount: result.recipients ?? null,
      processedAt: now,
    })
    .where(eq(restaurantMailOutbox.id, row.id));
}

const gaveUp = (row: OutboxRow) =>
  reportError(new Error("gave up a restaurant mail"), {
    source: "mail",
    mailKind: row.kind,
    restaurantId: row.restaurantId,
  });

async function sendRow(row: OutboxRow, send: MailSender, now: Date, report: MailDrainReport) {
  if (now.getTime() - row.createdAt.getTime() > MAIL_MAX_AGE_MS) {
    report.expired += 1;
    await finish(row, { status: "expired", error: row.lastError }, now);
    gaveUp(row);
    return;
  }
  const skip = async (reason: string) => {
    report.skipped += 1;
    await finish(row, { status: "skipped", reason }, now);
  };

  const [restaurant] = await db
    .select({ id: restaurants.id, name: restaurants.name, email: restaurants.email, status: restaurants.status })
    .from(restaurants)
    .where(eq(restaurants.id, row.restaurantId))
    .limit(1);
  if (!restaurant) return skip("gone");
  // Locked by the platform: nobody of the restaurant can open the admin, and
  // nothing about its guests is mailed to it. A paused subscription is not a
  // lock: its guests can still cancel, and the restaurant has to hear that.
  if (restaurant.status === "suspended") return skip("locked");

  const settings = await loadNotificationSettings(row.restaurantId);
  // The day-before nudge about a request nobody answered goes out even when
  // the request mail is off: the guest was told the restaurant will answer
  // (MX-05). Without it the request runs out unseen.
  const unansweredNudge =
    row.kind === "reservation.request" && (row.payload as { reminder?: unknown } | null)?.reminder === true;
  if (!unansweredNudge && !wantsMail(row.kind as RestaurantMailKind, settings)) return skip("setting");

  const recipients = goesToOwner(row.kind)
    ? await resolveOwners(row.restaurantId)
    : await resolveRecipients(row.restaurantId, settings, restaurant.email);
  if (recipients.addresses.length === 0) return skip("no_recipient");

  const built = await build(
    row,
    { name: restaurant.name, settingsUrl: `${adminOpenUrl(row.restaurantId, { settings: "notifications" })}` },
    now,
  );
  if ("skip" in built) return skip(built.skip);

  const ok = await send({
    ...built.mail,
    to: recipients.addresses,
    fromName: `platzeo – ${restaurant.name}`,
    replyTo: built.replyTo,
  });
  if (ok) {
    report.sent += 1;
    await finish(row, { status: "sent", recipients: recipients.addresses.length }, now);
    return;
  }

  report.failed += 1;
  const error = "the mail server did not accept the mail";
  if (row.attempts >= MAIL_MAX_ATTEMPTS) {
    await finish(row, { status: "failed", error }, now);
    gaveUp(row);
    return;
  }
  const minutes = BACKOFF_MINUTES[Math.min(row.attempts, BACKOFF_MINUTES.length) - 1] ?? 1;
  await db
    .update(restaurantMailOutbox)
    .set({ nextAttemptAt: new Date(now.getTime() + minutes * 60_000), lastError: error })
    .where(eq(restaurantMailOutbox.id, row.id));
}

/**
 * Queue today's summary for every restaurant that asked for one and has
 * none yet. Runs from the cron only. The unique key (restaurant, day) makes
 * it one summary per day however often this is called.
 */
export async function queueDailySummaries(now: Date = new Date()): Promise<number> {
  const minute = minuteOfDayInTz(now);
  if (minute < SUMMARY_FROM_MINUTE || minute >= SUMMARY_UNTIL_MINUTE) return 0;
  const today = dateStrInTz(now);
  const key = `summary.daily:${today}`;
  const result = await db.execute(sql`
    INSERT INTO restaurant_mail_outbox (restaurant_id, kind, dedupe_key, payload)
    SELECT s.restaurant_id, 'summary.daily', ${key}, jsonb_build_object('date', ${today}::text)
    FROM restaurant_notification_settings s
    JOIN restaurants r ON r.id = s.restaurant_id
    WHERE s.new_reservation = 'daily' AND r.status <> 'suspended'
    ON CONFLICT (restaurant_id, dedupe_key) DO NOTHING
    RETURNING id
  `);
  return (result as unknown as unknown[]).length;
}

const viaSmtp: MailSender = (mail) =>
  sendMail({ to: mail.to, subject: mail.subject, html: mail.html, fromName: mail.fromName, replyTo: mail.replyTo });

/**
 * Send everything that is due. Never throws.
 * `summaries`: also queue the summaries of the day first (the cron).
 * `send` and `now` are for the tests.
 */
export async function drainRestaurantMail(
  options: { now?: Date; send?: MailSender; summaries?: boolean } = {},
): Promise<MailDrainReport> {
  const report: MailDrainReport = { rows: 0, sent: 0, skipped: 0, failed: 0, expired: 0, summariesQueued: 0 };
  const send = options.send ?? viaSmtp;
  try {
    if (options.summaries) {
      try {
        report.summariesQueued = await queueDailySummaries(options.now ?? new Date());
      } catch (err) {
        report.broken = true;
        console.error("[mail] could not queue the daily summaries:", err);
      }
      try {
        await queueFeeDueMails(options.now ?? new Date());
      } catch (err) {
        report.broken = true;
        console.error("[mail] could not queue the mails about fees:", err);
      }
    }
    for (let round = 0; round < 25; round++) {
      const now = options.now ?? new Date();
      const rows = await claim(now);
      if (rows.length === 0) break;
      report.rows += rows.length;
      for (const row of rows) {
        try {
          if (!(await stillMine(row, options.now ?? new Date()))) continue;
          await sendRow(row, send, now, report);
        } catch (err) {
          // The lease keeps the row for a later drain.
          console.error(`[mail] could not send outbox row ${row.id}:`, err);
        }
      }
      if (rows.length < BATCH) break;
    }
  } catch (err) {
    report.broken = true;
    console.error("[mail] drain failed:", err);
  }
  return report;
}

/** Settled and abandoned rows older than this are deleted by the retention job. */
export const MAIL_RETENTION_DAYS = 30;

export async function pruneRestaurantMail(now: Date = new Date()): Promise<number> {
  const before = new Date(now.getTime() - MAIL_RETENTION_DAYS * 86_400_000);
  const rows = await db
    .delete(restaurantMailOutbox)
    .where(lt(restaurantMailOutbox.createdAt, before))
    .returning({ id: restaurantMailOutbox.id });
  return rows.length;
}
