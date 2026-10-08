// Days on which a restaurant takes no online bookings (table
// restaurant_closures, migration 0050): a public holiday, the company
// holiday. The weekly opening hours could not express a single date.
//
// A closure only shuts online booking for its days. Reservations that exist
// stay as they are, and staff can still enter reservations by hand.

import { and, eq, gte, lte } from "drizzle-orm";
import { db } from "@/lib/db";
import { restaurantClosures } from "@/lib/db/schema";

export interface ClosureRange {
  /** YYYY-MM-DD, first closed day. */
  startDate: string;
  /** YYYY-MM-DD, last closed day (included). */
  endDate: string;
}

/** Is `date` (YYYY-MM-DD) inside one of the ranges? */
export function isClosedOn(closures: readonly ClosureRange[], date: string): boolean {
  return closures.some((c) => c.startDate <= date && date <= c.endDate);
}

/** Closures of a restaurant that touch [from, to] (YYYY-MM-DD, both included). */
export async function loadClosures(
  restaurantId: string,
  from: string,
  to: string,
): Promise<ClosureRange[]> {
  return db
    .select({ startDate: restaurantClosures.startDate, endDate: restaurantClosures.endDate })
    .from(restaurantClosures)
    .where(
      and(
        eq(restaurantClosures.restaurantId, restaurantId),
        lte(restaurantClosures.startDate, to),
        gte(restaurantClosures.endDate, from),
      ),
    );
}

export async function isRestaurantClosedOn(restaurantId: string, date: string): Promise<boolean> {
  return (await loadClosures(restaurantId, date, date)).length > 0;
}
