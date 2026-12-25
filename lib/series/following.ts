/**
 * "This one and all that follow": a change or a cancellation from one date
 * of a series on.
 *
 * What is touched: dates still ahead that are open or confirmed. What is
 * not: a date somebody changed or cancelled on its own, the past, and a
 * party that sits or was there. The outcome names what stayed.
 *
 * Whoever does it needs what each of the steps needs on its own: to see
 * every date, to edit, to cancel the dates that would fall on a closed day,
 * to enter the ones that come back. If one is missing, nothing happens.
 */
import { asc, eq } from "drizzle-orm";
import { BookingConflictError } from "@/lib/availability";
import { reservationSeries, reservations } from "@/lib/db/schema";
import { addDaysStr, daysBetweenStr, todayStr, zonedDateTime } from "@/lib/dates";
import type { EventBy, Tx } from "@/lib/events";
import { queueMailForChange, type GuestNotified, type SeriesNote } from "@/lib/events/mail/guest-queue";
import type { Permission } from "@/lib/permissions/catalogue";
import { changeReservationIn, type Reservation, type ReservationChange, type ReservationPatch } from "@/lib/reservation-change";
import { stayFor, takeTable, type ReservationCreated, type TableWish } from "@/lib/reservation-create";
import { statusMoments } from "@/lib/reservation-moments";
import { seriesDates } from "./dates";
import {
  lockDays,
  lockSeries,
  makeDates,
  mayEnter,
  noteTable,
  nothing,
  openingTimes,
  tableNames,
  transaction,
  type IsOpen,
  type SeriesOutcome,
} from "./make";

/** Reaches past every date a series can have made. */
const WIDE_DAYS = 800;

export type FollowingChange = {
  restaurantId: string;
  seriesId: string;
  /** The date somebody changed; it and every later one follow. */
  reservationId: string;
  revision?: number;
  by: EventBy;
  /** What this person may do. */
  may: { see(date: string): boolean; can(permission: Permission): boolean };
  notifyGuest: boolean;
  /** Cancels instead of changing. */
  cancel?: boolean;
  patch: Pick<ReservationPatch, "date" | "time" | "partySize" | "durationMinutes" | "tableId" | "combinedTableIds" | "notes" | "occasion" | "phone">;
  now?: Date;
};

type Refusal =
  | Extract<ReservationChange, { ok: false }>
  /** The date is over, or the party sits already. */
  | { ok: false; reason: "over" }
  /** The restaurant is not open at the new time of the date that was changed. */
  | { ok: false; reason: "closed" }
  | { ok: false; reason: "forbidden"; missing: "see" | "update" | "cancel" | "create" };

export type FollowingResult =
  | {
      ok: true;
      changed: { before: Reservation; after: Reservation }[];
      created: ReservationCreated[];
      outcome: SeriesOutcome;
      guestNotified: GuestNotified | null;
    }
  | Refusal;

/** Undoes the transaction and answers why. */
class Refused extends Error {
  constructor(readonly result: Refusal) {
    super(result.reason);
  }
}
const refuse = (result: Refusal): never => {
  throw new Refused(result);
};

export async function changeFollowing(input: FollowingChange): Promise<FollowingResult> {
  const today = todayStr();
  const isOpen = await openingTimes(input.restaurantId, addDaysStr(today, -WIDE_DAYS), addDaysStr(today, WIDE_DAYS));
  try {
    return await transaction((tx) => run(tx, input, isOpen));
  } catch (err) {
    if (err instanceof Refused) return err.result;
    throw err;
  }
}

