import { type NextRequest } from "next/server";
import { loadOpening } from "@/lib/closures";
import { db } from "@/lib/db";
import {
  restaurants,
  tables,
  areas,
  reservations,
  events,
} from "@/lib/db/schema";
import { eq, and, gte, lte, inArray } from "drizzle-orm";
import { addDaysStr, zonedMidnight } from "@/lib/dates";
import {
  VISIT_REACH_DAYS,
  datesInReach,
  bookableDateRange,
  computeDaySlots,
  eventBlocksForDate,
  onlineTableOptions,
  filterOnlineTables,
  hoursOfDay,
  isRequestMode,
  relativeToDate,
  restaurantAcceptsBookings,
  type TableLike,
} from "@/lib/availability";
import {
  isPlausibleSlug,
  v1Error,
  v1Json,
  v1RestaurantNotFound,
  v1UnknownParameter,
  v1WholeNumber,
} from "@/lib/api-v1";
import { V1_MAX_TIMES } from "@/lib/api-v1-schemas";
import { loadBookingGate } from "@/lib/billing/gate";
import { authorize } from "@/lib/permissions/authorize";
import { HOLDING_STATUSES, notFreeRightNow, rightNow } from "@/lib/table-state";

/** How far ahead the next free slots are looked for. */
const DAYS_AHEAD = 7;
const DEFAULT_COUNT = 3;
const DEFAULT_PARTY_SIZE = 2;

