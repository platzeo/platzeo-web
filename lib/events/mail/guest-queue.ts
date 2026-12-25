/**
 * Puts a mail to a guest into `guest_mail_outbox`. Every mail to a guest
 * starts here.
 *
 * Pass the transaction of the change the mail is about: the row is then
 * committed with the booking or not at all, and the database announces it on
 * commit, which makes the server processes send it (guest-drain.ts). The
 * caller never waits for a mail server and never fails with one.
 *
 * Names, dates and addresses are not stored: they are read when the mail is
 * sent (guest-build.ts). A mail about something that is deleted in the same
 * step is the exception, its facts travel in the payload until it is sent.
 */
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { db, type Database } from "@/lib/db";
import {
  eventSignups,
  events,
  guestMailOutbox,
  guests,
  resourceBookings,
  resources,
  restaurants,
  type reservations,
  type waitlistEntries,
} from "@/lib/db/schema";
import { dateStrInTz, timeStrInTz, zonedDateTime } from "@/lib/dates";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";
import { mobileNumber, wantsText } from "@/lib/sms/rules";
import { loadSmsSettings } from "@/lib/sms/settings";
import { smsConfigured } from "@/lib/sms/seven";
import { EVENTS_CHANNEL, type NotifyPayload } from "../channel";
import { listenForQueues } from "../wake";
import { CONFIRM_WITHIN_MS, LINK_GIVEN_UP_AFTER_MS, givenUpAt, guestMailKey, type GuestMailKind } from "./guest-kinds";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type DbOrTx = Database | Tx;

type Reservation = typeof reservations.$inferSelect;

export type GuestMailRequest = {
  kind: GuestMailKind;
  /** A text is a row of its own, sent by the same worker (lib/sms/build.ts). */
  channel?: "mail" | "sms";
  /** Given up then, when that is earlier than for the mail. */
  notAfter?: Date;
  restaurantId: string | null;
  /** The reservation, sign-up, activity booking, card or account. */
  entityId: string | null;
  /** Start of the visit the mail is about. */
  visit?: Date | null;
  /** Tells two mails of one kind about the same visit apart (guestMailKey). */
  moment?: Date | string | null;
  payload?: Record<string, unknown>;
  now?: Date;
};

/** "2026-12-24T19:00", in the time of the restaurant. */
export const visitKey = (visit: Date) => `${dateStrInTz(visit)}T${timeStrInTz(visit)}`;
export const reservationKey = (r: Pick<Reservation, "date" | "time">) => `${r.date}T${r.time.slice(0, 5)}`;

/**
 * Queue one mail. The id of its row, or null when this very mail is queued
 * or sent already.
 */
export async function queueGuestMail(conn: DbOrTx, request: GuestMailRequest, about?: string): Promise<number | null> {
  const now = request.now ?? new Date();
  const visit = request.visit ?? null;
  const named = about ?? (visit ? visitKey(visit) : null);
  const moment = request.moment instanceof Date ? request.moment.getTime().toString(36) : request.moment;
  const channel = request.channel ?? "mail";
  const givenUp = givenUpAt(request.kind, visit, now);
  const key = guestMailKey(request.kind, request.entityId ?? "", named, moment);
  const [row] = await conn
    .insert(guestMailOutbox)
    .values({
      restaurantId: request.restaurantId,
      kind: request.kind,
      channel,
      entityId: request.entityId,
      about: named,
      dedupeKey: channel === "sms" ? `sms:${key}` : key,
      payload: request.payload ?? {},
      nextAttemptAt: now,
      expiresAt: request.notAfter && request.notAfter < givenUp ? request.notAfter : givenUp,
      createdAt: now,
    })
    .onConflictDoNothing({ target: guestMailOutbox.dedupeKey })
    .returning({ id: guestMailOutbox.id });
  if (!row) return null;

  if (request.entityId) {
    // An earlier mail about the same thing that waits for its next attempt
    // is looked at now: it may not be true any more, and this one goes out
    // after it. One that is being sent at this moment is left alone.
    await conn.execute(sql`
      UPDATE guest_mail_outbox SET next_attempt_at = ${now.toISOString()}::timestamptz
      WHERE id IN (
        SELECT id FROM guest_mail_outbox
        WHERE entity_id = ${request.entityId} AND channel = ${channel} AND status = 'pending' AND id < ${row.id}
          AND next_attempt_at > ${now.toISOString()}::timestamptz
        FOR UPDATE SKIP LOCKED
      )
    `);
  }

  const payload: NotifyPayload = { r: "", m: 1 };
  await conn.execute(sql`SELECT pg_notify(${EVENTS_CHANNEL}, ${JSON.stringify(payload)})`);
  listenForQueues();
  return row.id;
}

