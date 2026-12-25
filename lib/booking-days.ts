/**
 * What is free on a day, for every place that asks as a guest: the calendar
 * and the times of the booking page, a guest who changes a reservation, and
 * the waitlist. Loads once for a stretch of days, then answers per day and
 * party. The rules are in lib/availability.ts and lib/opening-hours.ts.
 *
 * The reserve route asks the same functions with rows it reads under its own
 * locks; a caller here that writes passes its transaction as `conn`.
 */
import { and, eq, gte, inArray, lte, ne } from "drizzle-orm";
import { db, type Database } from "@/lib/db";
import { areas, events, reservations, tables, type restaurants } from "@/lib/db/schema";
import {
  VISIT_REACH_DAYS,
  computeDaySlots,
  datesInReach,
  eventBlocksForDate,
  filterOnlineTables,
  findFreeTable,
  findFreeTables,
  freeOnlineSeats,
  isRequestMode,
  onlineTableOptions,
  relativeToDate,
  stayInterval,
  startLimitAt,
  timeToMinutes,
  wholeHouseBlocked,
  type DaySlot,
  type ShiftLike,
} from "@/lib/availability";
import { loadOpening } from "@/lib/closures";
import { addDaysStr, zonedMidnight } from "@/lib/dates";
import type { Tx } from "@/lib/events";
import { hoursOfDay, type DayHours } from "@/lib/opening-hours";
import { HOLDING_STATUSES, notFreeRightNow, rightNow } from "@/lib/table-state";

type Restaurant = typeof restaurants.$inferSelect;
export type TableRow = typeof tables.$inferSelect;
type Opening = Awaited<ReturnType<typeof loadOpening>>;

export type BookingDaysOptions = {
  conn?: Database | Tx;
  now?: Date;
  /** Loaded before a transaction began, so it asks for no second connection. */
  opening?: Opening;
  /** The reservation that is being changed: it does not stand in its own way. */
  exceptReservationId?: string | null;
  /** Only tables of this area. */
  areaId?: string | null;
  /** Also tables that are kept for the phone: the restaurant itself decides. */
  everyTable?: boolean;
};

export type Seating = {
  date: string;
  time: string;
  partySize: number;
  durationMinutes: number;
  /** The start time belongs to it (`resolveBookableSlot`, `shiftAt`); without one its limit is not asked. */
  shift?: ShiftLike;
  /** Tables the party has already. It keeps them where they are free and fit. */
  own?: readonly string[];
};

export type Seated =
  /** `tables` is empty for a request that is taken without a table. */
  { ok: true; tables: string[] } | { ok: false };

