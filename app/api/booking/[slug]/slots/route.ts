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
  const date = searchParams.get("date");
  const partySizeStr = searchParams.get("partySize");

  if (!date || !partySizeStr) {
    return Response.json(
      { error: "date and partySize query parameters are required" },
      { status: 400 }
    );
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

  // Validate date range
  const requestDate = new Date(date + "T00:00:00");
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  const minDate = new Date(
    now.getTime() + restaurant.minAdvanceHours * 60 * 60 * 1000
  );
  const maxDate = new Date(
    today.getTime() + restaurant.maxAdvanceDays * 24 * 60 * 60 * 1000
  );

  if (requestDate < today) {
    return Response.json({ error: "Date is in the past" }, { status: 400 });
  }

  if (requestDate > maxDate) {
    return Response.json(
      { error: `Cannot book more than ${restaurant.maxAdvanceDays} days in advance` },
      { status: 400 }
    );
  }

  // Get day of week (0=Monday, 6=Sunday) matching our schema
  const jsDay = requestDate.getDay(); // 0=Sunday, 1=Monday...
  const dayOfWeek = jsDay === 0 ? 6 : jsDay - 1;

  // Fetch shifts for this day
  const dayShifts = await db
    .select()
    .from(shifts)
    .where(
      and(
        eq(shifts.restaurantId, restaurant.id),
        eq(shifts.dayOfWeek, dayOfWeek),
        eq(shifts.isActive, true)
      )
    )
    .orderBy(shifts.startTime);

  if (dayShifts.length === 0) {
    return Response.json({ slots: [], message: "Restaurant is closed on this day" });
  }

  // Fetch tables that can accommodate the party size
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

  // Fetch published events that block tables and overlap this day
  const dayStart = new Date(date + "T00:00:00");
  const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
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

  // Convert event timestamps to minute-of-day on the requested date for overlap checks.
  const eventBlocks = blockingEvents.map((e) => {
    const startMs = e.startsAt.getTime();
    const endMs = e.endsAt.getTime();
    const dayStartMs = dayStart.getTime();
    const startMin = Math.max(0, Math.floor((startMs - dayStartMs) / 60000));
    const endMin = Math.min(24 * 60, Math.ceil((endMs - dayStartMs) / 60000));
    return {
      startMin,
      endMin,
      wholeHouse: e.blockWholeHouse,
      tableIds: new Set(e.blockedTableIds ?? []),
    };
  });

  // Determine turnover duration
  const turnoverByPartySize = restaurant.turnoverByPartySize || {};
  const durationMinutes =
    turnoverByPartySize[String(partySize)] ||
    restaurant.defaultTurnoverMinutes;
  const bufferMinutes = restaurant.bufferMinutes;
  const slotInterval = restaurant.slotIntervalMinutes;

  // Determine if request mode
  const isRequestMode =
    restaurant.requestModeAbovePartySize != null &&
    partySize > restaurant.requestModeAbovePartySize;

  // Generate time slots
  const slots: Array<{
    time: string;
    available: boolean;
    requestMode: boolean;
  }> = [];

  for (const shift of dayShifts) {
    const [startH, startM] = shift.startTime.split(":").map(Number);
    const [endH, endM] = shift.endTime.split(":").map(Number);
    const shiftStartMinutes = startH * 60 + startM;
    const shiftEndMinutes = endH * 60 + endM;

    // Generate slots at slotInterval increments
    // Last bookable slot: must finish (duration) before shift ends
    const lastBookableSlot = shiftEndMinutes - durationMinutes;

    for (
      let slotMinutes = shiftStartMinutes;
      slotMinutes <= lastBookableSlot;
      slotMinutes += slotInterval
    ) {
      const slotH = Math.floor(slotMinutes / 60) % 24;
      const slotM = slotMinutes % 60;
      const slotTime = `${String(slotH).padStart(2, "0")}:${String(slotM).padStart(2, "0")}`;

      // Check minAdvanceHours for today
      if (date === now.toISOString().split("T")[0]) {
        const slotDate = new Date(requestDate);
        slotDate.setHours(slotH, slotM, 0, 0);
        if (slotDate < minDate) {
          continue; // skip past slots
        }
      }

      // Check if any table is free for this slot
      const slotStartMinutes = slotMinutes;
      const slotEndMinutes = slotMinutes + durationMinutes + bufferMinutes;

      // If a "whole house" block overlaps this slot, no table is bookable.
      const blockedByEvent = eventBlocks.some(
        (b) =>
          b.wholeHouse &&
          slotStartMinutes < b.endMin &&
          slotEndMinutes > b.startMin,
      );
      if (blockedByEvent) {
        slots.push({ time: slotTime, available: false, requestMode: isRequestMode });
        continue;
      }

      const isAvailable = availableTables.some((table) => {
        // Tables specifically blocked by an overlapping event are unavailable.
        const tableBlocked = eventBlocks.some(
          (b) =>
            b.tableIds.has(table.id) &&
            slotStartMinutes < b.endMin &&
            slotEndMinutes > b.startMin,
        );
        if (tableBlocked) return false;
        // Check if this table has a conflicting reservation
        // (direct assignment or as part of a table combination)
        const hasConflict = existingReservations.some((res) => {
          const isDirectMatch = res.tableId === table.id;
          const combined = (res.combinedTableIds as string[] | null) || [];
          const isInCombo = combined.includes(table.id);
          if (!isDirectMatch && !isInCombo) return false;

          const [resH, resM] = res.time.split(":").map(Number);
          const resStart = resH * 60 + resM;
          const resEnd = resStart + res.durationMinutes + bufferMinutes;

          // Overlap check
          return slotStartMinutes < resEnd && slotEndMinutes > resStart;
        });
        return !hasConflict;
      });

      slots.push({
        time: slotTime,
        available: isAvailable,
        requestMode: isRequestMode,
      });
    }
  }

  return Response.json({ slots, durationMinutes });
}