// ── Reservations ──────────────────────────────────────────────────

/** What a mail about one date says about the series it belongs to. */
export type SeriesNote =
  | { kind: "created"; intervalWeeks: number; until: string | null; closed: string[] }
  /** The same happened to every later date, but for those cancelled because the house is closed and those agreed on their own. */
  | { kind: "changed" | "cancelled"; closed: string[]; kept: string[] };

export type ReservationMailOptions = {
  series?: SeriesNote;
  moment?: Date | string | null;
  /** The visit before a change. */
  previous?: Pick<Reservation, "date" | "time" | "partySize">;
  /** The guest asked for the change: also a new number of guests is confirmed. */
  byGuest?: boolean;
  /** The restaurant said yes to a change, not to a request. */
  change?: boolean;
  /** What the mail about a reopened request takes back. */
  ending?: "declined" | "guest" | "expired";
  /** Written in this language instead of the booking's. */
  lang?: string | null;
  /** Send it although the guest got the same mail before. */
  again?: boolean;
  /** No text next to the mail: the guest did this themselves a moment ago. */
  noText?: boolean;
  /** The refund or the collection the mail is about. */
  refundId?: string;
  attemptId?: string;
  now?: Date;
};

/** The mail, and next to it the text where the restaurant sends one. The id is the mail's. */
export async function queueReservationMail(
  conn: DbOrTx,
  kind: GuestMailKind,
  reservation: Pick<Reservation, "id" | "restaurantId" | "phone" | "date" | "time">,
  options: ReservationMailOptions = {},
): Promise<number | null> {
  const { previous, byGuest, change, ending, lang, again, series, refundId, attemptId } = options;
  const id = await queueGuestMail(
    conn,
    {
      kind,
      restaurantId: reservation.restaurantId,
      entityId: reservation.id,
      visit: zonedDateTime(reservation.date, reservation.time.slice(0, 5)),
      moment: options.moment,
      payload: {
        ...(previous ? { previous: reservationKey(previous), previousPartySize: previous.partySize } : {}),
        ...(byGuest ? { byGuest: true, again: true } : {}),
        ...(change ? { change: true } : {}),
        ...(ending ? { ending } : {}),
        ...(lang ? { lang } : {}),
        ...(again ? { again: true } : {}),
        ...(series ? { series } : {}),
        ...(refundId ? { refundId } : {}),
        ...(attemptId ? { attemptId } : {}),
      },
      now: options.now,
    },
    reservationKey(reservation),
  );
  if (id !== null && !again && !byGuest && !options.noText) await queueReservationText(conn, kind, reservation, options);
  return id;
}

/** A text that is late by half a day helps nobody. */
const TEXT_GIVEN_UP_AFTER_MS = 12 * 3_600_000;

/**
 * Queue the text for a message, when the restaurant sends it as one and the
 * reservation has a mobile number we write to (lib/sms/rules.ts). Called on
 * its own for a guest without an e-mail address.
 */
