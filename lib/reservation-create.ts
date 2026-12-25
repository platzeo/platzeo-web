/**
 * How the restaurant enters a reservation: the form of the admin, the staff
 * app, the walk-in dialog and the dates of a series (lib/series) all come
 * through `createReservationIn`. Online bookings have their own route, with
 * the limits that apply to guests.
 *
 * In the caller's transaction it takes the locks of the day, finds a table or
 * checks the one asked for, finds or creates the guest, writes the
 * reservation and what follows from it: the tables of a seated party, the
 * entry in the activity log and the mail to the guest.
 */
import { and, eq, getTableColumns, gt, inArray, isNull, sql } from "drizzle-orm";
import {
  BookingConflictError,
  adjacentDates,
  bookingLock,
  datesInReach,
  relativeToDate,
  timeToMinutes,
  type MinuteInterval,
} from "@/lib/availability";
import { guests, reservations, restaurants, tables as tablesSchema } from "@/lib/db/schema";
import { recordReservationCreated, type EventBy, type Tx } from "@/lib/events";
import { queueReservationMail, queueReservationText } from "@/lib/events/mail/guest-queue";
import {
  WALKIN_GUEST_EMAIL,
  WALKIN_GUEST_FIRST_NAME,
  WALKIN_GUEST_LAST_NAME,
  isPlaceholderEmail,
  isSharedGuestEmail,
  isWalkInEmail,
  phoneOnlyGuestEmail,
} from "@/lib/guest-placeholder";
import { floorLock, type Reservation } from "@/lib/reservation-change";
import { createdMoments } from "@/lib/reservation-moments";
import { blockingParty, notFreeToSit, seatedParties, seatedPartyMessage, type SeatedParty } from "@/lib/seated-party";
import { HOLDING_STATUSES, rightNow, tableBlock, tableBlockMessage } from "@/lib/table-state";
import { syncTablesForReservation } from "@/lib/table-sync";

type Guest = typeof guests.$inferSelect;

/** Two identical entries within this time are one entry sent twice. */
const DUPLICATE_WINDOW_MS = 15_000;

/** "2026-10-08" → "08.10.2026" */
function formatDateDE(date: string): string {
  const [y, m, d] = date.split("-");
  return `${d}.${m}.${y}`;
}

// ── Who the guest is ──────────────────────────────────────────────

export type GuestEntry =
  /** A guest somebody picked from the search. */
  | { kind: "known"; id: string }
  | { kind: "walkin" }
  /** Known by the address, or by name and number (lib/guest-placeholder.ts). */
  | { kind: "email" | "phone"; email: string; firstName: string; lastName: string; phone: string; update: boolean };

/**
 * The guest from what staff typed. They may enter a caller with a name and a
 * phone number only. A walk-in without an address or a phone number is
 * anonymous and shares one row; a walk-in staff typed a contact for keeps who
 * it is, like a caller (S3CA-1). null: neither address nor number.
 */
export function guestEntry(given: {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  walkIn: boolean;
  update?: boolean;
}): GuestEntry | null {
  const { firstName, lastName, phone } = given;
  const email = given.email.toLowerCase();
  const person = { firstName, lastName, phone, update: given.update ?? false };
  if (given.walkIn && (!email || isWalkInEmail(email)) && !phone) return { kind: "walkin" };
  if (email && !isPlaceholderEmail(email)) return { kind: "email", email, ...person };
  const key = phoneOnlyGuestEmail(phone, firstName, lastName);
  return key ? { kind: "phone", email: key, ...person } : null;
}

/** The picked guest is gone (deleted or merged since the search). */
export class GuestGoneError extends Error {}