async function run(tx: Tx, input: FollowingChange, isOpen: IsOpen): Promise<FollowingResult> {
  const { restaurantId, seriesId, by, may, patch } = input;
  const now = input.now ?? new Date();
  const enterable = await mayEnter(tx, restaurantId, now);
  const series = await lockSeries(tx, restaurantId, seriesId);
  const rows = () => tx.select().from(reservations).where(eq(reservations.seriesId, seriesId)).orderBy(asc(reservations.id));

  const seen = await rows();
  const seenPivot = seen.find((r) => r.id === input.reservationId);
  if (!series || !seenPivot) return refuse({ ok: false, reason: "not_found" });

  const shift = patch.date ? daysBetweenStr(seenPivot.date, patch.date) : 0;
  const moved = (date: string) => addDaysStr(date, shift);
  const newTime = (patch.time ?? series.time).slice(0, 5);
  const generatedUntil = moved(series.generatedUntil);
  // Dates that were left out because the restaurant was not open then come
  // back when it is open on the new day or at the new time.
  const back =
    input.cancel || (shift === 0 && newTime === series.time.slice(0, 5))
      ? []
      : seriesDates(series.startDate, series.intervalWeeks, seenPivot.date, series.generatedUntil)
          .filter((date) => !isOpen(date, series.time) && !seen.some((r) => r.date === date))
          .map(moved)
          .filter((date) => isOpen(date, newTime) && zonedDateTime(date, newTime) > now);

  // Everything that decides is read under the locks, not before them.
  if (!input.cancel) await lockDays(tx, restaurantId, [...seen.map((r) => moved(r.date)), ...back]);
  const locked = await rows().for("update");
  const pivot = locked.find((r) => r.id === input.reservationId);
  if (!pivot) return refuse({ ok: false, reason: "not_found" });
  if (pivot.date !== seenPivot.date) return refuse({ ok: false, reason: "stale", current: pivot, changed: ["date"] });

  const ahead = (r: Reservation) =>
    (r.status === "confirmed" || r.status === "pending") && zonedDateTime(r.date, r.time.slice(0, 5)) > now;
  if (!ahead(pivot)) return refuse({ ok: false, reason: "over" });
  const later = locked.filter((r) => r.id !== pivot.id && r.date >= pivot.date).sort((a, b) => a.date.localeCompare(b.date));
  const following = [pivot, ...later.filter((r) => ahead(r) && !r.seriesException)];
  const outcome = nothing();
  outcome.kept = later.filter((r) => r.seriesException && ahead(r)).map((r) => r.date);

  // ── May this person do all of it? ───────────────────────────────
  const timeOf = (r: Reservation) => (patch.time ?? r.time).slice(0, 5);
  const retimed = (r: Reservation) => shift !== 0 || timeOf(r) !== r.time.slice(0, 5);
  const closes = input.cancel ? [] : following.filter((r) => retimed(r) && !isOpen(moved(r.date), timeOf(r)));
  if (closes.includes(pivot)) return refuse({ ok: false, reason: "closed" });
  const touches = [...following.flatMap((r) => [r.date, moved(r.date)]), ...back];
  if (!touches.every((date) => may.see(date))) return refuse({ ok: false, reason: "forbidden", missing: "see" });
  if (!input.cancel && !may.can("reservations.update")) return refuse({ ok: false, reason: "forbidden", missing: "update" });
  if ((input.cancel || closes.length > 0) && !may.can("reservations.cancel")) {
    return refuse({ ok: false, reason: "forbidden", missing: "cancel" });
  }
  if (back.length > 0 && !(enterable && may.can("reservations.create"))) {
    return refuse({ ok: false, reason: "forbidden", missing: "create" });
  }

  // ── One by one, as if somebody did it by hand ───────────────────
  const changed: { before: Reservation; after: Reservation }[] = [];
  let guestNotified: GuestNotified | null = null;
  const closed = closes.map((r) => moved(r.date));
  const note: SeriesNote = { kind: input.cancel ? "cancelled" : "changed", closed, kept: outcome.kept };
  const apply = async (row: Reservation, next: (current: Reservation) => ReservationPatch) => {
    const isPivot = row.id === pivot.id;
    const change = await changeReservationIn(tx, {
      restaurantId,
      id: row.id,
      by,
      revision: isPivot ? input.revision : undefined,
      now,
      ofSeries: true,
      patch: next,
      record: { silent: !isPivot },
      also: async (inner, { before, after, requestEnding }) => {
        // One mail for all of them, about the date that was changed.
        if (!isPivot || !input.notifyGuest) return;
        guestNotified = await queueMailForChange(inner, { before, after, ending: requestEnding, series: note });
      },
    });
    if (change.ok && change.changed) {
      changed.push({ before: change.before, after: change.after });
      outcome.count++;
    }
    return change;
  };
  const cancel = async (row: Reservation) => {
    const change = await apply(row, (current) => ({ status: "cancelled", ...statusMoments(current, "cancelled", now) }));
    if (!change.ok) refuse(change);
  };

  if (input.cancel) {
    for (const row of following) await cancel(row);
    const end = addDaysStr(pivot.date, -1);
    await tx
      .update(reservationSeries)
      .set({ until: series.until && series.until < end ? series.until : end, updatedAt: now })
      .where(eq(reservationSeries.id, seriesId));
    return { ok: true, changed, created: [], outcome, guestNotified };
  }

  const names = await tableNames(tx, restaurantId);
  const stay = await stayFor(tx, restaurantId, patch.partySize ?? pivot.partySize);
  // Moved forward the last one goes first, so that none meets the next one.
  for (const row of shift > 0 ? [...following].reverse() : following) {
    if (closes.includes(row)) {
      await cancel(row);
      outcome.count--;
      continue;
    }
    const date = moved(row.date);
    const wanted: TableWish =
      patch.tableId !== undefined
        ? { tableId: patch.tableId, combinedTableIds: patch.combinedTableIds ?? [] }
        : { tableId: row.tableId, combinedTableIds: row.combinedTableIds ?? [] };
    const attempt = (table: TableWish) => apply(row, () => ({ ...patch, date, ...table }));
    let change = await attempt(wanted);
    if (!change.ok && change.reason === "table_taken") {
      // Another free one that fits, else none; both are said afterwards.
      const other = await takeTable(
        tx,
        restaurantId,
        {
          date,
          time: timeOf(row),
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
    if (!change.ok) return refuse(change);
    if (wanted.tableId || !change.after.tableId) noteTable(outcome, change.after, wanted, names);
  }

  const [next] = await tx
    .update(reservationSeries)
    .set({
      // The rhythm of the series moves, not the date somebody clicked: that
      // one may have been moved on its own before.
      startDate: moved(series.startDate),
      generatedUntil,
      ...(series.until && shift ? { until: moved(series.until) } : {}),
      ...(patch.time ? { time: patch.time } : {}),
      ...(patch.partySize ? { partySize: patch.partySize } : {}),
      ...(patch.durationMinutes ? { durationMinutes: patch.durationMinutes } : {}),
      ...(patch.tableId !== undefined ? { tableId: patch.tableId, combinedTableIds: patch.combinedTableIds ?? [] } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
      ...(patch.occasion !== undefined ? { occasion: patch.occasion } : {}),
      ...(patch.phone !== undefined ? { phone: patch.phone } : {}),
      updatedAt: now,
    })
    .where(eq(reservationSeries.id, seriesId))
    .returning();
  const extra = await makeDates(tx, by, next, back);
  const byDate = (a: { date: string }, b: { date: string }) => a.date.localeCompare(b.date);
  return {
    ok: true,
    changed,
    created: extra.created,
    outcome: {
      count: outcome.count + extra.outcome.count,
      closed: closed.sort(),
      withoutTable: [...outcome.withoutTable, ...extra.outcome.withoutTable].sort(),
      otherTable: [...outcome.otherTable, ...extra.outcome.otherTable].sort(byDate),
      kept: outcome.kept,
    },
    guestNotified,
  };
}
