// Loads what decides the hours of a restaurant's days: the weekly opening
// hours, the entries for single days (table restaurant_closures) and whose
// public holidays apply. lib/opening-hours.ts says what follows from them.
//
// An entry only changes what can be booked online on its days. Reservations
// that exist stay as they are, and staff can still enter reservations by hand.

import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { restaurantClosures, restaurants, shifts } from "@/lib/db/schema";
import { stateOfRestaurant, type RestaurantPlace } from "@/lib/federal-state";
import { hoursOfDay, type DayHours, type Opening } from "@/lib/opening-hours";

type ShiftRow = typeof shifts.$inferSelect;

/**
 * The opening of a restaurant, good for `hoursOfDay` on every date in
 * [from, to] (YYYY-MM-DD, both included).
 */
export async function loadOpening(
  restaurant: { id: string } & RestaurantPlace,
  from: string,
  to: string = from,
): Promise<Opening<ShiftRow>> {
  return (await loadOpenings([restaurant], from, to)).get(restaurant.id)!;
}

/** The same for several restaurants, in as many queries as for one. By id. */
export async function loadOpenings(
  places: readonly ({ id: string } & RestaurantPlace)[],
  from: string,
  to: string,
): Promise<Map<string, Opening<ShiftRow>>> {
  const ids = places.map((place) => place.id);
  const [shiftRows, specialDays] = await Promise.all([
    db
      .select()
      .from(shifts)
      .where(and(inArray(shifts.restaurantId, ids), eq(shifts.isActive, true))),
    db
      .select({
        restaurantId: restaurantClosures.restaurantId,
        id: restaurantClosures.id,
        startDate: restaurantClosures.startDate,
        endDate: restaurantClosures.endDate,
        hours: restaurantClosures.hours,
        note: restaurantClosures.note,
      })
      .from(restaurantClosures)
      .where(
        and(
          inArray(restaurantClosures.restaurantId, ids),
          lte(restaurantClosures.startDate, to),
          gte(restaurantClosures.endDate, from),
        ),
      )
      // The order of `compareSpecialDays`: the entry that counts comes first.
      .orderBy(
        sql`${restaurantClosures.endDate} - ${restaurantClosures.startDate}`,
        sql`${restaurantClosures.hours} is not null`,
        restaurantClosures.startDate,
        restaurantClosures.id,
      ),
  ]);
  return new Map(
    places.map((place) => [
      place.id,
      {
        shifts: shiftRows.filter((shift) => shift.restaurantId === place.id),
        specialDays: specialDays.flatMap(({ restaurantId, ...day }) => (restaurantId === place.id ? [day] : [])),
        state: stateOfRestaurant(place),
      },
    ]),
  );
}

/** The hours of one date by the id of the restaurant, null when there is no such restaurant. */
export async function loadHoursOfDay(restaurantId: string, date: string): Promise<DayHours | null> {
  const [restaurant] = await db
    .select({
      id: restaurants.id,
      federalState: restaurants.federalState,
      address: restaurants.address,
      city: restaurants.city,
      country: restaurants.country,
    })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);
  return restaurant ? hoursOfDay(await loadOpening(restaurant, date), date) : null;
}