export async function queueReservationText(
  conn: DbOrTx,
  kind: GuestMailKind,
  reservation: Pick<Reservation, "id" | "restaurantId" | "phone" | "date" | "time">,
  options: Pick<ReservationMailOptions, "moment" | "previous" | "now"> = {},
): Promise<number | null> {
  if (!smsConfigured()) return null;
  const now = options.now ?? new Date();
  const visit = zonedDateTime(reservation.date, reservation.time.slice(0, 5));
  if (visit <= now || !wantsText(await loadSmsSettings(reservation.restaurantId, conn), kind, reservation.date, now)) return null;
  const [house] = await conn
    .select({ country: restaurants.country })
    .from(restaurants)
    .where(eq(restaurants.id, reservation.restaurantId))
    .limit(1);
  if (!mobileNumber(reservation.phone, house?.country)) return null;
  return queueGuestMail(
    conn,
    {
      kind,
      channel: "sms",
      restaurantId: reservation.restaurantId,
      entityId: reservation.id,
      visit,
      notAfter: new Date(Math.min(visit.getTime(), now.getTime() + TEXT_GIVEN_UP_AFTER_MS)),
      moment: options.moment,
      payload: options.previous ? { previous: reservationKey(options.previous) } : {},
      now,
    },
    reservationKey(reservation),
  );
}

/**
 * Until when an online booking waits for the guest's confirmation while the
 * link has not been sent: a day, at the latest until the visit begins. The
 * half hour a guest has starts when the mail server took the mail
 * (guest-build.ts). A link that cannot be delivered must not keep a table
 * for weeks: within the day staff see it in the reservation and can confirm
 * the booking themselves.
 */
export function holdUntilLinkIsSent(reservation: { date: string; time: string }, now: Date = new Date()): Date {
  const visit = zonedDateTime(reservation.date, reservation.time.slice(0, 5)).getTime();
  const longest = Math.min(visit, now.getTime() + LINK_GIVEN_UP_AFTER_MS);
  return new Date(Math.max(longest, now.getTime() + CONFIRM_WITHIN_MS));
}

export type GuestNotified = "confirmed" | "declined" | "cancelled" | "changed" | "reopened" | "unconfirmed";

/**
 * Which mail a change by the restaurant causes:
 *  - confirmed (from a request, or a cancellation taken back): confirmation;
 *  - a request declined: its own wording, it was never a reservation;
 *  - cancelled: cancellation;
 *  - a "no" taken back: the guest holds a mail that says it was declined,
 *    cancelled or ran out, and is told that the request is open again;
 *  - a "yes" taken back ("Rückgängig" after "Bestätigen", S2CE-1): the guest
 *    is told that the confirmation does not hold yet;
 *  - date or time changed while the visit is ahead: the new time.
 */
export function guestMailForChange(
  before: Pick<Reservation, "status" | "date" | "time">,
  after: Pick<Reservation, "status" | "date" | "time">,
): GuestNotified | null {
  if (before.status !== after.status) {
    if (after.status === "confirmed" && (before.status === "pending" || before.status === "cancelled")) return "confirmed";
    if (after.status === "cancelled") return before.status === "pending" ? "declined" : "cancelled";
    if (after.status === "pending" && before.status === "cancelled") return "reopened";
    if (after.status === "pending" && before.status === "confirmed") return "unconfirmed";
  }
  const moved = reservationKey(before) !== reservationKey(after);
  return moved && (after.status === "pending" || after.status === "confirmed") ? "changed" : null;
}

/**
 * Queue the mail a change by the restaurant causes, in the transaction of
 * the change. Answers which one, or null when the guest gets none: a
 * walk-in, a guest without an address, a change nobody has to be told.
 */
