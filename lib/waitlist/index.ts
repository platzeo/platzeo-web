/**
 * The waitlist of a full day.
 *
 * A guest leaves a name, an address, the size of the party and the start
 * times they would take. Every minute the cron looks whether a table has
 * become free that fits somebody (`checkWaitlists`) and tells the
 * restaurant. Staff offer it with one press (`offerTable`): that makes a
 * pending reservation with `offeredUntil`, which holds the table everywhere
 * like any other. The guest accepts with one press (`acceptOffer`), or the
 * offer ends and the guest is still on the list.
 *
 * A group that books on request can fit into the free seats without a table
 * for it. An offer then holds nothing, and others could book the seats while
 * the guest says yes: staff are told, and pick the tables or go without.
 *
 * Counting: the offer takes a unit of the plan like an online booking and
 * gives it back when it ends. A place on the list costs nothing.
 *
 * Entries are deleted after their day (`pruneWaitlist`), when the guest
 * leaves, or when staff remove them.
 */
import { and, asc, eq, gte, inArray, isNull, lt, lte, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Broken } from "@/lib/cron";
import { db } from "@/lib/db";
import { guests, reservations, restaurants, waitlistEntries } from "@/lib/db/schema";
import { adjacentDates, bookingLock, turnoverMinutesFor } from "@/lib/availability";
import { sendQuotaMailsInBackground } from "@/lib/billing/notify";
import { consumeReservationQuota, releaseReservationQuota, type ConsumeResult } from "@/lib/billing/quota";
import { loadBookingDays, tableColumns, type BookingDays } from "@/lib/booking-days";
import { loadOpening } from "@/lib/closures";
import { dateStrInTz, zonedDateTime } from "@/lib/dates";
import { recordEvent, recordReservationCreated, type EventBy, type Tx } from "@/lib/events";
import { shortDate } from "@/lib/events/diff";
import { queueReservationMail, queueWaitlistMail } from "@/lib/events/mail/guest-queue";
import { guestLangOf } from "@/lib/guest-language";
import { guaranteeOf, holdForPayment, type Guarantee } from "@/lib/payments/booking";
import { paymentOfReservation } from "@/lib/payments/store";
import { bookingLink, type PaymentLink } from "@/lib/payments/token";
import { changeReservationIn, type Reservation } from "@/lib/reservation-change";
import { dispatchWebhook, type WebhookEvent } from "@/lib/webhooks";
import { entryLabel } from "./label";
import { SHORTEST_OFFER_MINUTES, bestTime, inWindow, offerEnd } from "./rules";

type Restaurant = typeof restaurants.$inferSelect;
export type WaitlistEntry = typeof waitlistEntries.$inferSelect;

const hhmm = (time: string) => time.slice(0, 5);

const entity = (entry: WaitlistEntry) => ({ type: "waitlist_entry", id: entry.id, label: entryLabel(entry) });

export function announce(event: Extract<WebhookEvent, `waitlist.${string}`>, entry: WaitlistEntry, extra: Record<string, unknown> = {}) {
  dispatchWebhook({ restaurantId: entry.restaurantId, event, data: { entry, ...extra } });
}

/** `table`: one that fits is free, else only seats enough at several tables. */
type FreeTime = { time: string; table: boolean };

/** The starts the guest would take that there is room at, far enough ahead to offer them. */
function freeTimesFor(restaurant: Restaurant, days: BookingDays, entry: WaitlistEntry, now: Date): FreeTime[] {
  const { date, partySize } = entry;
  const durationMinutes = turnoverMinutesFor(restaurant, partySize);
  return inWindow(days.slots(entry.date, entry.partySize), entry)
    .filter(
      (s) =>
        s.available &&
        zonedDateTime(entry.date, s.time).getTime() - now.getTime() >= 2 * SHORTEST_OFFER_MINUTES * 60_000,
    )
    .map(({ time }) => {
      const seated = days.seat({ date, time, partySize, durationMinutes });
      return { time, table: seated.ok && seated.tables.length > 0 };
    });
}

const times = (free: readonly FreeTime[]) => free.map((f) => f.time);

/** The one of them to offer, if any: with a table before one with seats only. */
const suggestedTime = (free: readonly FreeTime[], entry: WaitlistEntry) =>
  bestTime(times(free.filter((f) => f.table)), entry) ?? bestTime(times(free), entry);

