import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { restaurants, shifts } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";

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
  // gets the same 404.
  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(and(eq(restaurants.id, ctx.restaurantId), eq(restaurants.slug, slug)))
    .limit(1);

  if (!restaurant) {
    return Response.json({ error: "Restaurant not found" }, { status: 404 });
  }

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
      const ranges = dayShifts.map((s) => {
        const start = s.startTime.slice(0, 5); // "HH:MM"
        const end = s.endTime.slice(0, 5);
        return `${start}\u2013${end}`;
      });
      hours[dayName] = ranges.join(", ");
    }
  }

  return Response.json({
    name: restaurant.name,
    address: restaurant.address ?? "",
    phone: restaurant.phone ?? "",
    hours,
    cuisine: [], // No cuisine field in schema - return empty array
  });
}