export async function queueMailForChange(
  tx: DbOrTx,
  change: { before: Reservation; after: Reservation; ending?: ReservationMailOptions["ending"] | null; series?: SeriesNote },
): Promise<GuestNotified | null> {
  const { before, after } = change;
  // A table offered to somebody on the waitlist was never requested or
  // reserved; what they are told follows the offer (lib/waitlist/follow.ts).
  if (before.offeredUntil && after.status !== "confirmed") return null;
  const kind = guestMailForChange(before, after);
  if (!kind || after.source === "walkin") return null;
  // The guest was still paying and has heard nothing of a reservation yet.
  if (before.waitingFor === "payment") return null;
  const [guest] = await tx.select({ email: guests.email }).from(guests).where(eq(guests.id, after.guestId)).limit(1);
  if (!guest) return null;
  if (isPlaceholderEmail(guest.email)) {
    await queueReservationText(tx, `reservation.${kind}`, after, { moment: after.updatedAt, ...(kind === "changed" ? { previous: before } : {}) });
    return null;
  }
  await queueReservationMail(tx, `reservation.${kind}`, after, {
    moment: after.updatedAt,
    series: change.series,
    ...(kind === "changed" ? { previous: before } : {}),
    ...(kind === "reopened" ? { ending: change.ending ?? "declined" } : {}),
  });
  return kind;
}

// ── The waitlist ──────────────────────────────────────────────────

/** What the mail about a waitlist entry says that is deleted by the time it is sent. */
export type WaitlistSnapshot = Pick<
  typeof waitlistEntries.$inferSelect,
  "email" | "firstName" | "lastName" | "date" | "timeFrom" | "timeTo" | "partySize" | "lang"
>;

const waitlistSnapshot = (e: WaitlistSnapshot): WaitlistSnapshot => ({
  email: e.email,
  firstName: e.firstName,
  lastName: e.lastName,
  date: e.date,
  timeFrom: e.timeFrom,
  timeTo: e.timeTo,
  partySize: e.partySize,
  lang: e.lang,
});

export function queueWaitlistMail(
  conn: DbOrTx,
  kind: Extract<GuestMailKind, `waitlist.${string}`>,
  entry: typeof waitlistEntries.$inferSelect,
  options: {
    moment?: Date | string | null;
    withdrawn?: boolean;
    /** The reservation this offer is: a later one has a mail of its own. */
    offerId?: string;
    /** The entry is deleted in the same step: what the mail needs to know. */
    snapshot?: boolean;
    now?: Date;
  } = {},
): Promise<number | null> {
  return queueGuestMail(conn, {
    kind,
    restaurantId: entry.restaurantId,
    entityId: entry.id,
    visit: zonedDateTime(entry.date, entry.timeTo.slice(0, 5)),
    moment: options.moment,
    payload: {
      ...(options.withdrawn ? { withdrawn: true } : {}),
      ...(options.offerId ? { offerId: options.offerId } : {}),
      ...(options.snapshot ? { snapshot: waitlistSnapshot(entry) } : {}),
    },
    now: options.now,
  });
}

// ── Event sign-ups and activity bookings ──────────────────────────

type Signup = Pick<typeof eventSignups.$inferSelect, "id" | "updatedAt">;
type Booking = Pick<typeof resourceBookings.$inferSelect, "id" | "restaurantId" | "startsAt" | "updatedAt">;

export function queueSignupMail(
  conn: DbOrTx,
  kind: Extract<GuestMailKind, `signup.${string}`> | "event.cancelled",
  restaurantId: string,
  event: { startsAt: Date },
  signup: Signup,
  options: {
    lang?: string | null;
    repeated?: boolean;
    moment?: string;
    refundId?: string;
    /** The start before the event was moved. */
    previous?: Date;
    now?: Date;
  } = {},
): Promise<number | null> {
  const now = options.now ?? new Date();
  return queueGuestMail(conn, {
    kind,
    restaurantId,
    entityId: signup.id,
    visit: event.startsAt,
    moment: options.moment ?? (options.repeated ? now : signup.updatedAt),
    payload: {
      ...(options.lang ? { lang: options.lang } : {}),
      ...(options.repeated ? { again: true } : {}),
      ...(options.previous ? { previous: visitKey(options.previous) } : {}),
      ...(options.refundId ? { refundId: options.refundId } : {}),
    },
    now,
  });
}

