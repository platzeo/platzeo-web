import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  restaurants,
  shifts,
  tables,
  reservations,
  events,
} from "@/lib/db/schema";
import { eq, and, sql, gte, lte } from "drizzle-orm";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const searchParams = request.nextUrl.searchParams;
  const yearStr = searchParams.get("year");
  const monthStr = searchParams.get("month"); // 1-based
  const partySizeStr = searchParams.get("partySize");

  if (!yearStr || !monthStr || !partySizeStr) {
    return Response.json(
      { error: "year, month, and partySize query parameters are required" },
      { status: 400 }
    );
  }

  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10); // 1-based
  const partySize = parseInt(partySizeStr, 10);

  if (isNaN(year) || isNaN(month) || month < 1 || month > 12 || isNaN(partySize) || partySize < 1) {
    return Response.json({ error: "Invalid parameters" }, { status: 400 });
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

  if (partySize > restaurant.maxPartySize) {
    return Response.json({ error: "Party size exceeds maximum" }, { status: 400 });
  }

  // Fetch active shifts for this restaurant
  const allShifts = await db
    .select()
    .from(shifts)
    .where(
      and(
        eq(shifts.restaurantId, restaurant.id),
        eq(shifts.isActive, true)
      )
    );

  // Group shifts by day of week
  const shiftsByDay: Record<number, typeof allShifts> = {};
  for (const shift of allShifts) {
    if (!shiftsByDay[shift.dayOfWeek]) shiftsByDay[shift.dayOfWeek] = [];
    shiftsByDay[shift.dayOfWeek].push(shift);
  }

  // Fetch online-bookable tables that fit the party size
  const availableTables = await db
    .select()
    .from(tables)
    .where(
      and(
        eq(tables.restaurantId, restaurant.id),
        eq(tables.isOnlineBookable, true),
        sql`${tables.maxCapacity} >= ${partySize}`,
        sql`${tables.status} != 'maintenance'`
      )
    );

  if (availableTables.length === 0) {
    return Response.json({ availableDays: [] });
  }

  // Date range for the month
  const firstOfMonth = `${year}-${String(month).padStart(2, "0")}-01`;
  const daysInMonth = new Date(year, month, 0).getDate();
  const lastOfMonth = `${year}-${String(month).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`;

  // Fetch all non-cancelled reservations for this month
  const monthReservations = await db
    .select()
    .from(reservations)
    .where(
      and(
        eq(reservations.restaurantId, restaurant.id),
        sql`${reservations.date} >= ${firstOfMonth}`,
        sql`${reservations.date} <= ${lastOfMonth}`,
        sql`${reservations.status} NOT IN ('cancelled', 'no_show')`
      )
    );

  // Group reservations by date
  const reservationsByDate: Record<string, typeof monthReservations> = {};
  for (const res of monthReservations) {
    if (!reservationsByDate[res.date]) reservationsByDate[res.date] = [];
    reservationsByDate[res.date].push(res);
  }

  // Fetch published table-blocking events overlapping this month
  const monthStartDate = new Date(`${firstOfMonth}T00:00:00`);
  const monthEndDate = new Date(
    new Date(`${lastOfMonth}T00:00:00`).getTime() + 24 * 60 * 60 * 1000,
  );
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
        lte(events.startsAt, monthEndDate),
        gte(events.endsAt, monthStartDate),
      ),
    );

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const minDate = new Date(now.getTime() + restaurant.minAdvanceHours * 60 * 60 * 1000);
  const maxDate = new Date(today.getTime() + restaurant.maxAdvanceDays * 24 * 60 * 60 * 1000);

  const turnoverByPartySize = restaurant.turnoverByPartySize || {};
  const durationMinutes =
    turnoverByPartySize[String(partySize)] || restaurant.defaultTurnoverMinutes;
  const bufferMinutes = restaurant.bufferMinutes;
  const slotInterval = restaurant.slotIntervalMinutes;

  const availableDays: string[] = [];

  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const dateObj = new Date(year, month - 1, day);

    // Skip past dates and dates beyond max advance
    if (dateObj < today || dateObj > maxDate) continue;

    // Get day of week (0=Monday, 6=Sunday)
    const jsDay = dateObj.getDay();
    const dayOfWeek = jsDay === 0 ? 6 : jsDay - 1;

    const dayShifts = shiftsByDay[dayOfWeek];
    if (!dayShifts || dayShifts.length === 0) continue;

    const dayReservations = reservationsByDate[dateStr] || [];

    // Compute event blocks for this day in minutes-of-day
    const dayStartMs = dateObj.getTime();
    const dayEndMs = dayStartMs + 24 * 60 * 60 * 1000;
    const dayEventBlocks = blockingEvents
      .filter(
        (e) => e.startsAt.getTime() < dayEndMs && e.endsAt.getTime() > dayStartMs,
      )
      .map((e) => {
        const startMin = Math.max(
          0,
          Math.floor((e.startsAt.getTime() - dayStartMs) / 60000),
        );
        const endMin = Math.min(
          24 * 60,
          Math.ceil((e.endsAt.getTime() - dayStartMs) / 60000),
        );
        return {
          startMin,
          endMin,
          wholeHouse: e.blockWholeHouse,
          tableIds: new Set(e.blockedTableIds ?? []),
        };
      });

    // Check if at least one slot is available
    let hasAvailableSlot = false;

    for (const shift of dayShifts) {
      if (hasAvailableSlot) break;

      const [startH, startM] = shift.startTime.split(":").map(Number);
      const [endH, endM] = shift.endTime.split(":").map(Number);
      const shiftStartMinutes = startH * 60 + startM;
      const shiftEndMinutes = endH * 60 + endM;
      const lastBookableSlot = shiftEndMinutes - durationMinutes;

      for (
        let slotMinutes = shiftStartMinutes;
        slotMinutes <= lastBookableSlot;
        slotMinutes += slotInterval
      ) {
        // Check minAdvanceHours for today
        if (dateStr === now.toISOString().split("T")[0]) {
          const slotDate = new Date(dateObj);
          const slotH = Math.floor(slotMinutes / 60) % 24;
          const slotM = slotMinutes % 60;
          slotDate.setHours(slotH, slotM, 0, 0);
          if (slotDate < minDate) continue;
        }

        const slotStartMinutes = slotMinutes;
        const slotEndMinutes = slotMinutes + durationMinutes + bufferMinutes;

        const wholeHouseBlocked = dayEventBlocks.some(
          (b) =>
            b.wholeHouse &&
            slotStartMinutes < b.endMin &&
            slotEndMinutes > b.startMin,
        );
        if (wholeHouseBlocked) continue;

        const isAvailable = availableTables.some((table) => {
          const tableBlocked = dayEventBlocks.some(
            (b) =>
              b.tableIds.has(table.id) &&
              slotStartMinutes < b.endMin &&
              slotEndMinutes > b.startMin,
          );
          if (tableBlocked) return false;
          const hasConflict = dayReservations.some((res) => {
            const isDirectMatch = res.tableId === table.id;
            const combined = (res.combinedTableIds as string[] | null) || [];
            const isInCombo = combined.includes(table.id);
            if (!isDirectMatch && !isInCombo) return false;

            const [resH, resM] = res.time.split(":").map(Number);
            const resStart = resH * 60 + resM;
            const resEnd = resStart + res.durationMinutes + bufferMinutes;

            return slotStartMinutes < resEnd && slotEndMinutes > resStart;
          });
          return !hasConflict;
        });

        if (isAvailable) {
          hasAvailableSlot = true;
          break;
        }
      }
    }

    if (hasAvailableSlot) {
      availableDays.push(dateStr);
    }
  }

  return Response.json({ availableDays });
}
