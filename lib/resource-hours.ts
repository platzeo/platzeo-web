/**
 * When an activity (resource) can be booked on a day.
 *
 * The public slots route lists the start times, the book route accepts a
 * booking. Both ask here, so a guest can only book what the page offered:
 * not on a day the restaurant has closed, not outside the opening hours and
 * not off the slot grid.
 */
import { and, eq } from "drizzle-orm";
import { isRestaurantClosedOn } from "@/lib/closures";
import { db } from "@/lib/db";
import { resourceOpeningHours, shifts, type resources } from "@/lib/db/schema";
import {
  getShiftsForDate,
  mergeResourceWindows,
  resourceStartMinutes,
  shiftDayOfWeek,
  timeToMinutes,
  type ResourceWindow,
} from "@/lib/availability";
import { dateStrInTz, minuteOfDayInTz } from "@/lib/dates";

type ResourceHoursConfig = Pick<
  typeof resources.$inferSelect,
  "id" | "restaurantId" | "useRestaurantHours" | "slotIntervalMinutes"
>;

export interface ResourceDay {
  /** The restaurant has closed this day and the activity follows its hours. */
  closedDay: boolean;
  /** Opening windows of the day, merged; empty when the activity is closed. */
  windows: ResourceWindow[];
}

/** Opening windows of an activity on `date` (YYYY-MM-DD, restaurant time). */
export async function loadResourceDay(resource: ResourceHoursConfig, date: string): Promise<ResourceDay> {
  const dayOfWeek = shiftDayOfWeek(date);
  if (resource.useRestaurantHours) {
    // Follows the restaurant's hours, so also the days it has closed.
    if (await isRestaurantClosedOn(resource.restaurantId, date)) {
      return { closedDay: true, windows: [] };
    }
    const dayShifts = getShiftsForDate(
      await db
        .select()
        .from(shifts)
        .where(
          and(
            eq(shifts.restaurantId, resource.restaurantId),
            eq(shifts.dayOfWeek, dayOfWeek),
            eq(shifts.isActive, true),
          ),
        ),
      date,
    );
    return {
      closedDay: false,
      windows: mergeResourceWindows(
        dayShifts.map((s) => ({ startMin: timeToMinutes(s.startTime), endMin: timeToMinutes(s.endTime) })),
      ),
    };
  }
  const dayHours = await db
    .select()
    .from(resourceOpeningHours)
    .where(
      and(
        eq(resourceOpeningHours.resourceId, resource.id),
        eq(resourceOpeningHours.dayOfWeek, dayOfWeek),
        eq(resourceOpeningHours.isActive, true),
      ),
    );
  return {
    closedDay: false,
    windows: mergeResourceWindows(
      dayHours.map((s) => ({ startMin: timeToMinutes(s.startTime), endMin: timeToMinutes(s.endTime) })),
    ),
  };
}

export type ResourceTimeProblem = "closed" | "outside_hours";

/**
 * Would the slots route have offered a booking from `startsAt` for
 * `durationMinutes`? `closed`: nothing is offered that day. `outside_hours`:
 * the day is open, but not from this minute or not for this long.
 */
export async function resourceTimeProblem(
  resource: ResourceHoursConfig,
  startsAt: Date,
  durationMinutes: number,
): Promise<ResourceTimeProblem | null> {
  // To the minute: a start with seconds is on no grid.
  if (startsAt.getTime() % 60_000 !== 0) return "outside_hours";
  const day = await loadResourceDay(resource, dateStrInTz(startsAt));
  if (day.closedDay || day.windows.length === 0) return "closed";
  const starts = resourceStartMinutes(day.windows, durationMinutes, resource.slotIntervalMinutes);
  return starts.includes(minuteOfDayInTz(startsAt)) ? null : "outside_hours";
}