/** The limits for guests who book do not apply: here the restaurant decides. */
const forStaff = (restaurant: Restaurant): Restaurant => ({ ...restaurant, minAdvanceHours: 0, sameDayCutoff: null });

// ─── Joining and leaving ────────────────────────────────────────────

export type JoinInput = Pick<
  WaitlistEntry,
  "date" | "timeFrom" | "timeTo" | "partySize" | "firstName" | "lastName" | "email" | "phone" | "lang" | "reviewNotice"
>;

/**
 * Put a guest on the list of a day. The same address asked twice keeps the
 * first entry; the caller answers both the same way, so nobody learns who
 * is on the list.
 */
export async function joinWaitlist(restaurant: Restaurant, input: JoinInput, now: Date = new Date()): Promise<WaitlistEntry> {
  const result = await db.transaction(async (tx) => {
    const [added] = await tx
      .insert(waitlistEntries)
      .values({ ...input, restaurantId: restaurant.id, createdAt: now, updatedAt: now })
      .onConflictDoNothing()
      .returning();
    if (!added) {
      const [entry] = await tx
        .select()
        .from(waitlistEntries)
        .where(
          and(
            eq(waitlistEntries.restaurantId, restaurant.id),
            eq(waitlistEntries.date, input.date),
            eq(waitlistEntries.email, input.email),
            ne(waitlistEntries.status, "booked"),
          ),
        )
        .limit(1);
      return { entry, added: false };
    }
    await recordEvent(
      { guest: null },
      { action: "waitlist.joined", restaurantId: restaurant.id, entity: entity(added), realtime: { date: added.date } },
      tx,
    );
    await queueWaitlistMail(tx, "waitlist.joined", added, { now });
    return { entry: added, added: true };
  });
  if (result.added) announce("waitlist.created", result.entry);
  return result.entry;
}

/** The guest leaves, or the list is closed for them. An open offer ends with it. */
export async function removeEntry(restaurantId: string, entryId: string, by: EventBy, now: Date = new Date()): Promise<boolean> {
  const gone = await db.transaction(async (tx) => {
    const entry = await lockEntry(tx, restaurantId, entryId);
    if (!entry || entry.status === "booked") return null;
    await removeIn(tx, entry, by, now);
    return entry;
  });
  if (gone) announce("waitlist.removed", gone, { removedBy: "guest" in by ? "guest" : "restaurant" });
  return gone !== null;
}

/** The entry is locked by the caller. */
async function removeIn(tx: Tx, entry: WaitlistEntry, by: EventBy, now: Date, tell = !("guest" in by)): Promise<void> {
  if (entry.reservationId) await deleteOffer(tx, entry, by, now);
  await tx.delete(waitlistEntries).where(eq(waitlistEntries.id, entry.id));
  await recordEvent(
    by,
    { action: "waitlist.removed", restaurantId: entry.restaurantId, entity: entity(entry), realtime: { date: entry.date } },
    tx,
  );
  // Whoever did not leave by themselves would wait for nothing.
  if (tell) await queueWaitlistMail(tx, "waitlist.closed", entry, { snapshot: true, now });
}

/**
 * The restaurant is archived, in the transaction that does it: nobody waits
 * there any more, offers end and every guest is told. An offer the guest has
 * taken and is paying for is a booking and stays. Announce who is returned
 * after the commit (`announceClosed`).
 */
export async function closeWaitlists(tx: Tx, restaurantId: string, by: EventBy, now: Date = new Date()): Promise<WaitlistEntry[]> {
  const open = and(
    eq(waitlistEntries.restaurantId, restaurantId),
    ne(waitlistEntries.status, "booked"),
    gte(waitlistEntries.date, dateStrInTz(now)),
  );
  await lockGuests(tx, restaurantId, open!);
  // All offers first, in one order: each that ends takes the counter of the
  // plan, and must not wait for a row while it has it.
  await tx
    .select({ id: reservations.id })
    .from(reservations)
    .where(inArray(reservations.id, tx.select({ id: waitlistEntries.reservationId }).from(waitlistEntries).where(open)))
    .orderBy(reservations.id)
    .for("update");
  const rows = await tx
    .select({ entry: waitlistEntries, waitingFor: reservations.waitingFor })
    .from(waitlistEntries)
    .leftJoin(reservations, eq(reservations.id, waitlistEntries.reservationId))
    .where(open)
    .orderBy(waitlistEntries.id)
    .for("update", { of: waitlistEntries });
  const closed = rows.filter((row) => row.waitingFor !== "payment").map((row) => row.entry);
  for (const entry of closed) await removeIn(tx, entry, by, now);
  return closed;
}

