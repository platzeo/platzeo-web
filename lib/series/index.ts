/**
 * A reservation that repeats: the regulars' table.
 *
 * The dates are ordinary reservations that share a `seriesId`; each can be
 * moved or cancelled like any other. The series row says how the next ones
 * are made. Half a year is made at once, the nightly job goes on from there
 * (`continueSeries`).
 *
 * Every date tries the table of the series first, then another free one that
 * fits, and is entered without a table when there is none. Nothing is left
 * out silently: the outcome names the days that are closed and those with
 * another table or none.
 *
 * Locks, in the order of lib/reservation-change.ts: the row of the series,
 * every day it touches in the order of the calendar, the guest, the
 * reservations.
 */
import { and, asc, eq, gte, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import { BookingConflictError, adjacentDates, bookingLock } from "@/lib/availability";
import { loadOpening } from "@/lib/closures";
import { db } from "@/lib/db";
import { reservationSeries, reservations, restaurants, tables } from "@/lib/db/schema";
import { addDaysStr, dateStrInTz, daysBetweenStr, todayStr } from "@/lib/dates";
import type { EventBy, Tx } from "@/lib/events";
import { queueMailForChange, queueReservationMail, type GuestNotified, type SeriesNote } from "@/lib/events/mail/guest-queue";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";
import { hoursOfDay } from "@/lib/opening-hours";
import {
  changeReservationIn,
  isDeadlock,
  type Reservation,
  type ReservationChange,
  type ReservationPatch,
} from "@/lib/reservation-change";
import {
  createReservationIn,
  findOrCreateGuest,
  stayFor,
  takeTable,
  type NewReservation,
  type ReservationCreated,
  type TableWish,
} from "@/lib/reservation-create";
import { statusMoments } from "@/lib/reservation-moments";
import { seriesDates, seriesHorizon, type SeriesInterval } from "./dates";

export type Series = typeof reservationSeries.$inferSelect;

/** What became of the dates, for whoever asked. */
export type SeriesOutcome = {
  /** Reservations that were made or changed. */
  count: number;
  /** Left out: the restaurant is closed. */
  closed: string[];
  /** Entered without a table: none was free. */
  withoutTable: string[];
  /** Another table than the one asked for. */
  otherTable: { date: string; table: string }[];
};

const nothing = (): SeriesOutcome => ({ count: 0, closed: [], withoutTable: [], otherTable: [] });

/** The same entry was sent twice. */
export class DuplicateSeriesError extends Error {
  constructor() {
    super("duplicate series");
  }
}

/** Reaches past every date a series can have made. */
const WIDE_DAYS = 800;

/** The days on which a special day closes the restaurant. A weekly rest day is not one: staff chose the weekday. */
async function closedDays(restaurantId: string, from: string, to: string): Promise<(date: string) => boolean> {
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
  const opening = await loadOpening(place, from, to);
  return (date) => hoursOfDay(opening, date).exception?.kind === "closed";
}

async function lockDays(tx: Tx, restaurantId: string, dates: string[]): Promise<void> {
  const days = [...new Set(dates.flatMap((date) => adjacentDates(date)))].sort();
  for (const day of days) await tx.execute(bookingLock(restaurantId, day));
}

const wishOf = (r: { tableId: string | null; combinedTableIds: string[] | null }): TableWish => ({
  tableId: r.tableId,
  combinedTableIds: r.combinedTableIds ?? [],
});
const sameTable = (a: { tableId: string | null }, b: { tableId: string | null }) => a.tableId === b.tableId;

/** Tries what is wanted, then any free table, then none. Only a taken table leads on. */
async function withFallback<T>(wish: TableWish, attempt: (wish: TableWish | null) => Promise<T>): Promise<T> {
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

type DateOptions = {
  isClosed: (date: string) => boolean;
  /** The first date of a new series; staff chose it, so it is made even on a closed day. */
  chosen?: string;
};

/** Makes the reservations of a series on `dates`, under the locks of those days. */
async function makeDates(
  tx: Tx,
  by: EventBy,
  series: Series,
  dates: string[],
  { isClosed, chosen }: DateOptions,
): Promise<{ created: ReservationCreated[]; outcome: SeriesOutcome }> {
  const outcome = nothing();
  const created: ReservationCreated[] = [];
  const ownTables = await tableNames(tx, series.restaurantId);
  const stay = await stayFor(tx, series.restaurantId, series.partySize);
  // A table that is gone since is no wish any more.
  const combined = series.combinedTableIds.every((id) => ownTables.has(id)) ? series.combinedTableIds : [];
  const wanted: TableWish = { tableId: series.tableId, combinedTableIds: combined };
  for (const date of dates) {
    if (date !== chosen && isClosed(date)) {
      outcome.closed.push(date);
      continue;
    }
    const entry: Omit<NewReservation, "table"> = {
      restaurantId: series.restaurantId,
      date,
      time: series.time.slice(0, 5),
      partySize: series.partySize,
      durationMinutes: series.durationMinutes,
      guest: { kind: "known", id: series.guestId },
      status: "confirmed",
      source: "phone",
      occasion: series.occasion,
      notes: series.notes,
      notifyGuest: false,
      series: { id: series.id, first: date === chosen, stay },
    };
    const made = await withFallback(wanted, (table) => createReservationIn(tx, by, { ...entry, table }));
    if (made.duplicate) {
      if (date === chosen) throw new DuplicateSeriesError();
      continue;
    }
    created.push(made);
    outcome.count++;
    note(outcome, made.reservation, wanted, ownTables);
  }
  return { created, outcome };
}

async function tableNames(tx: Tx, restaurantId: string): Promise<Map<string, string>> {
  const rows = await tx.select({ id: tables.id, name: tables.name }).from(tables).where(eq(tables.restaurantId, restaurantId));
  return new Map(rows.map((t) => [t.id, t.name]));
}

/** Says when a date did not get the table that was wanted. */
function note(outcome: SeriesOutcome, r: Reservation, wanted: TableWish, names: Map<string, string>) {
  if (!r.tableId) outcome.withoutTable.push(r.date);
  else if (wanted.tableId && !sameTable(r, wanted)) {
    outcome.otherTable.push({ date: r.date, table: names.get(r.tableId) ?? "" });
  }
}

/** Runs it again when two people met in a way the locks could not order. */
async function transaction<T>(run: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.transaction(run);
    } catch (err) {
      if (attempt >= 3 || !isDeadlock(err)) throw err;
    }
  }
}

