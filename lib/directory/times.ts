/**
 * Free tables, for the directory. The same question as the booking page's
 * (`loadBookingDays`), so a time shown here can be booked there.
 */
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { checkDateBookable, checkPartySize, isRequestMode, timeToMinutes } from "@/lib/availability";
import { loadBookingDays } from "@/lib/booking-days";
import { loadOpenings } from "@/lib/closures";
import { addDaysStr } from "@/lib/dates";
import { listedRestaurants, type DirectoryEntry } from "@/lib/directory/entries";
import { clientIp } from "@/lib/security";

/** So many restaurants one request asks for: what fits on a screen. */
export const TIMES_AT_ONCE = 12;
const TIMES_PER_RESTAURANT = 4;
/** So many are worked out side by side: each holds one connection of the pool. */
const SIDE_BY_SIDE = 3;
/** Nothing free: so many days more are looked at. They come with the same queries. */
const DAYS_MORE = 2;
/** Restaurants an address may ask for in a minute. Somebody who scrolls through a long list stays below. */
const RESTAURANTS_PER_MINUTE = 300;

type Restaurant = typeof restaurants.$inferSelect;
type Opening = NonNullable<Parameters<typeof loadBookingDays>[3]>["opening"];

/** The one limit of the search and of the restaurants' pages; it counts restaurants, not requests. */
export const timesAllowed = async (request: Parameters<typeof clientIp>[0], count: number): Promise<boolean> =>
  (await rateLimitDb(`directory:ip:${clientIp(request)}`, RESTAURANTS_PER_MINUTE, 60_000, count)).ok;

/** The restaurant answers such a booking by hand (the same rule as the booking page's slots). */
export const onRequest = (
  restaurant: Pick<DirectoryEntry, "confirmationMode" | "requestModeAbovePartySize">,
  partySize: number,
): boolean => isRequestMode(restaurant, partySize) || restaurant.confirmationMode === "request";

/** Days that follow each other, together; a day further away is one of its own. */
function stretches(dates: readonly string[]): string[][] {
  const out: string[][] = [];
  for (const date of [...dates].sort()) {
    const last = out[out.length - 1];
    if (last && addDaysStr(last[last.length - 1], 1) === date) last.push(date);
    else out.push([date]);
  }
  return out;
}

/**
 * The free start times of each date for a party. The days between two dates
 * are not read. The caller has checked that the restaurant is listed.
 */
export async function freeTimes(
  restaurant: Restaurant,
  dates: readonly string[],
  partySize: number,
  now: Date = new Date(),
  opening?: Opening,
): Promise<Record<string, string[]>> {
  const free: Record<string, string[]> = Object.fromEntries(dates.map((date) => [date, []]));
  if (checkPartySize(restaurant, partySize)) return free;
  for (const stretch of stretches(dates.filter((date) => !checkDateBookable(restaurant, date, now)))) {
    const days = await loadBookingDays(restaurant, stretch[0], stretch[stretch.length - 1], { now, opening });
    for (const date of stretch) {
      free[date] = days.slots(date, partySize).flatMap((slot) => (slot.available ? [slot.time] : []));
    }
  }
  return free;
}

/** The few times closest to the wanted one, in the order of the day. */
export function nearestTimes(times: readonly string[], wanted: string, count = TIMES_PER_RESTAURANT): string[] {
  const at = timeToMinutes(wanted);
  return [...times]
    .sort((a, b) => Math.abs(timeToMinutes(a) - at) - Math.abs(timeToMinutes(b) - at) || a.localeCompare(b))
    .slice(0, count)
    .sort();
}

/** `date` is the wanted day, or a later one when nothing is free on it. */
export interface NearestTimes {
  date: string;
  times: string[];
}

/** By slug, for restaurants that are listed right now; the others are left out. */
export async function timesOf(
  slugs: readonly string[],
  { date, time, partySize }: { date: string; time: string; partySize: number },
  now: Date = new Date(),
): Promise<Record<string, NearestTimes>> {
  const listed = await listedRestaurants(slugs.slice(0, TIMES_AT_ONCE), now);
  if (listed.length === 0) return {};
  const rows = await db.select().from(restaurants).where(inArray(restaurants.id, listed.map((e) => e.id)));
  const dates = Array.from({ length: DAYS_MORE + 1 }, (_, i) => addDaysStr(date, i));
  const openings = await loadOpenings(rows, date, dates[DAYS_MORE]);
  const found: Record<string, NearestTimes> = {};
  for (let i = 0; i < rows.length; i += SIDE_BY_SIDE) {
    await Promise.all(
      rows.slice(i, i + SIDE_BY_SIDE).map(async (row) => {
        const free = await freeTimes(row, dates, partySize, now, openings.get(row.id));
        const day = dates.find((d) => free[d].length > 0) ?? date;
        found[row.slug] = { date: day, times: nearestTimes(free[day], time) };
      }),
    );
  }
  return found;
}

export async function loadRestaurantRow(id: string): Promise<Restaurant | null> {
  const [row] = await db.select().from(restaurants).where(eq(restaurants.id, id)).limit(1);
  return row ?? null;
}
