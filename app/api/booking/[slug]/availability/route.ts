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
import { eq, and, sql, gte, lte, inArray } from "drizzle-orm";
import { addDaysStr, zonedMidnight } from "@/lib/dates";
import {
  NOT_BOOKABLE_CODES,
  VISIT_REACH_DAYS,
  datesInReach,
  bookableDateRange,
  checkPartySize,
  computeDaySlots,
  eventBlocksForDate,
  onlineTableOptions,
  filterOnlineTables,
  hoursOfDay,
  isRequestMode,
  notBookableParams,
  relativeToDate,
  restaurantAcceptsBookings,
} from "@/lib/availability";
import { bookingError, bookingErrorResponse, requestedBookingLang, resolveBookingLang } from "@/lib/booking-errors";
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
  const yearStr = searchParams.get("year");
  const monthStr = searchParams.get("month"); // 1-based
  const partySizeStr = searchParams.get("partySize");

  if (!yearStr || !monthStr || !partySizeStr) {
    // year, month and partySize query parameters are required
    return bookingErrorResponse("MISSING_PARAMETERS", 400, requested ?? "de");
  }

  const whole = (v: string) => (/^\d{1,4}$/.test(v) ? parseInt(v, 10) : NaN);
  const year = whole(yearStr);
  const month = whole(monthStr); // 1-based
  const partySize = whole(partySizeStr);

  if (isNaN(year) || year < 2000 || isNaN(month) || month < 1 || month > 12) {
    return bookingErrorResponse("INVALID_PARAMETERS", 400, requested ?? "de");
  }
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

  const partyReason = checkPartySize(restaurant, partySize);
  if (partyReason) {
    return bookingErrorResponse(
      NOT_BOOKABLE_CODES[partyReason],
      400,
      lang,
      notBookableParams(partyReason, restaurant),
    );
  }

  const now = new Date();
  const gate = await loadBookingGate(restaurant, now);
  if (restaurantAcceptsBookings(restaurant, gate.table)) {
    // 200 with an empty list keeps older clients working; `bookingOpen`
    // tells the booking form to show the "not bookable online" panel. Why
    // booking is closed is never part of a guest-facing response.
    const { error: message, code } = bookingError("BOOKING_DISABLED", lang);
    return Response.json({ availableDays: [], bookingOpen: false, message, code });
  }

  // Date range for the month
  const firstOfMonth = `${year}-${String(month).padStart(2, "0")}-01`;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lastOfMonth = `${year}-${String(month).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`;

  // The hours of the month, and the tables, single or joined, that can take
  // the party (online + area rules).
  const [opening, allTables, allAreas] = await Promise.all([
    loadOpening(restaurant, firstOfMonth, lastOfMonth),
    db.select().from(tables).where(eq(tables.restaurantId, restaurant.id)),
    db.select().from(areas).where(eq(areas.restaurantId, restaurant.id)),
  ]);
  const { single, joined } = onlineTableOptions(allTables, allAreas)(partySize);
  // A request of a large party needs seats, not one table (see reserve).
  const requestTables = isRequestMode(restaurant, partySize)
    ? filterOnlineTables(allTables, allAreas)
    : undefined;
  const requestSeats = (requestTables ?? []).reduce((sum, t) => sum + t.maxCapacity, 0);

  if (single.length + joined.length === 0 && requestSeats < partySize) {
    return Response.json({ availableDays: [] });
  }

  // Fetch all non-cancelled reservations for this month, and for the day
  // before and after it: a party of the last evening of the month before is
  // still seated on the 1st after midnight.
  const monthReservations = await db
    .select()
    .from(reservations)
    .where(
      and(
        eq(reservations.restaurantId, restaurant.id),
        sql`${reservations.date} >= ${addDaysStr(firstOfMonth, -VISIT_REACH_DAYS)}`,
        sql`${reservations.date} <= ${addDaysStr(lastOfMonth, VISIT_REACH_DAYS)}`,
        inArray(reservations.status, [...HOLDING_STATUSES])
      )
    );

  // Group reservations by date
  const reservationsByDate: Record<string, typeof monthReservations> = {};
  for (const res of monthReservations) {
    if (!reservationsByDate[res.date]) reservationsByDate[res.date] = [];
    reservationsByDate[res.date].push(res);
  }

  // Published table-blocking events overlapping this month (+1 day so an
  // event early on the 1st of next month can block a late slot on the last).
  const monthStartDate = zonedMidnight(firstOfMonth);
  const monthEndDate = zonedMidnight(addDaysStr(lastOfMonth, 2));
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
        lte(events.startsAt, monthEndDate),
        gte(events.endsAt, monthStartDate),
      ),
    );

  const { today, maxDate } = bookableDateRange(restaurant, now);
  const tableNow = rightNow(now);
  const availableDays: string[] = [];
  // Closed on a public holiday: the calendar says which one.
  const closedHolidays: { date: string; holiday: string }[] = [];

  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

    // Skip past dates and dates beyond max advance
    if (dateStr < today || dateStr > maxDate) continue;

    const { shifts: dayShifts, exception } = hoursOfDay(opening, dateStr);
    if (dayShifts.length === 0) {
      if (exception?.holiday) closedHolidays.push({ date: dateStr, holiday: exception.holiday });
      continue;
    }

    const daySlots = computeDaySlots({
      restaurant,
      dayShifts,
      date: dateStr,
      partySize,
      tables: single,
      joined,
      reservations: relativeToDate(
        datesInReach(dateStr).flatMap((d) => reservationsByDate[d] || []),
        dateStr,
      ),
      eventBlocks: eventBlocksForDate(blockingEvents, dateStr),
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

    if (daySlots.some((s) => s.available)) {
      availableDays.push(dateStr);
    }
  }

  return Response.json({ availableDays, closedHolidays });
}