// ── New ───────────────────────────────────────────────────────────

export type NewSeries = Omit<NewReservation, "series" | "status" | "source" | "table"> & {
  table: TableWish;
  intervalWeeks: SeriesInterval;
  until: string | null;
};

export async function createSeries(
  by: EventBy,
  input: NewSeries,
  today: string = todayStr(),
): Promise<{ series: Series; created: ReservationCreated[]; outcome: SeriesOutcome }> {
  const { restaurantId, date, intervalWeeks, until } = input;
  // From the first date on: a series that starts in two months has half a year too.
  const horizon = seriesHorizon(date > today ? date : today, until);
  const dates = seriesDates(date, intervalWeeks, date, horizon);
  const isClosed = await closedDays(restaurantId, date, horizon);
  return transaction(async (tx) => {
    await lockDays(tx, restaurantId, dates);
    const stay = await stayFor(tx, restaurantId, input.partySize);
    const durationMinutes = input.durationMinutes || stay.durationMinutes;
    const { guest, inserted } = await findOrCreateGuest(tx, restaurantId, input.guest);
    // Without a wish the table of the first date becomes the one of the
    // series: regulars sit where they sat last time.
    const tableId = await withFallback(input.table, async (table) =>
      table && takeTable(
        tx,
        restaurantId,
        { date, time: input.time, partySize: input.partySize, durationMinutes, bufferMinutes: stay.bufferMinutes },
        // The preferences only count for a table chosen by itself.
        table.tableId ? table : { ...input.table, tableId: null, combinedTableIds: [] },
        { defaultTurnover: stay.defaultTurnover },
      ),
    );
    const [series] = await tx
      .insert(reservationSeries)
      .values({
        restaurantId,
        guestId: guest.id,
        intervalWeeks,
        startDate: date,
        until,
        generatedUntil: horizon,
        time: input.time,
        partySize: input.partySize,
        durationMinutes,
        tableId: input.table.tableId ?? tableId,
        combinedTableIds: input.table.tableId ? input.table.combinedTableIds : [],
        occasion: input.occasion,
        notes: input.notes,
      })
      .returning();
    const { created, outcome } = await makeDates(tx, by, series, dates, { isClosed, chosen: date });
    created[0].isNewGuest = inserted;
    if (input.notifyGuest && !isPlaceholderEmail(guest.email)) {
      const line: SeriesNote = { kind: "created", intervalWeeks, until, closed: outcome.closed };
      await queueReservationMail(tx, "reservation.confirmed", created[0].reservation, { series: line });
    }
    return { series, created, outcome };
  });
}

