/**
 * The warnings of the staff form (lib/staff-entry-warnings.ts) for a
 * reservation that was just stored, for callers without that form: the MCP
 * tools hand them to the assistant with the answer.
 */
import { and, eq, inArray, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import { reservations, restaurants } from "@/lib/db/schema";
import { datesInReach, hoursOfDay, relativeToDate, startLimitAt, timeToMinutes } from "@/lib/availability";
import { loadOpening } from "@/lib/closures";
import { addDaysStr } from "@/lib/dates";
import { entryWarnings } from "@/lib/staff-entry-warnings";
import { HOLDING_STATUSES } from "@/lib/table-state";

export async function loadEntryWarnings(
  restaurantId: string,
  /** `id`: the stored reservation, which is not counted twice. */
  entry: { id: string; date: string; time: string; partySize: number },
): Promise<string[]> {
  const [[restaurant], opening, around] = await Promise.all([
    db
      .select({
        slotIntervalMinutes: restaurants.slotIntervalMinutes,
        minPartySize: restaurants.minPartySize,
        sameDayCutoff: restaurants.sameDayCutoff,
      })
      .from(restaurants)
      .where(eq(restaurants.id, restaurantId))
      .limit(1),
    // From the evening before: its hours may run past midnight.
    loadOpening({ id: restaurantId }, addDaysStr(entry.date, -1), entry.date),
    db
      .select({
        date: reservations.date,
        tableId: reservations.tableId,
        combinedTableIds: reservations.combinedTableIds,
        time: reservations.time,
        durationMinutes: reservations.durationMinutes,
        partySize: reservations.partySize,
      })
      .from(reservations)
      .where(
        and(
          eq(reservations.restaurantId, restaurantId),
          inArray(reservations.date, datesInReach(entry.date)),
          inArray(reservations.status, [...HOLDING_STATUSES]),
          ne(reservations.id, entry.id),
        ),
      ),
  ]);
  if (!restaurant) return [];
  return entryWarnings({
    date: entry.date,
    time: entry.time,
    shifts: [...opening.shifts],
    closures: opening.specialDays,
    limits: {
      partySize: entry.partySize,
      minPartySize: restaurant.minPartySize,
      sameDayCutoff: restaurant.sameDayCutoff,
      startLimit: startLimitAt(
        hoursOfDay(opening, entry.date).shifts,
        timeToMinutes(entry.time),
        relativeToDate(around, entry.date),
        restaurant.slotIntervalMinutes,
      ),
    },
  });
}
