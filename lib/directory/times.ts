/**
 * Free tables, for the directory. The same question as the booking page's
 * (`loadBookingDays`), so a time shown here can be booked there.
 */
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { checkDateBookable, checkPartySize, timeToMinutes } from "@/lib/availability";
import { loadBookingDays } from "@/lib/booking-days";
import { listedRestaurants } from "@/lib/directory/entries";

/** So many restaurants one request asks for: what fits on a screen. */
export const TIMES_AT_ONCE = 12;
const TIMES_PER_RESTAURANT = 4;

type Restaurant = typeof restaurants.$inferSelect;

/** The free start times of each date for a party. The caller has checked that the restaurant is listed. */
export async function freeTimes(
  restaurant: Restaurant,
  dates: readonly string[],
  partySize: number,
  now: Date = new Date(),
): Promise<Record<string, string[]>> {
  const free: Record<string, string[]> = Object.fromEntries(dates.map((date) => [date, []]));
  const open = dates.filter((date) => !checkDateBookable(restaurant, date, now)).sort();
  if (open.length === 0 || checkPartySize(restaurant, partySize)) return free;
  const days = await loadBookingDays(restaurant, open[0], open[open.length - 1], { now });
  for (const date of open) {
    free[date] = days.slots(date, partySize).flatMap((slot) => (slot.available ? [slot.time] : []));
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

/** By slug, for restaurants that are listed right now; the others are left out. */
export async function timesOf(
  slugs: readonly string[],
  { date, time, partySize }: { date: string; time: string; partySize: number },
  now: Date = new Date(),
): Promise<Record<string, string[]>> {
  const listed = await listedRestaurants(slugs.slice(0, TIMES_AT_ONCE), now);
  if (listed.length === 0) return {};
  const rows = await db.select().from(restaurants).where(inArray(restaurants.id, listed.map((e) => e.id)));
  const times = await Promise.all(
    rows.map(async (row) => [row.slug, nearestTimes((await freeTimes(row, [date], partySize, now))[date], time)] as const),
  );
  return Object.fromEntries(times);
}

export async function loadRestaurantRow(id: string): Promise<Restaurant | null> {
  const [row] = await db.select().from(restaurants).where(eq(restaurants.id, id)).limit(1);
  return row ?? null;
}