// ── The nightly job ───────────────────────────────────────────────

/** Makes the dates that have come within half a year. */
export async function continueSeries(now: Date = new Date()): Promise<{ created: ReservationCreated[]; failed: number }> {
  const today = dateStrInTz(now);
  const due = await db
    .select({ id: reservationSeries.id, restaurantId: reservationSeries.restaurantId })
    .from(reservationSeries)
    .innerJoin(restaurants, eq(restaurants.id, reservationSeries.restaurantId))
    .where(
      and(
        lt(reservationSeries.generatedUntil, seriesHorizon(today, null)),
        or(isNull(reservationSeries.until), sql`${reservationSeries.until} > ${reservationSeries.generatedUntil}`),
        notInArray(restaurants.status, ["suspended", "archived"]),
      ),
    )
    .orderBy(reservationSeries.id);
  const created: ReservationCreated[] = [];
  let failed = 0;
  for (const { id, restaurantId } of due) {
    try {
      const isClosed = await closedDays(restaurantId, today, addDaysStr(today, WIDE_DAYS));
      created.push(
        ...(await transaction(async (tx) => {
          const [series] = await tx.select().from(reservationSeries).where(eq(reservationSeries.id, id)).for("update");
          if (!series) return [];
          const horizon = seriesHorizon(today, series.until);
          const after = addDaysStr(series.generatedUntil, 1);
          // Nothing is made for days that are over, however long the job did not run.
          const from = after > today ? after : today;
          if (horizon < after) return [];
          const dates = seriesDates(series.startDate, series.intervalWeeks, from, horizon);
          await lockDays(tx, series.restaurantId, dates);
          const made = await makeDates(tx, { system: "platzeo" }, series, dates, { isClosed });
          await tx.update(reservationSeries).set({ generatedUntil: horizon }).where(eq(reservationSeries.id, id));
          return made.created;
        })),
      );
    } catch (err) {
      failed++;
      console.error("[series] could not continue a series", { seriesId: id, err });
    }
  }
  return { created, failed };
}

// ── This one and all that follow ──────────────────────────────────

export type FollowingChange = {
  restaurantId: string;
  seriesId: string;
  /** The date somebody changed; it and every later one follow. */
  reservationId: string;
  revision?: number;
  by: EventBy;
  notifyGuest: boolean;
  /** Cancels instead of changing. */
  cancel?: boolean;
  patch: Pick<ReservationPatch, "date" | "time" | "partySize" | "durationMinutes" | "tableId" | "combinedTableIds" | "notes" | "occasion">;
};

export type FollowingResult =
  | {
      ok: true;
      changed: { before: Reservation; after: Reservation }[];
      created: ReservationCreated[];
      outcome: SeriesOutcome;
      guestNotified: GuestNotified | null;
    }
  | Extract<ReservationChange, { ok: false }>;