/**
 * Two guest records become one (lib/guests/merge.ts): the entries under the
 * old address go to the new one. On a day both wait for, one stays: the one
 * with an offer, else the one that has waited longer. Nobody is told, the
 * person is still on the list. Returns who went, for `announceClosed`.
 */
export async function moveEntries(tx: Tx, restaurantId: string, from: string, to: string, by: EventBy, now: Date): Promise<WaitlistEntry[]> {
  const under = (address: string) =>
    and(eq(waitlistEntries.restaurantId, restaurantId), eq(waitlistEntries.email, address), ne(waitlistEntries.status, "booked"));
  const seen = await tx.select().from(waitlistEntries).where(or(under(from), under(to))).orderBy(waitlistEntries.id);
  const entries: WaitlistEntry[] = [];
  for (const { id } of seen) {
    const entry = await lockEntry(tx, restaurantId, id);
    if (entry && entry.status !== "booked") entries.push(entry);
  }
  const rank = (e: WaitlistEntry) => (e.status === "offered" ? 0 : 1);
  const gone: WaitlistEntry[] = [];
  for (const date of new Set(entries.map((e) => e.date))) {
    const [, ...rest] = entries
      .filter((e) => e.date === date)
      .sort((a, b) => rank(a) - rank(b) || a.createdAt.getTime() - b.createdAt.getTime());
    gone.push(...rest);
  }
  for (const entry of gone) await removeIn(tx, entry, by, now, false);
  await tx
    .update(waitlistEntries)
    .set({ email: to, updatedAt: now })
    .where(and(eq(waitlistEntries.restaurantId, restaurantId), eq(waitlistEntries.email, from)));
  return gone;
}

export function announceClosed(entries: readonly WaitlistEntry[]): void {
  for (const entry of entries) announce("waitlist.removed", entry, { removedBy: "restaurant" });
}

/**
 * Does the restaurant still take guests? Holds its row, so nobody archives it
 * before the offer or the yes is written. Before every other lock, as
 * archiving does.
 */
async function isRunning(tx: Tx, restaurantId: string): Promise<boolean> {
  const [row] = await tx.select({ status: restaurants.status }).from(restaurants).where(eq(restaurants.id, restaurantId)).for("share");
  return !!row && row.status !== "archived" && row.status !== "suspended";
}

/**
 * The guests behind these entries, locked before anything of theirs, as when
 * two records become one (lib/guests/merge.ts): an offer writes the guest or
 * deletes them again. Who only pays or books meanwhile is not held up.
 */
async function lockGuests(tx: Tx, restaurantId: string, entries: SQL): Promise<void> {
  await tx.execute(sql`
    SELECT id FROM guests WHERE restaurant_id = ${restaurantId} AND (
      email IN (SELECT ${waitlistEntries.email} FROM ${waitlistEntries} WHERE ${entries})
      OR id IN (
        SELECT ${reservations.guestId} FROM ${waitlistEntries}
        JOIN ${reservations} ON ${reservations.id} = ${waitlistEntries.reservationId}
        WHERE ${entries}
      )
    ) ORDER BY id FOR NO KEY UPDATE
  `);
}

/**
 * The entry, locked, with its guest and its offer locked before it: whoever
 * changes the reservation locks in the same order (lib/reservation-change.ts).
 */
async function lockEntry(tx: Tx, restaurantId: string, entryId: string): Promise<WaitlistEntry | null> {
  const where = and(eq(waitlistEntries.id, entryId), eq(waitlistEntries.restaurantId, restaurantId));
  await lockGuests(tx, restaurantId, where!);
  const [seen] = await tx.select().from(waitlistEntries).where(where).limit(1);
  if (seen?.reservationId) {
    await tx.select({ id: reservations.id }).from(reservations).where(eq(reservations.id, seen.reservationId)).for("update");
  }
  const [entry] = await tx.select().from(waitlistEntries).where(where).for("update");
  return entry ?? null;
}

/**
 * An offer nobody took leaves nothing behind: the reservation goes, its unit
 * of the plan comes back, and so does the guest record it made. Once the
 * guest has begun to pay for it, it is cancelled instead: the payment ends,
 * what arrives all the same goes back, and the mail that says so needs to
 * know what it was for.
 */
