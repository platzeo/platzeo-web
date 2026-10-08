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
import { eq, and, sql, gte, lte } from "drizzle-orm";
import { addDaysStr, zonedMidnight } from "@/lib/dates";
import {
  NOT_BOOKABLE_CODES,
  checkDateBookable,
  computeDaySlots,
  eventBlocksForDate,
  filterOnlineBookableTables,
  getShiftsForDate,
  isRequestMode,
  restaurantAcceptsBookings,
  shiftDayOfWeek,
  turnoverMinutesFor,
} from "@/lib/availability";
import {
  bookingError,
  bookingErrorResponse,
  resolveBookingLang,
} from "@/lib/booking-errors";
import { loadBookingGate } from "@/lib/billing/gate";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const searchParams = request.nextUrl.searchParams;
  const date = searchParams.get("date");
  const partySizeStr = searchParams.get("partySize");

  if (!date || !partySizeStr) {
    // date and partySize query parameters are required
    return bookingErrorResponse("MISSING_PARAMETERS", 400, "de");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return bookingErrorResponse("INVALID_DATE", 400, "de");
  }

  const partySize = parseInt(partySizeStr, 10);
  if (isNaN(partySize) || partySize < 1) {
    return bookingErrorResponse("INVALID_PARTY_SIZE", 400, "de");
  }

  // Fetch restaurant
  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);

  if (!restaurant) {
    return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, "de");
  }
  const lang = resolveBookingLang(restaurant.bookingLanguage);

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

  // Tables that can accommodate the party size (online + area rules)
  const [allTables, allAreas] = await Promise.all([
    db.select().from(tables).where(eq(tables.restaurantId, restaurant.id)),
    db.select().from(areas).where(eq(areas.restaurantId, restaurant.id)),
  ]);
  const availableTables = filterOnlineBookableTables(allTables, allAreas, partySize);

  if (availableTables.length === 0) {
    const { error: message, code } = bookingError("NO_TABLES_FOR_PARTY_SIZE", lang);
    return Response.json({ slots: [], message, code });
  }

  // Fetch existing reservations for this date (non-cancelled)
  const existingReservations = await db
    .select()
    .from(reservations)
    .where(
      and(
        eq(reservations.restaurantId, restaurant.id),
        eq(reservations.date, date),
        sql`${reservations.status} NOT IN ('cancelled', 'no_show')`
      )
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
        eq(events.published, true),
        eq(events.blockEnabled, true),
        lte(events.startsAt, dayEnd),
        gte(events.endsAt, dayStart),
      ),
    );

  const durationMinutes = turnoverMinutesFor(restaurant, partySize);
  const requestMode = isRequestMode(restaurant, partySize);

  const daySlots = computeDaySlots({
    restaurant,
    dayShifts,
    date,
    partySize,
    tables: availableTables,
    reservations: existingReservations,
    eventBlocks: eventBlocksForDate(blockingEvents, date),
    now,
  });

  const slots = daySlots.map((s) => ({
    time: s.time,
    available: s.available,
    requestMode,
  }));

  return Response.json({ slots, durationMinutes });
}