/**
 * GET /api/v1/restaurant/[slug]/availability?count=3&partySize=2
 *
 * The next free slots, for a website or a plugin that wants to show "next
 * table: today 19:00". It answers with the booking page's own logic
 * (lib/availability.ts): the same shifts, slot grid, lead time and booking
 * horizon, closed days and days with hours of their own, the same limits
 * (end of booking for today, guests per start time), area rules, events that
 * block tables, the same rule
 * for which reservations hold a table, and the same rule for large parties
 * that are taken as a request and seated at several tables. A slot listed
 * here is one the booking page offers for this party size, and when the
 * booking page is closed (the restaurant's own switch, a platform lock, a
 * paused subscription, a used-up quota, a restaurant that is not set up yet)
 * the list is empty.
 *
 * Per slot:
 *  - `request`: a booking of this party at this time is a request that the
 *    restaurant still has to confirm (the restaurant confirms everything by
 *    hand, or the party is above its limit for instant bookings);
 *  - `maxGuests`: the largest party the booking page takes at this time, as
 *    a booking or as a request. It does not depend on `partySize`.
 *
 * Parameters outside their range are refused with 400, never replaced by
 * another value: the answer also says which `count` and `partySize` it is
 * for.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const ctx = await authorize("api.availability.read", { api: true });
  if (ctx instanceof Response) return ctx;

  const { slug } = await params;

  // The credential is for one restaurant. Any other slug, existing or not,
  // gets the same 404. (A slug that cannot be one never reaches the query.)
  const [restaurant] = isPlausibleSlug(slug)
    ? await db
        .select()
        .from(restaurants)
        .where(and(eq(restaurants.id, ctx.restaurantId), eq(restaurants.slug, slug)))
        .limit(1)
    : [];

  if (!restaurant) return v1RestaurantNotFound();

  const searchParams = request.nextUrl.searchParams;
  const unknown = v1UnknownParameter(searchParams, ["count", "partySize"]);
  if (unknown) return unknown;
  const wantedCount = v1WholeNumber(searchParams, "count", { min: 1, max: V1_MAX_TIMES });
  if (wantedCount instanceof Response) return wantedCount;
  // Read wide, so a party above the restaurant's limit gets its own answer below.
  const wantedParty = v1WholeNumber(searchParams, "partySize", { min: 1, max: 9999 }, restaurant.maxPartySize);
  if (wantedParty instanceof Response) return wantedParty;
  // The booking page refuses a party above the restaurant's limit; so does this.
  if (wantedParty !== null && wantedParty > restaurant.maxPartySize) {
    return v1Error(
      400,
      "PARTY_SIZE_TOO_LARGE",
      `Online sind höchstens ${restaurant.maxPartySize} Personen möglich.`,
      { parameter: "partySize", max: restaurant.maxPartySize },
    );
  }
  if (wantedParty !== null && wantedParty < restaurant.minPartySize) {
    return v1Error(
      400,
      "PARTY_SIZE_TOO_SMALL",
      `Online sind mindestens ${restaurant.minPartySize} Personen nötig.`,
      { parameter: "partySize", min: restaurant.minPartySize },
    );
  }
  const count = wantedCount ?? DEFAULT_COUNT;
  const partySize =
    wantedParty ?? Math.max(restaurant.minPartySize, Math.min(DEFAULT_PARTY_SIZE, restaurant.maxPartySize));
  const now = new Date();
  const answer = (slots: ResultSlot[], bookingOpen: boolean) =>
    v1Json({ slots, bookingOpen, partySize, count });

  // Closed for online booking: nothing to offer. The reason is not part of
  // the answer, as on the booking page.
  const gate = await loadBookingGate(restaurant, now);
  if (restaurantAcceptsBookings(restaurant, gate.table)) {
    return answer([], false);
  }

  const [allTables, allAreas] = await Promise.all([
    db.select().from(tables).where(eq(tables.restaurantId, restaurant.id)),
    db.select().from(areas).where(eq(areas.restaurantId, restaurant.id)),
  ]);
  const optionsFor = onlineTableOptions(allTables, allAreas);
  const { single, joined } = optionsFor(partySize);
  // A request of a large party needs seats, not one table: every online
  // table counts (the booking page and the reserve route do the same).
  const onlineTables = filterOnlineTables(allTables, allAreas);
  const requestTablesFor = (size: number) => (isRequestMode(restaurant, size) ? onlineTables : undefined);
  const onlineSeats = onlineTables.reduce((sum, t) => sum + t.maxCapacity, 0);
  if (single.length + joined.length === 0 && !(requestTablesFor(partySize) && onlineSeats >= partySize)) {
    return answer([], true);
  }
  // This party's booking is a request the restaurant has to confirm.
  const request_ = restaurant.confirmationMode === "request" || isRequestMode(restaurant, partySize);

  // Today in the restaurant's time zone, not the server's.
  const { today, maxDate } = bookableDateRange(restaurant, now);
  const lastDay = [addDaysStr(today, DAYS_AHEAD - 1), maxDate].sort()[0];

  const [windowReservations, blockingEvents, opening] = await Promise.all([
    db
      .select()
      .from(reservations)
      .where(
        and(
          eq(reservations.restaurantId, restaurant.id),
          gte(reservations.date, addDaysStr(today, -VISIT_REACH_DAYS)),
          lte(reservations.date, addDaysStr(lastDay, VISIT_REACH_DAYS)),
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
    loadOpening(restaurant, today, lastDay),
  ]);

  const byDate = new Map<string, typeof windowReservations>();
  for (const res of windowReservations) {
    const list = byDate.get(res.date);
    if (list) list.push(res);
    else byDate.set(res.date, [res]);
  }

  const tableNow = rightNow(now);
  const bufferMinutes = restaurant.bufferMinutes;
  const resultSlots: ResultSlot[] = [];

  for (let date = today; date <= lastDay && resultSlots.length < count; date = addDaysStr(date, 1)) {
    const dayShifts = hoursOfDay(opening, date).shifts;
    if (dayShifts.length === 0) continue;

    const dayReservations = relativeToDate(
      datesInReach(date).flatMap((d) => byDate.get(d) ?? []),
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

    // The free times of this day for a party of `size`, exactly as the
    // booking page computes them. Kept per size: `maxGuests` asks for others.
    const freeBySize = new Map<number, Set<string>>();
    const freeTimes = (size: number): Set<string> => {
      let free = freeBySize.get(size);
      if (!free) {
        const options = optionsFor(size);
        free = new Set(
          computeDaySlots({
            restaurant,
            dayShifts,
            date,
            partySize: size,
            tables: options.single,
            joined: options.joined,
            reservations: dayReservations,
            eventBlocks,
            requestTables: requestTablesFor(size),
            alsoBlocked: (table, slot) => alsoBlocked(table, slot),
            now,
          })
            .filter((s) => s.available)
            .map((s) => s.time),
        );
        freeBySize.set(size, free);
      }
      return free;
    };
    // The largest party the booking page takes at `time`. A larger party can
    // stay longer and needs other tables, so each size is asked for itself,
    // from the top; the asked size is the floor.
    const maxGuestsAt = (time: string): number => {
      for (let size = restaurant.maxPartySize; size > partySize; size--) {
        if (freeTimes(size).has(time)) return size;
      }
      return partySize;
    };

    // In the order of the day: computeDaySlots sorts by time.
    const daySlots = computeDaySlots({
      restaurant,
      dayShifts,
      date,
      partySize,
      tables: single,
      joined,
      reservations: dayReservations,
      eventBlocks,
      requestTables: requestTablesFor(partySize),
      alsoBlocked: (table, slot) => alsoBlocked(table, slot),
      now,
    });

    for (const slot of daySlots) {
      if (resultSlots.length >= count) break;
      if (!slot.available) continue;
      resultSlots.push({ date, time: slot.time, maxGuests: maxGuestsAt(slot.time), request: request_ });
    }
  }

  return answer(resultSlots, true);
}

type ResultSlot = { date: string; time: string; maxGuests: number; request: boolean };