async function deleteOffer(tx: Tx, entry: WaitlistEntry, by: EventBy, now: Date): Promise<void> {
  if (!entry.reservationId) return;
  if (await paymentOfReservation(entry.reservationId, tx)) {
    // Nothing of it belongs to the entry any more, so the entry does not follow (follow.ts).
    await tx.update(waitlistEntries).set({ reservationId: null, status: "waiting" }).where(eq(waitlistEntries.id, entry.id));
    await changeReservationIn(tx, {
      restaurantId: entry.restaurantId,
      id: entry.reservationId,
      by,
      now,
      record: false,
      patch: (current) => (current.status === "pending" ? { status: "cancelled" } : null),
    });
    return;
  }
  await releaseReservationQuota(tx, entry.reservationId, { now });
  await deleteOffers(tx, and(eq(reservations.id, entry.reservationId), eq(reservations.status, "pending"))!);
}

/**
 * Deletes offers with the guest records they made. Both were written in one
 * transaction, so they have the same moment of creation; a guest who was
 * known before, or who booked something since, stays.
 */
async function deleteOffers(tx: Tx, which: SQL): Promise<void> {
  const made = await tx
    .select({ id: guests.id })
    .from(reservations)
    .innerJoin(guests, and(eq(guests.id, reservations.guestId), eq(guests.createdAt, reservations.createdAt)))
    .where(and(which, sql`${reservations.offeredUntil} IS NOT NULL`));
  await tx.delete(reservations).where(and(which, sql`${reservations.offeredUntil} IS NOT NULL`));
  if (made.length === 0) return;
  await tx.execute(sql`
    DELETE FROM guests g WHERE g.id IN ${made.map((g) => g.id)} AND g.account_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM reservations r WHERE r.guest_id = g.id)
      AND NOT EXISTS (SELECT 1 FROM resource_bookings b WHERE b.guest_id = g.id)
      AND NOT EXISTS (SELECT 1 FROM loyalty_cards c WHERE c.guest_id = g.id)
  `);
}

// ─── Offering ───────────────────────────────────────────────────────

export type OfferResult =
  | { ok: true; entry: WaitlistEntry; reservation: Reservation }
  /** `pick_tables`: there are seats, but no table for the party. Somebody decides. */
  | { ok: false; reason: "gone" | "full" | "too_late" | "pick_tables" | "invalid_table" | "table_taken" };

/**
 * `at`: another free start than the one that fits best. `tables`: the ones
 * staff picked, empty for an offer that knowingly holds none. Left out, the
 * offer goes out only with a table that fits.
 */
