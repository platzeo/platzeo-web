/** What making and changing the dates of a series have in common (lib/series). */
import { and, eq } from "drizzle-orm";
import { BookingConflictError, adjacentDates, bookingLock, hoursOfDay, shiftWindow, timeToMinutes } from "@/lib/availability";
import { staffMayCreate } from "@/lib/billing/gate";
import { loadBillingStateForRestaurant } from "@/lib/billing/state";
import { loadOpening } from "@/lib/closures";
import { db } from "@/lib/db";
import { reservationSeries, restaurants, tables } from "@/lib/db/schema";
import { addDaysStr } from "@/lib/dates";
import type { EventBy, Tx } from "@/lib/events";
import { isDeadlock, type Reservation } from "@/lib/reservation-change";
import { createReservationIn, stayFor, type NewReservation, type ReservationCreated, type TableWish } from "@/lib/reservation-create";

export type Series = typeof reservationSeries.$inferSelect;

/** What became of the dates, for whoever asked. */
export type SeriesOutcome = {
  /** Reservations that were made or changed. */
  count: number;
  /** Left out or cancelled: the restaurant is not open then. */
  closed: string[];
  /** Entered without a table: none was free. */
  withoutTable: string[];
  /** Another table than the one asked for. */
  otherTable: { date: string; table: string }[];
  /** Changed or cancelled on their own before: they stay as they are. */
  kept: string[];
};

export const nothing = (): SeriesOutcome => ({ count: 0, closed: [], withoutTable: [], otherTable: [], kept: [] });

/** The same entry was sent twice. */
export class DuplicateSeriesError extends Error {}

export type IsOpen = (date: string, time: string) => boolean;

/**
 * Whether the restaurant is open when a party would sit down, by the hours
 * the booking page uses: the week, single days, holidays. For dates from
 * `from` to `to`.
 */
export async function openingTimes(restaurantId: string, from: string, to: string): Promise<IsOpen> {
  const [place] = await db
    .select({
      id: restaurants.id,
      federalState: restaurants.federalState,
      address: restaurants.address,
      city: restaurants.city,
      country: restaurants.country,
    })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId));
  // From the evening before: its hours may run past midnight.
  const opening = await loadOpening(place, addDaysStr(from, -1), to);
  const windows = (date: string) => hoursOfDay(opening, date).shifts.map(shiftWindow);
  return (date, time) => {
    const at = timeToMinutes(time);
    return (
      windows(date).some((w) => at >= w.start && at < w.end) ||
      windows(addDaysStr(date, -1)).some((w) => at + 24 * 60 < w.end)
    );
  };
}

/**
 * May staff enter reservations here at this moment? Holds the row of the
 * restaurant, so nobody archives or locks it before the dates are written.
 * Taken before every other lock, as archiving does.
 */
export async function mayEnter(tx: Tx, restaurantId: string, now: Date): Promise<boolean> {
  const [row] = await tx.select({ status: restaurants.status }).from(restaurants).where(eq(restaurants.id, restaurantId)).for("share");
  if (!row || row.status === "archived" || row.status === "suspended") return false;
  const billing = await loadBillingStateForRestaurant(restaurantId, now, tx);
  return !billing || staffMayCreate(billing, now);
}

export async function lockDays(tx: Tx, restaurantId: string, dates: string[]): Promise<void> {
  const days = [...new Set(dates.flatMap((date) => adjacentDates(date)))].sort();
  for (const day of days) await tx.execute(bookingLock(restaurantId, day));
}

export const lockSeries = async (tx: Tx, restaurantId: string, id: string): Promise<Series | undefined> =>
  (
    await tx
      .select()
      .from(reservationSeries)
      .where(and(eq(reservationSeries.id, id), eq(reservationSeries.restaurantId, restaurantId)))
      .for("update")
  )[0];

export async function tableNames(tx: Tx, restaurantId: string): Promise<Map<string, string>> {
  const rows = await tx.select({ id: tables.id, name: tables.name }).from(tables).where(eq(tables.restaurantId, restaurantId));
  return new Map(rows.map((t) => [t.id, t.name]));
}

/** Says when a date did not get the table that was wanted. */
export function noteTable(outcome: SeriesOutcome, r: Reservation, wanted: TableWish, names: Map<string, string>) {
  if (!r.tableId) outcome.withoutTable.push(r.date);
  else if (wanted.tableId && r.tableId !== wanted.tableId) {
    outcome.otherTable.push({ date: r.date, table: names.get(r.tableId) ?? "" });
  }
}

/** Tries what is wanted, then any free table, then none. Only a taken table leads on. */
export async function withFallback<T>(wish: TableWish, attempt: (wish: TableWish | null) => Promise<T>): Promise<T> {
  const wishes = [...(wish.tableId ? [wish] : []), { tableId: null, combinedTableIds: [] }, null];
  for (const next of wishes) {
    try {
      return await attempt(next);
    } catch (err) {
      if (!(err instanceof BookingConflictError) || err.status !== 409 || next === null) throw err;
    }
  }
  throw new Error("unreachable");
}

/**
 * Makes the reservations of a series on `dates`, all of them open, under the
 * locks of those days. `first`: the one of them the restaurant hears about.
 */
export async function makeDates(
  tx: Tx,
  by: EventBy,
  series: Series,
  dates: string[],
  first?: string,
): Promise<{ created: ReservationCreated[]; outcome: SeriesOutcome }> {
  const outcome = nothing();
  const created: ReservationCreated[] = [];
  if (dates.length === 0) return { created, outcome };
  const names = await tableNames(tx, series.restaurantId);
  const stay = await stayFor(tx, series.restaurantId, series.partySize);
  // A table that is gone since is no wish any more.
  const combined = series.combinedTableIds.every((id) => names.has(id)) ? series.combinedTableIds : [];
  const wanted: TableWish = { tableId: series.tableId, combinedTableIds: combined };
  for (const date of dates) {
    const entry: Omit<NewReservation, "table"> = {
      restaurantId: series.restaurantId,
      date,
      time: series.time.slice(0, 5),
      partySize: series.partySize,
      durationMinutes: series.durationMinutes,
      guest: { kind: "known", id: series.guestId },
      phone: series.phone,
      status: "confirmed",
      source: "phone",
      occasion: series.occasion,
      notes: series.notes,
      notifyGuest: false,
      series: { id: series.id, first: date === first, stay },
    };
    const made = await withFallback(wanted, (table) => createReservationIn(tx, by, { ...entry, table }));
    if (made.duplicate) {
      if (date === first) throw new DuplicateSeriesError();
      continue;
    }
    created.push(made);
    outcome.count++;
    noteTable(outcome, made.reservation, wanted, names);
  }
  return { created, outcome };
}

/** Runs it again when two people met in a way the locks could not order. */
export async function transaction<T>(run: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.transaction(run);
    } catch (err) {
      if (attempt >= 3 || !isDeadlock(err)) throw err;
    }
  }
}
