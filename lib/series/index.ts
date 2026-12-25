/**
 * A reservation that repeats: the regulars' table.
 *
 * The dates are ordinary reservations that share a `seriesId`; each can be
 * moved or cancelled like any other, by staff or by the guest, and is an
 * exception from then on (`seriesException`). The series row says how the
 * next ones are made. Half a year is made at once, the nightly job goes on
 * from there (`continueSeries`). "This one and all that follow" is in
 * following.ts.
 *
 * A date on which the restaurant is not open at that time is left out. Every
 * other date tries the table of the series first, then another free one that
 * fits, and is entered without a table when there is none. Nothing happens
 * silently: the outcome names all of them.
 *
 * Locks, in this order: the row of the restaurant, the row of the series,
 * every day it touches in the order of the calendar, then as in
 * lib/reservation-change.ts.
 */
import { and, eq, gte, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { reservationSeries, restaurants } from "@/lib/db/schema";
import { addDaysStr, dateStrInTz, todayStr } from "@/lib/dates";
import { recordEvent, type EventBy, type Tx } from "@/lib/events";
import { queueReservationMail, queueReservationText } from "@/lib/events/mail/guest-queue";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";
import { findOrCreateGuest, stayFor, takeTable, type NewReservation, type ReservationCreated, type TableWish } from "@/lib/reservation-create";
import { seriesDates, seriesHorizon, type SeriesInterval } from "./dates";
import {
  lockDays,
  lockSeries,
  makeDates,
  mayEnter,
  openingTimes,
  transaction,
  withFallback,
  type Series,
  type SeriesOutcome,
} from "./make";

export { DuplicateSeriesError, type Series, type SeriesOutcome } from "./make";

/** The restaurant is open on none of the dates at that time. */
export class NeverOpenError extends Error {}
/** Archived, locked or paused since the request was let in. */
export class MayNotEnterError extends Error {}

// ── New ───────────────────────────────────────────────────────────

export type NewSeries = Omit<NewReservation, "series" | "status" | "source" | "table"> & {
  table: TableWish;
  intervalWeeks: SeriesInterval;
  until: string | null;
};

export async function createSeries(
  by: EventBy,
  input: NewSeries,
  now: Date = new Date(),
): Promise<{ series: Series; created: ReservationCreated[]; outcome: SeriesOutcome }> {
  const { restaurantId, date, time, partySize, intervalWeeks, until } = input;
  const today = dateStrInTz(now);
  // From the first date on: a series that starts in two months has half a year too.
  const horizon = seriesHorizon(date > today ? date : today, until);
  const all = seriesDates(date, intervalWeeks, date, horizon);
  const isOpen = await openingTimes(restaurantId, date, horizon);
  const dates = all.filter((d) => isOpen(d, time));
  const closed = all.filter((d) => !isOpen(d, time));
  if (dates.length === 0) throw new NeverOpenError();

  return transaction(async (tx) => {
    if (!(await mayEnter(tx, restaurantId, now))) throw new MayNotEnterError();
    await lockDays(tx, restaurantId, dates);
    const stay = await stayFor(tx, restaurantId, partySize);
    const durationMinutes = input.durationMinutes || stay.durationMinutes;
    const { guest, inserted } = await findOrCreateGuest(tx, restaurantId, input.guest);
    // Without a wish the table of the first date becomes the one of the
    // series: regulars sit where they sat last time.
    const tableId = await withFallback(input.table, async (table) =>
      table && takeTable(
        tx,
        restaurantId,
        { date: dates[0], time, partySize, durationMinutes, bufferMinutes: stay.bufferMinutes },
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
        phone: input.phone,
        intervalWeeks,
        startDate: date,
        until,
        generatedUntil: horizon,
        time,
        partySize,
        durationMinutes,
        tableId: input.table.tableId ?? tableId,
        combinedTableIds: input.table.tableId ? input.table.combinedTableIds : [],
        occasion: input.occasion,
        notes: input.notes,
      })
      .returning();
    const { created, outcome } = await makeDates(tx, by, series, dates, dates[0]);
    created[0].isNewGuest = inserted;
    if (input.notifyGuest && isPlaceholderEmail(guest.email)) {
      await queueReservationText(tx, "reservation.confirmed", created[0].reservation);
    } else if (input.notifyGuest) {
      await queueReservationMail(tx, "reservation.confirmed", created[0].reservation, {
        series: { kind: "created", intervalWeeks, until, closed },
      });
    }
    return { series, created, outcome: { ...outcome, closed } };
  });
}

// ── The nightly job ───────────────────────────────────────────────

/**
 * Makes the dates that have come within half a year. The restaurant is told
 * about those that are left out or did not get their table: nobody sits in
 * front of a form that would say it.
 */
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
      created.push(...(await continueOne(restaurantId, id, today, now)));
    } catch (err) {
      failed++;
      console.error("[series] could not continue a series", { seriesId: id, err });
    }
  }
  return { created, failed };
}

async function continueOne(restaurantId: string, id: string, today: string, now: Date): Promise<ReservationCreated[]> {
  const isOpen = await openingTimes(restaurantId, today, seriesHorizon(today, null));
  return transaction(async (tx) => {
    // What may be entered is asked now, not when the job began. A series
    // that is not continued today is looked at again tomorrow.
    if (!(await mayEnter(tx, restaurantId, now))) return [];
    const series = await lockSeries(tx, restaurantId, id);
    if (!series) return [];
    const horizon = seriesHorizon(today, series.until);
    const after = addDaysStr(series.generatedUntil, 1);
    if (horizon < after) return [];
    // Nothing is made for days that are over, however long the job did not run.
    const all = seriesDates(series.startDate, series.intervalWeeks, after > today ? after : today, horizon);
    const dates = all.filter((date) => isOpen(date, series.time));
    const closed = all.filter((date) => !isOpen(date, series.time));
    await lockDays(tx, restaurantId, dates);
    const { created, outcome } = await makeDates(tx, { system: "platzeo" }, series, dates);
    await tx.update(reservationSeries).set({ generatedUntil: horizon }).where(eq(reservationSeries.id, id));
    const { withoutTable, otherTable } = outcome;
    if (closed.length + withoutTable.length + otherTable.length > 0) {
      await recordEvent(
        { system: "platzeo" },
        {
          action: "reservation.series_gaps",
          restaurantId,
          entity: { type: "reservation_series", id },
          mail: { kind: "series.gaps", entityId: id, dedupe: horizon, payload: { closed, withoutTable, otherTable } },
        },
        tx,
      );
    }
    return created;
  });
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