export async function offerTable(
  restaurant: Restaurant,
  entryId: string,
  by: EventBy,
  { at, tables, now = new Date() }: { at?: string; tables?: readonly string[]; now?: Date } = {},
): Promise<OfferResult> {
  const [seen] = await db
    .select()
    .from(waitlistEntries)
    .where(and(eq(waitlistEntries.id, entryId), eq(waitlistEntries.restaurantId, restaurant.id)))
    .limit(1);
  if (!seen) return { ok: false, reason: "gone" };
  const opening = await loadOpening(restaurant, seen.date);

  let usage: ConsumeResult | null = null;
  const result = await db.transaction(async (tx): Promise<OfferResult> => {
    if (!(await isRunning(tx, restaurant.id))) return { ok: false, reason: "gone" };
    for (const day of adjacentDates(seen.date)) await tx.execute(bookingLock(restaurant.id, day));
    const entry = await lockEntry(tx, restaurant.id, entryId);
    if (!entry || entry.status !== "waiting") return { ok: false, reason: "gone" };
    if (zonedDateTime(entry.date, hhmm(entry.timeTo)) <= now) return { ok: false, reason: "too_late" };

    const house = forStaff(restaurant);
    const days = await loadBookingDays(house, entry.date, entry.date, { conn: tx, now, opening });
    const free = freeTimesFor(restaurant, days, entry, now);
    const time = at === undefined ? suggestedTime(free, entry) : times(free).includes(at) ? at : null;
    const until = time && offerEnd(zonedDateTime(entry.date, time), restaurant.waitlistOfferMinutes, now);
    if (!time || !until) return { ok: false, reason: "full" };
    const durationMinutes = turnoverMinutesFor(restaurant, entry.partySize);
    let held = tables;
    if (held) {
      const problem = days.pickedProblem(held, { date: entry.date, time, durationMinutes });
      if (problem) return { ok: false, reason: problem };
    } else {
      const seated = days.seat({ date: entry.date, time, partySize: entry.partySize, durationMinutes });
      if (!seated.ok) return { ok: false, reason: "full" };
      if (seated.tables.length === 0) return { ok: false, reason: "pick_tables" };
      held = seated.tables;
    }

    // As the reserve route: a known address keeps its record and takes the
    // name and the number of whoever is coming.
    const { firstName, lastName, email, phone } = entry;
    const [person] = await tx
      .insert(guests)
      .values({ restaurantId: restaurant.id, firstName, lastName, email, phone })
      .onConflictDoUpdate({
        target: [guests.restaurantId, guests.email],
        set: { firstName, lastName, ...(phone ? { phone } : {}), updatedAt: now },
      })
      .returning({ id: guests.id });
    const [reservation] = await tx
      .insert(reservations)
      .values({
        restaurantId: restaurant.id,
        guestId: person.id,
        ...tableColumns(held),
        date: entry.date,
        time,
        partySize: entry.partySize,
        durationMinutes,
        status: "pending",
        offeredUntil: until,
        source: "online",
        lang: entry.lang,
        reviewNotice: entry.reviewNotice,
        phone: phone || null,
      })
      .returning();
    const [offered] = await tx
      .update(waitlistEntries)
      .set({ status: "offered", reservationId: reservation.id, fitsAt: null, updatedAt: now })
      .where(eq(waitlistEntries.id, entry.id))
      .returning();
    await recordEvent(
      by,
      {
        action: "waitlist.offered",
        restaurantId: restaurant.id,
        entity: entity(offered),
        summary: `Tisch von der Warteliste angeboten: ${shortDate(entry.date)} ${time} Uhr, ${entry.partySize} Pers.`,
        realtime: { date: entry.date },
      },
      tx,
    );
    await queueWaitlistMail(tx, "waitlist.offer", offered, { moment: reservation.id, offerId: reservation.id, now });
    // Last: it holds the counter of the plan until the end.
    usage = await consumeReservationQuota(tx, { restaurantId: restaurant.id, reservationId: reservation.id, now });
    return { ok: true, entry: offered, reservation };
  });
  if (result.ok) {
    const counted = usage as ConsumeResult | null;
    if (counted) sendQuotaMailsInBackground(counted.orgId, counted.period, counted.notifications);
    announce("waitlist.offered", result.entry, { reservation: result.reservation });
  }
  return result;
}

/** The offer ends and the entry waits again: it ran out, staff take it back, or it does not suit the guest (`by`). */
export async function endOffer(
  restaurantId: string,
  entryId: string,
  by: EventBy,
  options: { expiredBy?: Date; now?: Date } = {},
): Promise<boolean> {
  const now = options.now ?? new Date();
  return db.transaction(async (tx) => {
    const entry = await lockEntry(tx, restaurantId, entryId);
    if (!entry?.reservationId || entry.status !== "offered") return false;
    if (options.expiredBy) {
      const [offer] = await tx
        .select({ until: reservations.offeredUntil, waitingFor: reservations.waitingFor })
        .from(reservations)
        .where(eq(reservations.id, entry.reservationId));
      if (!offer?.until || offer.until > options.expiredBy || offer.waitingFor === "payment") return false;
    }
    await tx
      .update(waitlistEntries)
      .set({ status: "waiting", reservationId: null, fitsAt: null, lastOfferEndedAt: now, updatedAt: now })
      .where(eq(waitlistEntries.id, entry.id));
    await deleteOffer(tx, entry, by, now);
    await recordEvent(
      by,
      { action: "waitlist.offer_ended", restaurantId, entity: entity(entry), realtime: { date: entry.date } },
      tx,
    );
    if (!("guest" in by)) {
      await queueWaitlistMail(tx, "waitlist.offer_ended", entry, { moment: now, withdrawn: !options.expiredBy, now });
    }
    return true;
  });
}

/** `payment`: the table is theirs once that is done. */
export type AcceptResult = { ok: true; reservation: Reservation; payment?: PaymentLink } | { ok: false; reason: "gone" | "expired" };

/**
 * The guest takes the offered table, or staff do it for a guest on the phone
 * (`by`). It is held for them, so nothing can be in the way. Where no-show
 * protection asks for a card or a deposit, the guest is asked for it first,
 * within the time of the offer and at least a quarter of an hour. Staff
 * have the guest on the phone and decide themselves.
 */
