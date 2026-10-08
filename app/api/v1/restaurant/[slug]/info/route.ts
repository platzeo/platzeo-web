import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { restaurants, shifts } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { isPlausibleSlug, v1Json, v1RestaurantNotFound } from "@/lib/api-v1";
import { authorize } from "@/lib/permissions/authorize";
import { displayClock } from "@/lib/resource-slots";

const DAY_NAMES = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const ctx = await authorize("api.restaurants.read", { api: true });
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

  // Fetch active shifts for opening hours
  const restaurantShifts = await db
    .select()
    .from(shifts)
    .where(
      and(
        eq(shifts.restaurantId, restaurant.id),
        eq(shifts.isActive, true)
      )
    )
    .orderBy(shifts.dayOfWeek, shifts.startTime);

  // Build hours object: group by dayOfWeek, format as "HH:MM-HH:MM" strings
  const hours: Record<string, string> = {};
  for (const day of DAY_NAMES) {
    hours[day] = "Geschlossen";
  }

  // Group shifts by day
  const shiftsByDay = new Map<number, Array<{ startTime: string; endTime: string }>>();
  for (const shift of restaurantShifts) {
    if (!shiftsByDay.has(shift.dayOfWeek)) {
      shiftsByDay.set(shift.dayOfWeek, []);
    }
    shiftsByDay.get(shift.dayOfWeek)!.push({
      startTime: shift.startTime,
      endTime: shift.endTime,
    });
  }

  for (const [dayIndex, dayShifts] of shiftsByDay) {
    const dayName = DAY_NAMES[dayIndex];
    if (dayName) {
      // Format each shift range and join with ", " if multiple shifts in one day
      // A shift that runs past midnight is stored with an end like "25:00";
      // a website prints the time a clock shows, "01:00".
      const ranges = dayShifts.map((s) => `${displayClock(s.startTime)}\u2013${displayClock(s.endTime)}`);
      hours[dayName] = ranges.join(", ");
    }
  }

  return v1Json({
    name: restaurant.name,
    address: restaurant.address ?? "",
    phone: restaurant.phone ?? "",
    hours,
    cuisine: [], // No cuisine field in schema - return empty array
  });
}
