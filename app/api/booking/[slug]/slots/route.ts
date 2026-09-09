import { type NextRequest } from "next/server";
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
  NOT_BOOKABLE_MESSAGES,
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

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const searchParams = request.nextUrl.searchParams;
  const date = searchParams.get("date");
  const partySizeStr = searchParams.get("partySize");

  if (!date || !partySizeStr) {
    return Response.json(
      { error: "date and partySize query parameters are required" },
      { status: 400 }
    );
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return Response.json({ error: "Invalid date" }, { status: 400 });
  }

  const partySize = parseInt(partySizeStr, 10);
  if (isNaN(partySize) || partySize < 1) {
    return Response.json({ error: "Invalid partySize" }, { status: 400 });
  }

  // Fetch restaurant
  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);

  if (!restaurant) {
    return Response.json({ error: "Restaurant not found" }, { status: 404 });
  }

  // Validate party size
  if (partySize > restaurant.maxPartySize) {
    return Response.json(
      { error: `Maximum party size is ${restaurant.maxPartySize}` },
      { status: 400 }
    );
  }

  const now = new Date();

  const closedReason = restaurantAcceptsBookings(restaurant, now);
  if (closedReason) {
    return Response.json({ slots: [], message: NOT_BOOKABLE_MESSAGES[closedReason] });
  }

  // Validate date range (restaurant timezone)
  const dateReason = checkDateBookable(restaurant, date, now);
  if (dateReason === "date_past") {
    return Response.json({ error: "Date is in the past" }, { status: 400 });
  }
  if (dateReason === "too_far_ahead") {
    return Response.json(
      { error: `Cannot book more than ${restaurant.maxAdvanceDays} days in advance` },
      { status: 400 }
    );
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
    return Response.json({ slots: [], message: "Restaurant is closed on this day" });
  }

  // Tables that can accommodate the party size (online + area rules)
  const [allTables, allAreas] = await Promise.all([
    db.select().from(tables).where(eq(tables.restaurantId, restaurant.id)),
    db.select().from(areas).where(eq(areas.restaurantId, restaurant.id)),
  ]);
  const availableTables = filterOnlineBookableTables(allTables, allAreas, partySize);

  if (availableTables.length === 0) {
    return Response.json({
      slots: [],
      message: "No tables available for this party size",
    });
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