export async function acceptOffer(
  restaurantId: string,
  entryId: string,
  { by, now = new Date() }: { by?: EventBy; now?: Date } = {},
): Promise<AcceptResult> {
  const [entry] = await db
    .select()
    .from(waitlistEntries)
    .where(and(eq(waitlistEntries.id, entryId), eq(waitlistEntries.restaurantId, restaurantId)))
    .limit(1);
  if (!entry) return { ok: false, reason: "gone" };
  if (entry.status === "waiting" || !entry.reservationId) return { ok: false, reason: "expired" };
  const reservationId = entry.reservationId;
  const guarantee = by ? null : await guaranteeOfOffer(entry, now);
  if (guarantee?.usable) return payForOffer(entry, reservationId, guarantee, now);

  const result = await db.transaction(async (tx) => {
    if (!(await isRunning(tx, restaurantId))) return "closed" as const;
    const change = await changeReservationIn(tx, {
      restaurantId,
      id: reservationId,
      by: by ?? { guest: null },
      now,
      record: false,
      answersOffer: true,
      patch: (current) =>
        current.status === "pending" && current.offeredUntil && current.offeredUntil > now ? { status: "confirmed" } : null,
      also: async (_tx, { after }) => {
        const [guest] = await tx.select().from(guests).where(eq(guests.id, after.guestId)).limit(1);
        // For the restaurant this is the moment the reservation comes in.
        await recordReservationCreated(by ?? { guest: guest ?? null }, { reservation: after, guest }, tx);
        // Asked for, but the restaurant's account takes nothing right now: the row says so.
        if (guarantee) await holdForPayment(tx, { reservation: after, guarantee, now });
        await queueReservationMail(tx, "reservation.confirmed", after, { moment: after.updatedAt, now });
      },
    });
    if (!change.ok) return null;
    const [guest] = await tx.select().from(guests).where(eq(guests.id, change.after.guestId)).limit(1);
    return { reservation: change.after, guest };
  });
  if (result === "closed") return { ok: false, reason: "gone" };
  if (!result) {
    // Pressed twice: the first one counts.
    const [now2] = await db.select().from(reservations).where(eq(reservations.id, reservationId)).limit(1);
    return now2?.status === "confirmed" ? { ok: true, reservation: now2 } : { ok: false, reason: "expired" };
  }
  const { reservation, guest } = result;
  announce("waitlist.booked", { ...entry, status: "booked" }, { reservation });
  dispatchWebhook({ restaurantId, event: "reservation.created", data: { reservation, guest } });
  return { ok: true, reservation };
}

async function guaranteeOfOffer(entry: WaitlistEntry, now: Date): Promise<Guarantee | null> {
  const [found] = await db
    .select({ restaurant: restaurants, offer: reservations })
    .from(reservations)
    .innerJoin(restaurants, eq(restaurants.id, reservations.restaurantId))
    .where(eq(reservations.id, entry.reservationId!));
  if (!found) return null;
  const { restaurant, offer } = found;
  const { date, time, partySize } = offer;
  return guaranteeOf(restaurant, { date, time, partySize, request: false, lang: guestLangOf(entry, restaurant.bookingLanguage) }, now);
}

/** The offer waits for the payment now, not for an answer. Pressed twice it is the same payment. */
async function payForOffer(entry: WaitlistEntry, reservationId: string, guarantee: Guarantee, now: Date): Promise<AcceptResult> {
  const link = await db.transaction(async (tx) => {
    if (!(await isRunning(tx, entry.restaurantId))) return "closed" as const;
    let made: PaymentLink | null = null;
    const change = await changeReservationIn(tx, {
      restaurantId: entry.restaurantId,
      id: reservationId,
      by: { guest: null },
      now,
      record: false,
      answersOffer: true,
      patch: (current) =>
        current.status === "pending" && current.waitingFor !== "payment" && current.offeredUntil && current.offeredUntil > now
          ? { waitingFor: "payment" }
          : null,
      also: async (inner, { after }) => {
        const quarter = new Date(now.getTime() + 15 * 60_000);
        const holdUntil = after.offeredUntil! > quarter ? after.offeredUntil! : quarter;
        made = await holdForPayment(inner, { reservation: after, guarantee, holdUntil, now });
      },
    });
    return change.ok ? (made as PaymentLink | null) : null;
  });
  if (link === "closed") return { ok: false, reason: "gone" };
  const [reservation] = await db.select().from(reservations).where(eq(reservations.id, reservationId));
  if (!reservation) return { ok: false, reason: "expired" };
  if (link) return { ok: true, reservation, payment: link };
  if (reservation.status === "confirmed") return { ok: true, reservation };
  const running = reservation.waitingFor === "payment" ? await paymentOfReservation(reservationId) : null;
  return running?.status === "open" ? { ok: true, reservation, payment: bookingLink(running) } : { ok: false, reason: "expired" };
}

