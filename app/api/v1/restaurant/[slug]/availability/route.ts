import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  restaurants,
  shifts,
  tables,
  reservations,
  userRestaurants,
} from "@/lib/db/schema";
import { eq, and, sql } from "drizzle-orm";
import { authenticateV1 } from "../../../_auth";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const authResult = await authenticateV1(request);
  if (authResult instanceof Response) return authResult;

  const { userId } = authResult;
  const { slug } = await params;

  // Parse count query param
  const searchParams = request.nextUrl.searchParams;
  const countParam = searchParams.get("count");
  let count = 3;
  if (countParam) {
    const parsed = parseInt(countParam, 10);
    if (!isNaN(parsed) && parsed >= 1) {
      count = Math.min(parsed, 10);
    }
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

  // Verify user has access
  const [access] = await db
    .select()
    .from(userRestaurants)
    .where(
      and(
        eq(userRestaurants.userId, userId),
        eq(userRestaurants.restaurantId, restaurant.id)
      )
    )
    .limit(1);

  if (!access) {
    return Response.json(
      { error: "You do not have access to this restaurant" },
      { status: 403 }
    );
  }

  const partySize = 2; // default party size for availability check
  const bufferMinutes = restaurant.bufferMinutes;
  const slotInterval = restaurant.slotIntervalMinutes;
  const turnoverByPartySize = restaurant.turnoverByPartySize || {};
  const durationMinutes =
    turnoverByPartySize[String(partySize)] ||
    restaurant.defaultTurnoverMinutes;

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
    return Response.json({ slots: [] });
  }

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const minDate = new Date(
    now.getTime() + restaurant.minAdvanceHours * 60 * 60 * 1000
  );

  const resultSlots: Array<{ date: string; time: string; maxGuests: number }> = [];

  // Iterate through the next 7 days
  for (let dayOffset = 0; dayOffset < 7 && resultSlots.length < count; dayOffset++) {
    const checkDate = new Date(today);
    checkDate.setDate(checkDate.getDate() + dayOffset);

    const dateStr = checkDate.toISOString().split("T")[0]; // YYYY-MM-DD

    // Get day of week (0=Monday, 6=Sunday) matching schema
    const jsDay = checkDate.getDay(); // 0=Sunday, 1=Monday...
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

    if (dayShifts.length === 0) continue;

    // Fetch existing reservations for this date (non-cancelled)
    const existingReservations = await db
      .select()
      .from(reservations)
      .where(
        and(
          eq(reservations.restaurantId, restaurant.id),
          eq(reservations.date, dateStr),
          sql`${reservations.status} NOT IN ('cancelled', 'no_show')`
        )
      );

    // Generate slots for each shift
    for (const shift of dayShifts) {
      if (resultSlots.length >= count) break;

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
        if (resultSlots.length >= count) break;

        const slotH = Math.floor(slotMinutes / 60) % 24;
        const slotM = slotMinutes % 60;
        const slotTime = `${String(slotH).padStart(2, "0")}:${String(slotM).padStart(2, "0")}`;

        // Check minAdvanceHours for today
        if (dateStr === now.toISOString().split("T")[0]) {
          const slotDate = new Date(checkDate);
          slotDate.setHours(slotH, slotM, 0, 0);
          if (slotDate < minDate) {
            continue;
          }
        }

        // Check which tables are free for this slot and find the largest
        const slotStartMinutes = slotMinutes;
        const slotEndMinutes = slotMinutes + durationMinutes + bufferMinutes;

        let maxGuestsAtSlot = 0;
        let slotHasAvailability = false;

        for (const table of availableTables) {
          const hasConflict = existingReservations.some((res) => {
            const isDirectMatch = res.tableId === table.id;
            const combined = (res.combinedTableIds as string[] | null) || [];
            const isInCombo = combined.includes(table.id);
            if (!isDirectMatch && !isInCombo) return false;

            const [resH, resM] = res.time.split(":").map(Number);
            const resStart = resH * 60 + resM;
            const resEnd = resStart + res.durationMinutes + bufferMinutes;

            return slotStartMinutes < resEnd && slotEndMinutes > resStart;
          });

          if (!hasConflict) {
            slotHasAvailability = true;
            if (table.maxCapacity > maxGuestsAtSlot) {
              maxGuestsAtSlot = table.maxCapacity;
            }
          }
        }

        if (slotHasAvailability) {
          resultSlots.push({
            date: dateStr,
            time: slotTime,
            maxGuests: maxGuestsAtSlot,
          });
        }
      }
    }
  }

  return Response.json({ slots: resultSlots });
}