export async function findOrCreateGuest(tx: Tx, restaurantId: string, entry: GuestEntry): Promise<{ guest: Guest; inserted: boolean }> {
  if (entry.kind === "known") {
    const [guest] = await tx
      .select()
      .from(guests)
      .where(and(eq(guests.id, entry.id), eq(guests.restaurantId, restaurantId)))
      .limit(1)
      .for("no key update");
    if (!guest || isSharedGuestEmail(guest.email)) throw new GuestGoneError();
    return { guest, inserted: false };
  }

  // Find or create atomically. A guest who is already known keeps the stored
  // name: what staff typed must not rename somebody with a history and a
  // loyalty card. `update` says the caller wants the profile changed to what
  // was entered.
  const isWalkIn = entry.kind === "walkin";
  const [row] = await tx
    .insert(guests)
    .values({
      restaurantId,
      firstName: isWalkIn ? WALKIN_GUEST_FIRST_NAME : entry.firstName,
      lastName: isWalkIn ? WALKIN_GUEST_LAST_NAME : entry.lastName,
      email: isWalkIn ? WALKIN_GUEST_EMAIL : entry.email,
      phone: isWalkIn ? "" : entry.phone,
    })
    .onConflictDoUpdate({
      target: [guests.restaurantId, guests.email],
      set: { updatedAt: new Date() },
    })
    .returning({ ...getTableColumns(guests), inserted: sql<boolean>`(xmax = 0)` });
  const { inserted, ...guest } = row;
  if (inserted || isWalkIn) return { guest, inserted };

  const profile: Partial<typeof guests.$inferInsert> = {};
  if (entry.update) {
    if (entry.firstName !== guest.firstName) profile.firstName = entry.firstName;
    if (entry.lastName !== guest.lastName) profile.lastName = entry.lastName;
    if (entry.phone && entry.phone !== guest.phone) profile.phone = entry.phone;
  } else if (entry.phone && !guest.phone) {
    // A number for a guest who had none is an addition, not a change.
    profile.phone = entry.phone;
  }
  if (Object.keys(profile).length === 0) return { guest, inserted };
  const [changed] = await tx
    .update(guests)
    .set({ ...profile, updatedAt: new Date() })
    .where(and(eq(guests.id, guest.id), eq(guests.restaurantId, restaurantId)))
    .returning();
  return { guest: changed ?? guest, inserted };
}

// ── Which table ───────────────────────────────────────────────────

export type TableWish = {
  /** The table asked for; null: the smallest free one that fits. */
  tableId: string | null;
  /** With `tableId`: every table of the combination. */
  combinedTableIds: string[];
  /** Only for a table chosen by itself: tables with these tags first. */
  requiredTagIds?: string[];
  /** Only for a table chosen by itself: in this area. */
  areaId?: string | null;
};

type Slot = { date: string; time: string; partySize: number; durationMinutes: number; bufferMinutes: number };

/** Every table of the wish, the one named as the table included. */
const wantedTables = (wish: TableWish) => [
  ...new Set([...(wish.tableId ? [wish.tableId] : []), ...wish.combinedTableIds]),
];

/**
 * The table for a slot, under the locks of the day. Throws a
 * BookingConflictError when the one asked for, or every fitting one, is
 * taken. null: no single table is made for a party of this size (the group
 * of 14, the wedding of 60). The reservation is then entered without one and
 * staff assign tables afterwards; refusing it would leave staff no way to
 * enter the group at all.
 */
