import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { restaurants, shifts } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { isPlausibleSlug, v1Error, v1Json, v1RestaurantNotFound } from "@/lib/api-v1";
import { authorize } from "@/lib/permissions/authorize";
import { displayClock } from "@/lib/resource-slots";
import { resolveBookingLang, type BookingLang } from "@/lib/booking-errors";

const DAY_NAMES = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;

/** What a day without an active shift says, per language. */
const CLOSED: Record<BookingLang, string> = { de: "Geschlossen", en: "Closed" };

/**
 * GET /api/v1/restaurant/[slug]/info?lang=de|en
 *
 * Name, address, phone and opening hours. `lang` sets the language of the
 * words the answer carries (a closed day is "Geschlossen" or "Closed");
 * without it they are in the restaurant's booking language. Any other
 * value is refused with 400, as the other v1 parameters are.
 *
 * `cuisine` is always an empty list: the restaurant has no field for it. The
 * key stays for plugins that read it (WordPress plugin 1.3.1 and older).
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const ctx = await authorize("api.restaurants.read", { api: true });
  if (ctx instanceof Response) return ctx;

  const { slug } = await params;

  const langParam = request.nextUrl.searchParams.getAll("lang");
  if (langParam.length > 1 || (langParam.length === 1 && langParam[0] !== "de" && langParam[0] !== "en")) {
    return v1Error(400, "INVALID_PARAMETER", "Der Parameter lang muss de oder en sein.", { parameter: "lang", allowed: ["de", "en"] });
  }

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

  const lang: BookingLang = langParam.length === 1 ? (langParam[0] as BookingLang) : resolveBookingLang(restaurant.bookingLanguage);

  // Build hours object: group by dayOfWeek, format as "HH:MM-HH:MM" strings
  const hours: Record<string, string> = {};
  for (const day of DAY_NAMES) {
    hours[day] = CLOSED[lang];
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
    // Kept, always empty, for plugins that read it (see above).
    cuisine: [],
  });
}
