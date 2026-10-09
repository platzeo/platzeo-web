/**
 * "Open requests": every pending reservation dated today or later. One
 * definition for the web admin (bell, dashboard figure, request filter) and
 * for the staff app (Start tile, tab badge, "Demnächst > Offen"), so the
 * numbers cannot disagree and none of them is counted in a list that was cut
 * after its first rows.
 *
 * Without `reservations.read_all` the answer stays inside the day plan.
 */
import { and, count, eq, gte, lte } from "drizzle-orm";
import { db } from "@/lib/db";
import { reservations } from "@/lib/db/schema";
import { todayStr } from "@/lib/dates";
import { reservationWindow } from "@/lib/permissions/day-plan";
import type { Permission } from "@/lib/permissions/catalogue";

type Caller = { restaurantId: string; can(permission: Permission): boolean };

/** The condition both the list (`?requests=open`) and the count use. */
export function openRequestsWhere(ctx: Caller, now: Date = new Date()) {
  const window = reservationWindow(ctx, now);
  return and(
    eq(reservations.restaurantId, ctx.restaurantId),
    eq(reservations.status, "pending"),
    gte(reservations.date, todayStr()),
    ...(window ? [gte(reservations.date, window.from), lte(reservations.date, window.to)] : []),
  );
}

/** How many requests wait for an answer, from today on. */
export async function countOpenRequests(ctx: Caller): Promise<number> {
  const [row] = await db.select({ n: count() }).from(reservations).where(openRequestsWhere(ctx));
  return row?.n ?? 0;
}