export async function takeTable(
  tx: Tx,
  restaurantId: string,
  slot: Slot,
  wish: TableWish,
  options: { seated?: boolean; defaultTurnover: number; exclude?: string },
): Promise<string | null> {
  const { date, time, partySize, bufferMinutes } = slot;
  const joined = wantedTables(wish);
  const start = timeToMinutes(time);
  const interval: MinuteInterval = { start, end: start + slot.durationMinutes + bufferMinutes };

  const allTables = await tx.select().from(tablesSchema).where(eq(tablesSchema.restaurantId, restaurantId));
  const tableById = new Map(allTables.map((t) => [t.id, t]));
  if (joined.some((id) => !tableById.has(id))) throw new BookingConflictError("Invalid table", 400);

  // Reservations that still hold a table on this date (lib/table-state.ts: a
  // completed, cancelled or no-show reservation holds nothing), compared in
  // integer minutes (unwrapped) so a booking that runs past midnight is
  // handled the same way as in the public booking flow. The days around are
  // read too: a party of the evening before may still be seated, and a late
  // slot runs into the morning.
  const dayReservations = relativeToDate(
    (
      await tx
        .select({
          id: reservations.id,
          date: reservations.date,
          tableId: reservations.tableId,
          combinedTableIds: reservations.combinedTableIds,
          time: reservations.time,
          durationMinutes: reservations.durationMinutes,
        })
        .from(reservations)
        .where(
          and(
            eq(reservations.restaurantId, restaurantId),
            inArray(reservations.date, datesInReach(date)),
            inArray(reservations.status, [...HOLDING_STATUSES]),
          ),
        )
    ).filter((r) => r.id !== options.exclude),
    date,
  );

  const now = rightNow();
  const blockOf = (table: (typeof allTables)[number]) =>
    tableBlock({
      table,
      date,
      slot: interval,
      dayReservations,
      bufferMinutes,
      turnoverMinutes: options.defaultTurnover,
      now,
    });

  // Who sits down now needs a table that is free now, whatever the time of
  // the reservation.
  let parties: SeatedParty[] | null = options.seated ? await seatedParties(tx, restaurantId) : null;
  const notFreeNow = (ids: string[]) => (options.seated && parties ? notFreeToSit(ids, parties, tableById) : null);

  if (wish.tableId) {
    // Explicit table selected: every one that will be stored is free.
    const message = notFreeNow(joined);
    if (message) throw new BookingConflictError(message);
    for (const id of joined) {
      const table = tableById.get(id)!;
      const block = blockOf(table);
      if (!block) continue;
      // Name the party that sits there, as seating a reservation does
      // (S2CK-05); a walk-in at an occupied table is the common case.
      parties ??= await seatedParties(tx, restaurantId);
      const party = blockingParty(block, parties, table.id);
      throw new BookingConflictError(party ? seatedPartyMessage(party, table.name) : tableBlockMessage(block, table.name));
    }
    return wish.tableId;
  }

  const requiredTagIds = wish.requiredTagIds ?? [];
  const missesTag = (t: (typeof allTables)[number]) => (requiredTagIds.every((id) => (t.tags ?? []).includes(id)) ? 0 : 1);
  // Tables with the tags asked for first, then the smallest that fits.
  const fitting = allTables
    .filter((t) => t.status !== "maintenance" && t.maxCapacity >= partySize && t.minCapacity <= partySize)
    .filter((t) => !wish.areaId || t.areaId === wish.areaId)
    .sort((a, b) => missesTag(a) - missesTag(b) || a.maxCapacity - b.maxCapacity);
  const free = fitting.find((t) => !blockOf(t) && !notFreeNow([t.id]));
  if (free) return free.id;
  if (fitting.length === 0) return null;
  throw new BookingConflictError(
    `Alle passenden Tische${wish.areaId ? " in diesem Bereich" : ""} sind am ${formatDateDE(date)} um ${time.slice(0, 5)} Uhr bereits belegt`,
  );
}

// ── The reservation ───────────────────────────────────────────────

export type NewReservation = {
  restaurantId: string;
  date: string;
  /** HH:MM */
  time: string;
  partySize: number;
  /** Left out: the restaurant's stay for this party size. */
  durationMinutes?: number;
  bufferMinutes?: number;
  guest: GuestEntry;
  /** The number entered for this booking, never the one in the guest's profile: texts go there. */
  phone: string | null;
  /** null: enter it without a table. */
  table: TableWish | null;
  status: Reservation["status"];
  source: Reservation["source"];
  occasion: string | null;
  notes: string | null;
  /** false: no mail to the guest. */
  notifyGuest: boolean;
  /**
   * A date of a series. The caller holds the locks of its days and has read
   * the stay; the devices and the open screens hear of the first one only.
   */
  series?: { id: string; first: boolean; stay: Stay };
};

export type ReservationCreated = {
  reservation: Reservation;
  guest: Guest;
  isNewGuest: boolean;
  /** The same entry was sent twice; `reservation` is the one that stands. */
  duplicate: boolean;
  /** A table is occupied with it: the floor plan follows. */
  tablesChanged: boolean;
};

export type Stay = { durationMinutes: number; bufferMinutes: number; defaultTurnover: number };