export function queueActivityMail(
  conn: DbOrTx,
  kind: Extract<GuestMailKind, `activity.${string}`>,
  booking: Booking,
  options: {
    /** An open request that is turned down: the guest never had a booking. */
    declined?: boolean;
    /** The booking is deleted in the same step: what the mail needs to know. */
    snapshot?: ActivitySnapshot;
    moment?: string;
    refundId?: string;
    now?: Date;
  } = {},
): Promise<number | null> {
  return queueGuestMail(conn, {
    kind,
    restaurantId: booking.restaurantId,
    entityId: booking.id,
    visit: booking.startsAt,
    moment: options.moment ?? booking.updatedAt,
    payload: {
      ...(options.refundId ? { refundId: options.refundId } : {}),
      ...(options.declined ? { declined: true } : {}),
      ...(options.snapshot ? { snapshot: options.snapshot } : {}),
    },
    now: options.now,
  });
}

// ── Mails about something that is deleted ─────────────────────────

/** What the mail about an activity booking says that is deleted by the time it is sent. */
export type ActivitySnapshot = {
  guestId: string;
  email: string;
  firstName: string;
  lastName: string;
  resourceName: string;
  startsAt: string;
  endsAt: string;
  partySize: number;
  lang: string | null;
};

export function activitySnapshot(
  guest: Pick<typeof guests.$inferSelect, "id" | "firstName" | "lastName" | "email">,
  resourceName: string | null | undefined,
  booking: Pick<typeof resourceBookings.$inferSelect, "startsAt" | "endsAt" | "partySize" | "lang">,
): ActivitySnapshot {
  return {
    guestId: guest.id,
    email: guest.email,
    firstName: guest.firstName,
    lastName: guest.lastName,
    resourceName: resourceName ?? "Aktivität",
    startsAt: booking.startsAt.toISOString(),
    endsAt: booking.endsAt.toISOString(),
    partySize: booking.partySize,
    lang: booking.lang,
  };
}

/** The same for a sign-up. */
export type SignupSnapshot = {
  email: string;
  firstName: string;
  lastName: string;
  partySize: number;
  lang: string | null;
  title: string;
  startsAt: string;
  endsAt: string;
};

export function signupSnapshot(
  signup: Pick<typeof eventSignups.$inferSelect, "email" | "firstName" | "lastName" | "partySize" | "lang">,
  event: Pick<typeof events.$inferSelect, "title" | "startsAt" | "endsAt">,
): SignupSnapshot {
  return {
    email: signup.email,
    firstName: signup.firstName,
    lastName: signup.lastName,
    partySize: signup.partySize,
    lang: signup.lang,
    title: event.title,
    startsAt: event.startsAt.toISOString(),
    endsAt: event.endsAt.toISOString(),
  };
}

const waitingFor = (id: SQL | typeof resourceBookings.id | typeof eventSignups.id, kinds: GuestMailKind[]) =>
  sql`EXISTS (
    SELECT 1 FROM ${guestMailOutbox}
    WHERE ${guestMailOutbox.entityId} = ${id} AND ${guestMailOutbox.status} = 'pending'
      AND ${inArray(guestMailOutbox.kind, kinds)}
  )`;

async function keepFacts(tx: Tx, entityId: string, kinds: GuestMailKind[], snapshot: ActivitySnapshot | SignupSnapshot) {
  await tx
    .update(guestMailOutbox)
    .set({ payload: sql`${guestMailOutbox.payload} || (${JSON.stringify({ snapshot })}::text)::jsonb` })
    .where(
      and(eq(guestMailOutbox.entityId, entityId), eq(guestMailOutbox.status, "pending"), inArray(guestMailOutbox.kind, kinds)),
    );
}

/**
 * Before activity bookings are deleted: a cancellation of one of them that
 * still waits for the mail server gets the facts it needs, or the guest
 * would never hear of it. `which` picks the bookings.
 */