/** Undoes the transaction and answers why. */
class Refused extends Error {
  constructor(readonly result: Extract<ReservationChange, { ok: false }>) {
    super(result.reason);
  }
}

export async function changeFollowing(input: FollowingChange): Promise<FollowingResult> {
  const today = todayStr();
  const isClosed = await closedDays(input.restaurantId, addDaysStr(today, -WIDE_DAYS), addDaysStr(today, WIDE_DAYS));
  try {
    return await transaction((tx) => changeFollowingIn(tx, input, isClosed));
  } catch (err) {
    if (err instanceof Refused) return err.result;
    throw err;
  }
}

async function changeFollowingIn(
  tx: Tx,
  input: FollowingChange,
  isClosed: (date: string) => boolean,
): Promise<FollowingResult> {
  const { restaurantId, seriesId, by, patch } = input;
  const [series] = await tx
    .select()
    .from(reservationSeries)
    .where(and(eq(reservationSeries.id, seriesId), eq(reservationSeries.restaurantId, restaurantId)))
    .for("update");
  const ofSeries = await tx
    .select()
    .from(reservations)
    .where(and(eq(reservations.seriesId, seriesId), eq(reservations.restaurantId, restaurantId)))
    .orderBy(asc(reservations.date), asc(reservations.id));
  const pivot = ofSeries.find((r) => r.id === input.reservationId);
  if (!series || !pivot) throw new Refused({ ok: false, reason: "not_found" });

  const later = ofSeries.filter((r) => r.date >= pivot.date);
  const open = later.filter((r) => r.id === pivot.id || r.status === "confirmed" || r.status === "pending");
  const shift = patch.date ? daysBetweenStr(pivot.date, patch.date) : 0;
  const moved = (date: string) => addDaysStr(date, shift);
  const outcome = nothing();
  const changed: { before: Reservation; after: Reservation }[] = [];
  let guestNotified: GuestNotified | null = null;

  const apply = async (row: Reservation, next: (current: Reservation) => ReservationPatch) => {
    const isPivot = row.id === pivot.id;
    const change = await changeReservationIn(tx, {
      restaurantId,
      id: row.id,
      by,
      revision: isPivot ? input.revision : undefined,
      patch: (current) => (isPivot || current.status === "confirmed" || current.status === "pending" ? next(current) : null),
      record: { silent: !isPivot },
      also: async (inner, { before, after, requestEnding }) => {
        // One mail for all of them, about the date that was changed.
        if (!isPivot || !input.notifyGuest) return;
        guestNotified = await queueMailForChange(inner, {
          before,
          after,
          ending: requestEnding,
          series: { kind: input.cancel ? "cancelled" : "changed" },
        });
      },
    });
    if (change.ok && change.changed) {
      changed.push({ before: change.before, after: change.after });
      outcome.count++;
    }
    return change;
  };
  const cancel = (row: Reservation) =>
    apply(row, (current) => ({ status: "cancelled", ...statusMoments(current, "cancelled") }));

  if (input.cancel) {
    for (const row of open) {
      const change = await cancel(row);
      if (!change.ok && row.id === pivot.id) throw new Refused(change);
    }
    const end = addDaysStr(pivot.date, -1);
    await tx
      .update(reservationSeries)
      .set({ until: series.until && series.until < end ? series.until : end, updatedAt: new Date() })
      .where(eq(reservationSeries.id, seriesId));
    return { ok: true, changed, created: [], outcome, guestNotified };
  }

  const names = await tableNames(tx, restaurantId);
  const generatedUntil = moved(series.generatedUntil);
  // The dates the series has on its new weekday, also where it was closed on the old one.
  const newStart = shift ? moved(pivot.date) : series.startDate;
  // A date somebody moved by a day or two is still the one of that week.
  const known = (date: string) => later.some((r) => Math.abs(daysBetweenStr(moved(r.date), date)) <= 3);
  const missing = shift
    ? seriesDates(newStart, series.intervalWeeks, moved(pivot.date), generatedUntil).filter((date) => !known(date))
    : [];
  await lockDays(tx, restaurantId, [...later.map((r) => moved(r.date)), ...missing]);
  const stay = await stayFor(tx, restaurantId, patch.partySize ?? pivot.partySize);

  // Moved forward the last one goes first, so that none meets the next one.
  for (const row of shift > 0 ? [...open].reverse() : open) {
    const date = moved(row.date);
    if (shift && row.id !== pivot.id && isClosed(date)) {
      await cancel(row);
      outcome.closed.push(date);
      continue;
    }
    const wanted = wishOf(patch.tableId !== undefined ? { tableId: patch.tableId, combinedTableIds: patch.combinedTableIds ?? [] } : row);
    const attempt = (table: TableWish) =>
      apply(row, () => ({
        ...patch,
        date,
        tableId: table.tableId,
        combinedTableIds: table.combinedTableIds,
      }));
    let change = await attempt(wanted);
    if (!change.ok && change.reason === "table_taken") {
      // Another free one that fits, else none; both are said afterwards.
      const other = await takeTable(
        tx,
        restaurantId,
        {
          date,
          time: (patch.time ?? row.time).slice(0, 5),
          partySize: patch.partySize ?? row.partySize,
          durationMinutes: patch.durationMinutes ?? row.durationMinutes,
          bufferMinutes: stay.bufferMinutes,
        },
        { tableId: null, combinedTableIds: [] },
        { defaultTurnover: stay.defaultTurnover, exclude: row.id },
      ).catch((err: unknown) => {
        if (err instanceof BookingConflictError) return null;
        throw err;
      });
      change = await attempt({ tableId: other, combinedTableIds: [] });
    }
    if (!change.ok) {
      if (row.id === pivot.id || change.reason === "invalid_table") throw new Refused(change);
      continue;
    }
    if (wanted.tableId || !change.after.tableId) note(outcome, change.after, wanted, names);
  }

  const [next] = await tx
    .update(reservationSeries)
    .set({
      startDate: newStart,
      generatedUntil,
      ...(series.until && shift ? { until: moved(series.until) } : {}),
      ...(patch.time ? { time: patch.time } : {}),
      ...(patch.partySize ? { partySize: patch.partySize } : {}),
      ...(patch.durationMinutes ? { durationMinutes: patch.durationMinutes } : {}),
      ...(patch.tableId !== undefined ? { tableId: patch.tableId, combinedTableIds: patch.combinedTableIds ?? [] } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
      ...(patch.occasion !== undefined ? { occasion: patch.occasion } : {}),
      updatedAt: new Date(),
    })
    .where(eq(reservationSeries.id, seriesId))
    .returning();
  const extra = await makeDates(tx, by, next, missing, { isClosed });
  return {
    ok: true,
    changed,
    created: extra.created,
    outcome: {
      count: outcome.count + extra.outcome.count,
      closed: [...outcome.closed, ...extra.outcome.closed].sort(),
      withoutTable: [...outcome.withoutTable, ...extra.outcome.withoutTable].sort(),
      otherTable: [...outcome.otherTable, ...extra.outcome.otherTable].sort((a, b) => a.date.localeCompare(b.date)),
    },
    guestNotified,
  };
}

// ── Around it ─────────────────────────────────────────────────────

/** The restaurant is archived and its bookings are cancelled: no series goes on. */
export async function endAllSeries(tx: Tx, restaurantId: string, today: string = todayStr()): Promise<void> {
  await tx
    .update(reservationSeries)
    .set({ until: addDaysStr(today, -1), updatedAt: new Date() })
    .where(and(eq(reservationSeries.restaurantId, restaurantId), or(isNull(reservationSeries.until), gte(reservationSeries.until, today))));
}

/** The guest is taken out of the data: the series goes with its note (lib/guests/anonymise.ts). */
export async function deleteSeriesOf(tx: Tx, guestId: string): Promise<void> {
  await tx.delete(reservationSeries).where(eq(reservationSeries.guestId, guestId));
}
