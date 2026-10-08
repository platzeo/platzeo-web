import { type NextRequest } from "next/server";
import { isClosedOn, loadClosures } from "@/lib/closures";
import { db } from "@/lib/db";
import {
  restaurants,
  shifts,
  tables,
  areas,
  reservations,
  events,
} from "@/lib/db/schema";
import { eq, and, gte, lte, inArray } from "drizzle-orm";
import { addDaysStr, zonedMidnight } from "@/lib/dates";
import {
  adjacentDates,
  bookableDateRange,
  computeDaySlots,
  eventBlocksForDate,
  filterOnlineBookableTables,
  findFreeTable,
  getShiftsForDate,
  relativeToDate,
  restaurantAcceptsBookings,
  turnoverMinutesFor,
  type TableLike,
} from "@/lib/availability";
import { loadBookingGate } from "@/lib/billing/gate";
import { authorize } from "@/lib/permissions/authorize";
import { HOLDING_STATUSES, notFreeRightNow, rightNow } from "@/lib/table-state";

/** How far ahead the next free slots are looked for. */
const DAYS_AHEAD = 7;

/**
 * GET /api/v1/restaurant/[slug]/availability?count=3&partySize=2
 *
 * The next free slots, for a website or a plugin that wants to show "next
 * table: today 19:00". It answers with the booking page's own logic
 * (lib/availability.ts): the same shifts, slot grid, lead time and booking
 * horizon, closed days, area rules, events that block tables, and the same
 * rule for which reservations hold a table. A slot listed here is one the
 * booking page offers, and when the booking page is closed (the restaurant's
 * own switch, a platform lock, a paused subscription, a used-up quota, a
 * restaurant that is not set up yet) the list is empty.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const ctx = await authorize("api.availability.read", { api: true });
  if (ctx instanceof Response) return ctx;

  const { slug } = await params;

  const searchParams = request.nextUrl.searchParams;
  const whole = (name: string, fallback: number, max: number) => {
    const raw = searchParams.get(name);
    if (raw === null || !/^\d{1,3}$/.test(raw)) return fallback;
    const n = parseInt(raw, 10);
    return n >= 1 ? Math.min(n, max) : fallback;
  };
  const count = whole("count", 3, 10);

  // The credential is for one restaurant. Any other slug, existing or not,
  // gets the same 404.
  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(and(eq(restaurants.id, ctx.restaurantId), eq(restaurants.slug, slug)))
    .limit(1);

  if (!restaurant) {
    return Response.json({ error: "Restaurant not found" }, { status: 404 });
  }

  const partySize = whole("partySize", 2, restaurant.maxPartySize);
  const now = new Date();

  // Closed for online booking: nothing to offer. The reason is not part of
  // the answer, as on the booking page.
  const gate = await loadBookingGate(restaurant, now);
  if (restaurantAcceptsBookings(restaurant, gate.table)) {
    return Response.json({ slots: [], bookingOpen: false });
  }

  const [allShifts, allTables, allAreas] = await Promise.all([
    db
      .select()
      .from(shifts)
      .where(and(eq(shifts.restaurantId, restaurant.id), eq(shifts.isActive, true))),
    db.select().from(tables).where(eq(tables.restaurantId, restaurant.id)),
    db.select().from(areas).where(eq(areas.restaurantId, restaurant.id)),
  ]);
  const availableTables = filterOnlineBookableTables(allTables, allAreas, partySize);
  if (availableTables.length === 0) {
    return Response.json({ slots: [], bookingOpen: true });
  }

  // Today in the restaurant's time zone, not the server's.
  const { today, maxDate } = bookableDateRange(restaurant, now);
  const lastDay = [addDaysStr(today, DAYS_AHEAD - 1), maxDate].sort()[0];

  const [windowReservations, blockingEvents, closures] = await Promise.all([
    db
      .select()
      .from(reservations)
      .where(
        and(
          eq(reservations.restaurantId, restaurant.id),
          gte(reservations.date, addDaysStr(today, -1)),
          lte(reservations.date, addDaysStr(lastDay, 1)),
          inArray(reservations.status, [...HOLDING_STATUSES]),
        ),
      ),
    db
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
          // Published or not: a private party blocks its tables without
          // being advertised, exactly as on the booking page.
          eq(events.blockEnabled, true),
          lte(events.startsAt, zonedMidnight(addDaysStr(lastDay, 2))),
          gte(events.endsAt, zonedMidnight(today)),
        ),
      ),
    loadClosures(restaurant.id, today, lastDay),
  ]);

  const byDate = new Map<string, typeof windowReservations>();
  for (const res of windowReservations) {
    const list = byDate.get(res.date);
    if (list) list.push(res);
    else byDate.set(res.date, [res]);
  }

  const tableNow = rightNow(now);
  const durationMinutes = turnoverMinutesFor(restaurant, partySize);
  const bufferMinutes = restaurant.bufferMinutes;
  const resultSlots: Array<{ date: string; time: string; maxGuests: number }> = [];

  for (let date = today; date <= lastDay && resultSlots.length < count; date = addDaysStr(date, 1)) {
    if (isClosedOn(closures, date)) continue;
    const dayShifts = getShiftsForDate(allShifts, date);
    if (dayShifts.length === 0) continue;

    const dayReservations = relativeToDate(
      adjacentDates(date).flatMap((d) => byDate.get(d) ?? []),
      date,
    );
    const eventBlocks = eventBlocksForDate(blockingEvents, date);
    const alsoBlocked = (table: TableLike, slot: { start: number; end: number }) =>
      notFreeRightNow({
        table,
        date,
        slot,
        bufferMinutes,
        turnoverMinutes: restaurant.defaultTurnoverMinutes,
        now: tableNow,
      });

    const daySlots = computeDaySlots({
      restaurant,
      dayShifts,
      date,
      partySize,
      tables: availableTables,
      reservations: dayReservations,
      eventBlocks,
      alsoBlocked: (table, slot) => alsoBlocked(table, slot),
      now,
    });

    for (const slot of daySlots) {
      if (resultSlots.length >= count) break;
      if (!slot.available) continue;
      // The largest party one free table seats at this time: the tables are
      // sorted smallest first, so look from the other end.
      const interval = {
        start: slot.slotMinutes,
        end: slot.slotMinutes + durationMinutes + bufferMinutes,
      };
      const largest = findFreeTable(
        [...availableTables].reverse(),
        interval,
        dayReservations,
        eventBlocks,
        bufferMinutes,
        null,
        alsoBlocked,
      );
      resultSlots.push({
        date,
        time: slot.time,
        maxGuests: Math.min(largest?.maxCapacity ?? partySize, restaurant.maxPartySize),
      });
    }
  }

  return Response.json({ slots: resultSlots, bookingOpen: true });
}