/** How long a party of this size stays, and the gap after it. */
export async function stayFor(
  tx: Pick<Tx, "select">,
  restaurantId: string,
  partySize: number,
): Promise<Stay> {
  const [row] = await tx
    .select({
      defaultTurnoverMinutes: restaurants.defaultTurnoverMinutes,
      bufferMinutes: restaurants.bufferMinutes,
      turnoverByPartySize: restaurants.turnoverByPartySize,
    })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);
  const defaultTurnover = row?.defaultTurnoverMinutes || 90;
  return {
    durationMinutes: row?.turnoverByPartySize?.[String(partySize)] || defaultTurnover,
    bufferMinutes: row?.bufferMinutes ?? 15,
    defaultTurnover,
  };
}

export async function createReservationIn(tx: Tx, by: EventBy, input: NewReservation): Promise<ReservationCreated> {
  const { restaurantId, date, time, partySize, status, source } = input;
  // Serialise with every other booking for this restaurant + date so the
  // conflict check and the insert are atomic. The check also reads the day
  // before and the day after (a late party sits past midnight), so those are
  // locked too, in the same order as the online route.
  if (!input.series) for (const day of adjacentDates(date)) await tx.execute(bookingLock(restaurantId, day));
  // A walk-in sits down now: nobody else at that table meanwhile.
  if (status === "seated") await tx.execute(floorLock(restaurantId));

  const stay = input.series?.stay ?? (await stayFor(tx, restaurantId, partySize));
  const durationMinutes = input.durationMinutes || stay.durationMinutes;
  const tableId =
    input.table &&
    (await takeTable(
      tx,
      restaurantId,
      { date, time, partySize, durationMinutes, bufferMinutes: input.bufferMinutes ?? stay.bufferMinutes },
      input.table,
      { seated: status === "seated", defaultTurnover: stay.defaultTurnover },
    ));
  const joined = input.table?.tableId ? wantedTables(input.table) : [];

  const { guest, inserted } = await findOrCreateGuest(tx, restaurantId, input.guest);

  // A second click on the button, or a request sent twice: the same guest,
  // slot and party size within a few seconds is the same entry.
  if (input.guest.kind !== "walkin") {
    const [twin] = await tx
      .select()
      .from(reservations)
      .where(
        and(
          eq(reservations.restaurantId, restaurantId),
          eq(reservations.guestId, guest.id),
          eq(reservations.date, date),
          eq(reservations.time, time),
          eq(reservations.partySize, partySize),
          inArray(reservations.status, [...HOLDING_STATUSES]),
          // A table offered from the waitlist is no entry of staff.
          isNull(reservations.offeredUntil),
          gt(reservations.createdAt, new Date(Date.now() - DUPLICATE_WINDOW_MS)),
        ),
      )
      .limit(1);
    if (twin) return { reservation: twin, guest, isNewGuest: false, duplicate: true, tablesChanged: false };
  }

  const [reservation] = await tx
    .insert(reservations)
    .values({
      restaurantId,
      guestId: guest.id,
      tableId,
      combinedTableIds: joined.length > 1 ? joined : [],
      date,
      time,
      partySize,
      durationMinutes,
      status,
      // A walk-in entered seated sits down now (lib/reservation-moments.ts).
      ...createdMoments(status),
      occasion: input.occasion,
      notes: input.notes,
      source,
      phone: input.phone,
      seriesId: input.series?.id ?? null,
      autoNoShowOff: status === "seated",
    })
    .returning();

  // Counted like one that is set later, so taking it back adds up.
  if (status === "no_show") {
    await tx
      .update(guests)
      .set({ noShowCount: sql`${guests.noShowCount} + 1` })
      .where(eq(guests.id, guest.id));
  }

  // A party entered as seated (a walk-in) occupies its tables.
  const tablesChanged = await syncTablesForReservation(tx, restaurantId, null, reservation);

  await recordReservationCreated(by, { reservation, guest, silent: input.series?.first === false }, tx);

  // The guest hears about a reservation staff entered for them, the same way
  // as about one they made online. Not for walk-ins, and not when the caller
  // opts out. Without an address there is only the text.
  if (input.notifyGuest && source !== "walkin" && (status === "confirmed" || status === "pending")) {
    const kind = status === "confirmed" ? "reservation.confirmed" : "reservation.received";
    const queue = isPlaceholderEmail(guest.email) ? queueReservationText : queueReservationMail;
    await queue(tx, kind, reservation);
  }

  return { reservation, guest, isNewGuest: inserted, duplicate: false, tablesChanged };
}
