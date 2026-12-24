import { type NextRequest } from "next/server";
import { isRestaurantClosedOn } from "@/lib/closures";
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
import { addDaysStr, isDateStr, zonedMidnight } from "@/lib/dates";
import {
  NOT_BOOKABLE_CODES,
  datesInReach,
  checkDateBookable,
  computeDaySlots,
  eventBlocksForDate,
  filterOnlineTables,
  getShiftsForDate,
  isRequestMode,
  onlineTableOptions,
  relativeToDate,
  restaurantAcceptsBookings,
  shiftDayOfWeek,
  turnoverMinutesFor,
} from "@/lib/availability";
import {
  bookingError,
  bookingErrorResponse,
  requestedBookingLang,
  resolveBookingLang,
} from "@/lib/booking-errors";
import { loadBookingGate } from "@/lib/billing/gate";
// Which reservations hold a table, and when a table is not free right now,
// is one rule for the whole product: lib/table-state.ts.
import { HOLDING_STATUSES, notFreeRightNow, rightNow } from "@/lib/table-state";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  // The language the caller asked for (`?lang=en`), else the restaurant's.
  const requested = requestedBookingLang(request);
  const searchParams = request.nextUrl.searchParams;
  const date = searchParams.get("date");
  const partySizeStr = searchParams.get("partySize");

  if (!date || !partySizeStr) {
    // date and partySize query parameters are required
    return bookingErrorResponse("MISSING_PARAMETERS", 400, requested ?? "de");
  }
  // A real calendar day: "2026-10-32" has the right shape and no weekday.
  if (!isDateStr(date)) {
    return bookingErrorResponse("INVALID_DATE", 400, requested ?? "de");
  }

  const partySize = /^\d{1,4}$/.test(partySizeStr) ? parseInt(partySizeStr, 10) : NaN;
  if (isNaN(partySize) || partySize < 1) {
    return bookingErrorResponse("INVALID_PARTY_SIZE", 400, requested ?? "de");
  }

  // Fetch restaurant
  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);

  if (!restaurant) {
    return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, requested ?? "de");
  }
  const lang = requested ?? resolveBookingLang(restaurant.bookingLanguage);

  // Validate party size
  if (partySize > restaurant.maxPartySize) {
    return bookingErrorResponse("PARTY_SIZE_TOO_LARGE", 400, lang, {
      max: restaurant.maxPartySize,
    });
  }

  const now = new Date();

  const gate = await loadBookingGate(restaurant, now);
  const closedReason = restaurantAcceptsBookings(restaurant, gate.table);
  if (closedReason) {
    // Not an error response (200 + empty list); `message` is shown to the
    // guest, `code` lets the client re-translate it.
    const { error: message, code } = bookingError(NOT_BOOKABLE_CODES[closedReason], lang);
    return Response.json({ slots: [], bookingOpen: false, message, code });
  }

  // Validate date range (restaurant timezone)
  const dateReason = checkDateBookable(restaurant, date, now);
  if (dateReason === "date_past") {
    return bookingErrorResponse("DATE_IN_PAST", 400, lang);
  }
  if (dateReason === "too_far_ahead") {
    return bookingErrorResponse("TOO_FAR_AHEAD", 400, lang, {
      days: restaurant.maxAdvanceDays,
    });
  }

  // A day the restaurant has closed (holiday): same answer as a closed weekday.
  if (await isRestaurantClosedOn(restaurant.id, date)) {
    const { error: message, code } = bookingError("RESTAURANT_CLOSED", lang);
    return Response.json({ slots: [], message, code });
  }

  // Fetch shifts for this day
  const dayShifts = getShiftsForDate(
    await db
      .select()
      .from(shifts)
      .where(
        and(
          eq(shifts.restaurantId, restaurant.id),
          eq(shifts.dayOfWeek, shiftDayOfWeek(date)),
          eq(shifts.isActive, true)
        )
      ),
    date,
  );

  if (dayShifts.length === 0) {
    const { error: message, code } = bookingError("RESTAURANT_CLOSED", lang);
    return Response.json({ slots: [], message, code });
  }

  // Tables, single or joined, that can take the party (online + area rules)
  const [allTables, allAreas] = await Promise.all([
    db.select().from(tables).where(eq(tables.restaurantId, restaurant.id)),
    db.select().from(areas).where(eq(areas.restaurantId, restaurant.id)),
  ]);
  const { single, joined } = onlineTableOptions(allTables, allAreas)(partySize);
  // A request of a large party needs seats, not one table (see reserve).
  const requestMode = isRequestMode(restaurant, partySize);
  const requestTables = requestMode ? filterOnlineTables(allTables, allAreas) : undefined;
  const requestSeats = (requestTables ?? []).reduce((sum, t) => sum + t.maxCapacity, 0);

  if (single.length + joined.length === 0 && requestSeats < partySize) {
    const { error: message, code } = bookingError("NO_TABLES_FOR_PARTY_SIZE", lang);
    return Response.json({ slots: [], message, code });
  }

  // Reservations that hold a table on this date: those of the day itself,
  // of the evening before (still seated after midnight) and of the next
  // morning (a late slot runs into it).
  const existingReservations = relativeToDate(
    await db
      .select()
      .from(reservations)
      .where(
        and(
          eq(reservations.restaurantId, restaurant.id),
          inArray(reservations.date, datesInReach(date)),
          inArray(reservations.status, [...HOLDING_STATUSES])
        )
      ),
    date,
  );

  // Published events that block tables and touch this day (or the next
  // morning, for slots that run past midnight)
  const dayStart = zonedMidnight(date);
  const dayEnd = zonedMidnight(addDaysStr(date, 2));
  const blockingEvents = await db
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
        lte(events.startsAt, dayEnd),
        gte(events.endsAt, dayStart),
      ),
    );

  const durationMinutes = turnoverMinutesFor(restaurant, partySize);
  const tableNow = rightNow(now);

  const daySlots = computeDaySlots({
    restaurant,
    dayShifts,
    date,
    partySize,
    tables: single,
    joined,
    reservations: existingReservations,
    eventBlocks: eventBlocksForDate(blockingEvents, date),
    requestTables,
    alsoBlocked: (table, slot, day) =>
      notFreeRightNow({
        table,
        date: day,
        slot,
        bufferMinutes: restaurant.bufferMinutes,
        turnoverMinutes: restaurant.defaultTurnoverMinutes,
        now: tableNow,
      }),
    now,
  });

  // What the page tells the guest: a restaurant that answers every booking
  // by hand takes a request too, whatever the size of the party (the
  // availability of /api/v1 says the same).
  const asRequest = requestMode || restaurant.confirmationMode === "request";
  const slots = daySlots.map((s) => ({
    time: s.time,
    available: s.available,
    requestMode: asRequest,
  }));

  return Response.json({ slots, durationMinutes });
}
