/**
 * The guest of a reservation as the admin shows it: who is coming.
 *
 * With `guests.read` the stored row plus how often the guest was here before
 * today and when last. Without it the name and nothing else: allergies are
 * health data, and a no-show count is nobody's business at the till.
 */
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { reservations, type guests } from "@/lib/db/schema";
import { todayStr } from "@/lib/dates";
import { isSharedGuestEmail } from "@/lib/guest-placeholder";
import { guestOnReservation } from "@/lib/permissions/day-plan";
import type { RestaurantContext } from "@/lib/permissions/authorize";
import { withMailFlag } from "@/lib/reservation-guest-mail";

type Guest = typeof guests.$inferSelect;
type History = { visits: number; lastVisit: string | null };

const NONE: History = { visits: 0, lastVisit: null };

/** Visits before today by guest. */
export async function historiesOf(restaurantId: string, guestIds: string[]): Promise<Map<string, History>> {
  const ids = [...new Set(guestIds)];
  if (ids.length === 0) return new Map();
  const found = await db
    .select({
      guestId: reservations.guestId,
      visits: sql<number>`count(*)::int`,
      lastVisit: sql<string | null>`max(${reservations.date})::text`,
    })
    .from(reservations)
    .where(
      and(
        eq(reservations.restaurantId, restaurantId),
        inArray(reservations.guestId, ids),
        inArray(reservations.status, ["completed", "seated"]),
        lt(reservations.date, todayStr()),
      ),
    )
    .groupBy(reservations.guestId);
  return new Map(found.map(({ guestId, ...history }) => [guestId, history]));
}

/** The guests of a list, in one query: returns the function that shows one of them. */
export async function guestsShown(ctx: RestaurantContext, rows: (Guest | null)[]) {
  // All walk-ins share one row, which is nobody's history.
  const people = rows.flatMap((g) => (g && !isSharedGuestEmail(g.email) ? [g.id] : []));
  const histories = ctx.can("guests.read") ? await historiesOf(ctx.restaurantId, people) : null;
  return (guest: Guest | null) => {
    const shown = withMailFlag(guestOnReservation(ctx, guest), guest);
    return shown && guest && histories ? { ...shown, ...(histories.get(guest.id) ?? NONE) } : shown;
  };
}

export const guestShown = async (ctx: RestaurantContext, guest: Guest | null) => (await guestsShown(ctx, [guest]))(guest);