// ─── The cron ───────────────────────────────────────────────────────

/** Lists looked at next to each other. Each needs several connections of the pool, which has ten for everybody. */
const LISTS_AT_ONCE = 3;

export type WaitlistReport = { offersEnded: number; told: number } & Broken;

/** Every minute: end offers that ran out, look who a free table fits, close lists nobody waits on for good. Never throws. */
export async function checkWaitlists(now: Date = new Date()): Promise<WaitlistReport> {
  const report: WaitlistReport = { offersEnded: 0, told: 0 };
  try {
    const over = await db
      .select({ id: waitlistEntries.id, restaurantId: waitlistEntries.restaurantId })
      .from(waitlistEntries)
      .innerJoin(reservations, eq(reservations.id, waitlistEntries.reservationId))
      .where(
        and(
          eq(waitlistEntries.status, "offered"),
          eq(reservations.status, "pending"),
          lte(reservations.offeredUntil, now),
          // Taken, and the guest is paying: that payment has an end of its own (lib/payments/work.ts).
          ne(reservations.waitingFor, "payment"),
        ),
      );
    for (const entry of over) {
      try {
        if (await endOffer(entry.restaurantId, entry.id, { system: "cron" }, { expiredBy: now, now })) report.offersEnded++;
      } catch (err) {
        report.broken = true;
        console.error("[waitlist] could not end an offer", { entryId: entry.id, err });
      }
    }

    const waiting = await db
      .select({ entry: waitlistEntries, restaurant: restaurants })
      .from(waitlistEntries)
      .innerJoin(restaurants, eq(restaurants.id, waitlistEntries.restaurantId))
      .where(
        and(
          eq(waitlistEntries.status, "waiting"),
          sql`${waitlistEntries.date} >= ${dateStrInTz(now)}`,
          notInArray(restaurants.status, ["suspended", "setup"]),
        ),
      )
      .orderBy(waitlistEntries.restaurantId, waitlistEntries.date, waitlistEntries.createdAt);
    const lists = new Map<string, typeof waiting>();
    for (const row of waiting) {
      const key = `${row.restaurant.id} ${row.entry.date}`;
      lists.set(key, [...(lists.get(key) ?? []), row]);
    }
    const look = async (list: typeof waiting) => {
      try {
        if (await lookForTables(list[0].restaurant, list.map((r) => r.entry), now)) report.told++;
      } catch (err) {
        report.broken = true;
        console.error("[waitlist] could not look for free tables", { restaurantId: list[0].restaurant.id, err });
      }
    };
    const all = [...lists.values()];
    for (let i = 0; i < all.length; i += LISTS_AT_ONCE) await Promise.all(all.slice(i, i + LISTS_AT_ONCE).map(look));
  } catch (err) {
    report.broken = true;
    console.error("[waitlist] check failed:", err);
  }
  return report;
}

type Fit = { entry: WaitlistEntry; time: string; table: boolean };