export async function loadBookingDays(restaurant: Restaurant, from: string, to: string, options: BookingDaysOptions = {}) {
  const conn = options.conn ?? db;
  const now = options.now ?? new Date();
  const opening = options.opening ?? (await loadOpening(restaurant, from, to));
  const [houseTables, houseAreas, booked, blocking] = [
    await conn.select().from(tables).where(eq(tables.restaurantId, restaurant.id)),
    await conn.select().from(areas).where(eq(areas.restaurantId, restaurant.id)),
    await conn
      .select()
      .from(reservations)
      .where(
        and(
          eq(reservations.restaurantId, restaurant.id),
          gte(reservations.date, addDaysStr(from, -VISIT_REACH_DAYS)),
          lte(reservations.date, addDaysStr(to, VISIT_REACH_DAYS)),
          inArray(reservations.status, [...HOLDING_STATUSES]),
          ...(options.exceptReservationId ? [ne(reservations.id, options.exceptReservationId)] : []),
        ),
      ),
    await conn
      .select({
        startsAt: events.startsAt,
        endsAt: events.endsAt,
        blockWholeHouse: events.blockWholeHouse,
        blockedTableIds: events.blockedTableIds,
      })
      .from(events)
      .where(
        and(
          eq(events.restaurantId, restaurant.id),
          // A table block applies whether or not the event is published.
          eq(events.blockEnabled, true),
          lte(events.startsAt, zonedMidnight(addDaysStr(to, 2))),
          gte(events.endsAt, zonedMidnight(from)),
        ),
      ),
  ];

  const offered = <T extends { isOnlineBookable: boolean }>(rows: T[]) =>
    options.everyTable ? rows.map((row) => ({ ...row, isOnlineBookable: true })) : rows;
  const allTables = offered(houseTables).filter((t) => !options.areaId || t.areaId === options.areaId);
  const allAreas = offered(houseAreas);
  const online = filterOnlineTables(allTables, allAreas);
  const seats = online.reduce((sum, t) => sum + t.maxCapacity, 0);
  const tableOptions = onlineTableOptions(allTables, allAreas);

  const byDate = new Map<string, typeof booked>();
  for (const row of booked) byDate.set(row.date, [...(byDate.get(row.date) ?? []), row]);

  const { bufferMinutes } = restaurant;
  const clock = rightNow(now);
  const days = new Map<string, ReturnType<typeof load>>();
  const load = (date: string) => ({
    hours: hoursOfDay(opening, date) as DayHours,
    reservations: relativeToDate(datesInReach(date).flatMap((d) => byDate.get(d) ?? []), date),
    blocks: eventBlocksForDate(blocking, date),
  });
  const day = (date: string) => {
    const known = days.get(date) ?? load(date);
    days.set(date, known);
    return known;
  };
  const taken = (date: string) => (table: { id: string; status: string }, slot: { start: number; end: number }) =>
    notFreeRightNow({
      table,
      date,
      slot,
      bufferMinutes,
      turnoverMinutes: restaurant.defaultTurnoverMinutes,
      now: clock,
    });

  return {
    /** Areas a guest can choose from: those with a table that is offered online. */
    areas: allAreas.filter((a) => online.some((t) => t.areaId === a.id)).map((a) => ({ id: a.id, name: a.name })),

    hours: (date: string) => day(date).hours,

    /** Is there any table, or enough seats for a request, for a party of this size? */
    hasTablesFor(partySize: number): boolean {
      const { single, joined } = tableOptions(partySize);
      return single.length + joined.length > 0 || (isRequestMode(restaurant, partySize) && seats >= partySize);
    },

    /** The start times of a day, free and taken. */
    slots(date: string, partySize: number): DaySlot[] {
      const { hours, reservations, blocks } = day(date);
      const { single, joined } = tableOptions(partySize);
      return computeDaySlots({
        restaurant,
        dayShifts: hours.shifts,
        date,
        partySize,
        tables: single,
        joined,
        reservations,
        eventBlocks: blocks,
        requestTables: isRequestMode(restaurant, partySize) ? online : undefined,
        alsoBlocked: taken(date),
        now,
      });
    },

    /** The tables for one party, or that there is none. */
    seat({ date, time, partySize, durationMinutes, shift, own = [] }: Seating): Seated {
      const { reservations, blocks } = day(date);
      const start = timeToMinutes(time);
      const slot = stayInterval(date, start, durationMinutes + bufferMinutes);
      if (wholeHouseBlocked(blocks, slot)) return { ok: false };
      // Counted from the start time it belongs to: staff may have entered 19:10.
      const limit = shift && startLimitAt([shift], start, reservations, restaurant.slotIntervalMinutes);
      if (limit && limit.guests + partySize > limit.limit) return { ok: false };
      // A party that stays keeps its tables, also ones a guest cannot book.
      const ownTables = houseTables.filter((t) => own.includes(t.id));
      const isFree = (t: TableRow) =>
        t.status !== "maintenance" && findFreeTable([t], slot, reservations, blocks, bufferMinutes, null, taken(date)) !== null;
      const ownFree = ownTables.length > 0 && ownTables.length === own.length && ownTables.every(isFree);
      const most = ownTables.reduce((sum, t) => sum + t.maxCapacity, 0);
      const fewest = ownTables.reduce((sum, t) => sum + t.minCapacity, 0);
      if (ownFree && partySize <= most && partySize >= fewest) return { ok: true, tables: [...own] };

      const free = findFreeTables(tableOptions(partySize), slot, reservations, blocks, bufferMinutes, taken(date));
      if (free) return { ok: true, tables: free.map((t) => t.id) };
      if (ownFree && partySize <= most) return { ok: true, tables: [...own] };
      if (
        isRequestMode(restaurant, partySize) &&
        freeOnlineSeats(online, slot, reservations, blocks, bufferMinutes, taken(date)) >= partySize
      ) {
        return { ok: true, tables: [] };
      }
      return { ok: false };
    },

    /** Why staff cannot give a party the tables they picked; null: they can. */
    pickedProblem(ids: readonly string[], { date, time, durationMinutes }: Pick<Seating, "date" | "time" | "durationMinutes">) {
      const { reservations } = day(date);
      const start = timeToMinutes(time);
      const slot = stayInterval(date, start, durationMinutes + bufferMinutes);
      const picked = houseTables.filter((t) => ids.includes(t.id));
      if (picked.length !== ids.length || picked.some((t) => t.status === "maintenance")) return "invalid_table" as const;
      // One by one: an event does not stop staff, as anywhere else.
      const allFree = picked.every((t) => findFreeTable([t], slot, reservations, [], bufferMinutes, null, taken(date)) !== null);
      return allFree ? null : ("table_taken" as const);
    },
  };
}

export type BookingDays = Awaited<ReturnType<typeof loadBookingDays>>;

/** How a list of tables is stored on a reservation. */
export const tableColumns = (ids: readonly string[]) => ({
  tableId: ids[0] ?? null,
  combinedTableIds: ids.length > 1 ? [...ids] : [],
});