export async function keepWaitingActivityMails(tx: Tx, which: SQL): Promise<void> {
  const kinds: GuestMailKind[] = ["activity.cancelled", "activity.removed"];
  const rows = await tx
    .select({ booking: resourceBookings, guest: guests, resourceName: resources.name })
    .from(resourceBookings)
    .innerJoin(guests, eq(guests.id, resourceBookings.guestId))
    .innerJoin(resources, eq(resources.id, resourceBookings.resourceId))
    .where(and(which, eq(resourceBookings.status, "cancelled"), waitingFor(resourceBookings.id, kinds)))
    .orderBy(resourceBookings.id)
    .for("update", { of: resourceBookings });
  for (const { booking, guest, resourceName } of rows) {
    await keepFacts(tx, booking.id, kinds, activitySnapshot(guest, resourceName, booking));
  }
}

/** The same before event sign-ups are deleted. */
export async function keepWaitingSignupMails(tx: Tx, which: SQL): Promise<void> {
  const kinds: GuestMailKind[] = ["signup.cancelled", "signup.removed"];
  const rows = await tx
    .select({ signup: eventSignups, event: events })
    .from(eventSignups)
    .innerJoin(events, eq(events.id, eventSignups.eventId))
    .where(and(which, eq(eventSignups.status, "cancelled"), waitingFor(eventSignups.id, kinds)))
    .orderBy(eventSignups.id)
    .for("update", { of: eventSignups });
  for (const { signup, event } of rows) await keepFacts(tx, signup.id, kinds, signupSnapshot(signup, event));
}

// ── Gift vouchers ─────────────────────────────────────────────────

/** `moment`: staff may send it as often as somebody asks for it. */
export function queueVoucherMail(
  conn: DbOrTx,
  kind: Extract<GuestMailKind, `voucher.${string}`>,
  voucher: { id: string; restaurantId: string | null },
  options: { moment?: string | null; refundId?: string; payload?: Record<string, unknown>; now?: Date } = {},
): Promise<number | null> {
  const { moment, refundId, payload, now } = options;
  return queueGuestMail(conn, { kind, restaurantId: voucher.restaurantId, entityId: voucher.id, moment, payload: { ...payload, ...(refundId ? { refundId } : {}) }, now });
}

// ── Guest accounts ────────────────────────────────────────────────

/**
 * A mail of a guest account. The routes limit how often one may be asked
 * for, so each call is a mail of its own.
 */
export function queueAccountMail(
  conn: DbOrTx,
  kind: Extract<GuestMailKind, `account.${string}`>,
  accountId: string | null,
  payload: Record<string, unknown> = {},
): Promise<number | null> {
  return queueGuestMail(conn, { kind, restaurantId: null, entityId: accountId, moment: crypto.randomUUID(), payload });
}

/**
 * Sign-in and password links that were asked for and are not sent yet are
 * void from now on, like the ones that were (setGuestPassword in
 * lib/guest-auth.ts). A link whose mail is being built at this moment is
 * waited for: its token exists afterwards and can be voided with the rest.
 */
export async function endWaitingLinks(tx: Tx, accountId: string, now: Date): Promise<void> {
  await tx
    .update(guestMailOutbox)
    .set({ status: "skipped", reason: "outdated", payload: {}, claimedUntil: null, processedAt: now })
    .where(
      and(
        eq(guestMailOutbox.entityId, accountId),
        eq(guestMailOutbox.status, "pending"),
        inArray(guestMailOutbox.kind, ["account.link", "account.password"]),
      ),
    );
}

/** Mails of these reservations and kinds, oldest first (the reminder job). */
export function guestMailsOf(entityIds: string[], kinds: GuestMailKind[], conn: DbOrTx = db) {
  return conn
    .select()
    .from(guestMailOutbox)
    .where(and(inArray(guestMailOutbox.entityId, entityIds), inArray(guestMailOutbox.kind, kinds), eq(guestMailOutbox.channel, "mail")))
    .orderBy(guestMailOutbox.id);
}