/** One day of one restaurant. True when the restaurant was told of a new fit. */
async function lookForTables(restaurant: Restaurant, entries: WaitlistEntry[], now: Date): Promise<boolean> {
  const { date } = entries[0];
  const days = await loadBookingDays(forStaff(restaurant), date, date, { now });
  // Switched off, archived, or the day is closed: nobody waits for that any more.
  if (!restaurant.waitlistEnabled || restaurant.status === "archived" || days.hours(date).shifts.length === 0) {
    for (const entry of entries) await removeEntry(restaurant.id, entry.id, { system: "cron" }, now);
    return false;
  }
  const fits = entries.map((entry) => {
    const free = freeTimesFor(restaurant, days, entry, now);
    const time = suggestedTime(free, entry);
    return { entry, time, table: free.some((f) => f.time === time && f.table) };
  });
  const lost = fits.filter((f) => !f.time && f.entry.fitsAt).map((f) => f.entry.id);
  if (lost.length > 0) {
    await db.update(waitlistEntries).set({ fitsAt: null }).where(inArray(waitlistEntries.id, lost));
  }
  const found = fits.filter((f): f is Fit => !!f.time && !f.entry.fitsAt);
  if (found.length === 0) return false;

  return db.transaction(async (tx) => {
    const told: Fit[] = [];
    for (const { entry, time, table } of found) {
      // Only the run that sets it tells: two processes may look at once.
      const [mine] = await tx
        .update(waitlistEntries)
        .set({ fitsAt: time })
        .where(and(eq(waitlistEntries.id, entry.id), eq(waitlistEntries.status, "waiting"), isNull(waitlistEntries.fitsAt)))
        .returning();
      if (mine) told.push({ entry: mine, time, table });
    }
    if (told.length === 0) return false;
    told.sort((a, b) => Number(b.table) - Number(a.table));
    const [first] = told;
    const more = told.length - 1;
    await recordEvent(
      { system: "cron" },
      {
        action: "waitlist.fits",
        restaurantId: restaurant.id,
        entity: entity(first.entry),
        summary: `${first.table ? "Tisch" : "Plätze"} frei für die Warteliste: ${entryLabel(first.entry)}${more > 0 ? ` und ${more} weitere` : ""}`,
        realtime: { date },
        mail: {
          kind: "waitlist.fits",
          entityId: first.entry.id,
          dedupe: now.toISOString().slice(0, 16),
          payload: {
            date,
            entryIds: told.map((t) => t.entry.id),
            seatsOnly: told.filter((t) => !t.table).map((t) => t.entry.id),
          },
        },
      },
      tx,
    );
    return true;
  });
}

/**
 * Nightly: entries whose day is over, and offers staff cancelled like a
 * reservation. What became a reservation stays as one.
 */
export async function pruneWaitlist(now: Date = new Date()): Promise<number> {
  const today = dateStrInTz(now);
  const rows = await db.delete(waitlistEntries).where(lt(waitlistEntries.date, today)).returning({ id: waitlistEntries.id });
  await db.transaction((tx) =>
    deleteOffers(
      tx,
      or(eq(reservations.status, "cancelled"), and(eq(reservations.status, "pending"), lt(reservations.date, today)))!,
    ),
  );
  return rows.length;
}

/** `fitsAt`: the start to offer. `freeTimes`: all that staff can choose from. `seatsOnly`: those without a table that fits. */
const suggested = (free: FreeTime[], entry: WaitlistEntry) => ({
  fitsAt: suggestedTime(free, entry),
  freeTimes: times(free),
  seatsOnly: times(free.filter((f) => !f.table)),
});

/** The list of a day for the restaurant, with the starts there is room at right now. */
export async function waitlistOfDay(restaurant: Restaurant, date: string, now: Date = new Date()) {
  const rows = await db
    .select({ entry: waitlistEntries, offer: reservations })
    .from(waitlistEntries)
    .leftJoin(reservations, eq(reservations.id, waitlistEntries.reservationId))
    .where(and(eq(waitlistEntries.restaurantId, restaurant.id), eq(waitlistEntries.date, date), ne(waitlistEntries.status, "booked")))
    .orderBy(asc(waitlistEntries.createdAt));
  if (rows.length === 0) return [];
  const days = await loadBookingDays(forStaff(restaurant), date, date, { now });
  return rows.map(({ entry, offer }) => ({
    id: entry.id,
    date: entry.date,
    timeFrom: hhmm(entry.timeFrom),
    timeTo: hhmm(entry.timeTo),
    partySize: entry.partySize,
    firstName: entry.firstName,
    lastName: entry.lastName,
    email: entry.email,
    phone: entry.phone,
    status: entry.status as "waiting" | "offered",
    createdAt: entry.createdAt,
    /** The guest did not answer the last offer. */
    missedOffer: entry.lastOfferEndedAt !== null,
    ...suggested(entry.status === "waiting" ? freeTimesFor(restaurant, days, entry, now) : [], entry),
    /** `reservationId`: the pending reservation that holds it, for its details and `accept-offer`. */
    offer: offer?.offeredUntil ? { reservationId: offer.id, time: hhmm(offer.time), until: offer.offeredUntil } : null,
  }));
}

export type WaitlistRow = Awaited<ReturnType<typeof waitlistOfDay>>[number];
