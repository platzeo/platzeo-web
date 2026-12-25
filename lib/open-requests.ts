/**
 * "Open requests": every pending reservation dated today or later, without
 * those whose guest is still paying (nobody can answer them). One
 * definition for the web admin (bell, dashboard figure, request filter) and
 * for the staff app (Start tile, tab badge, "Demnächst > Offen"), so the
 * numbers cannot disagree and none of them is counted in a list that was cut
 * after its first rows.
 *
 * Without `reservations.read_all` the answer stays inside the day plan.
 */
import { and, count, eq, exists, gte, isNull, lte, ne, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { reservationChangeRequests, reservations } from "@/lib/db/schema";
import { todayStr } from "@/lib/dates";
import { reservationWindow } from "@/lib/permissions/day-plan";
import type { Permission } from "@/lib/permissions/catalogue";

type Caller = { restaurantId: string; can(permission: Permission): boolean };

/**
 * The condition both the list (`?requests=open`) and the count use. A table
 * offered to somebody on the waitlist waits for the guest, not for an answer,
 * and so does a booking whose guest is still paying.
 * `withChanges`: also reservations whose guest asks for a change. The web
 * admin lists them; the staff app only knows how to answer a request.
 */
export function openRequestsWhere(ctx: Caller, options: { now?: Date; withChanges?: boolean } = {}) {
  const window = reservationWindow(ctx, options.now ?? new Date());
  const request = and(eq(reservations.status, "pending"), isNull(reservations.offeredUntil), ne(reservations.waitingFor, "payment"));
  const change = () =>
    exists(
      db
        .select({ id: reservationChangeRequests.id })
        .from(reservationChangeRequests)
        .where(and(eq(reservationChangeRequests.reservationId, reservations.id), eq(reservationChangeRequests.status, "open"))),
    );
  return and(
    eq(reservations.restaurantId, ctx.restaurantId),
    options.withChanges ? or(request, change()) : request,
    gte(reservations.date, todayStr()),
    ...(window ? [gte(reservations.date, window.from), lte(reservations.date, window.to)] : []),
  );
}

/** How many requests wait for an answer, from today on. */
export async function countOpenRequests(ctx: Caller): Promise<number> {
  const [row] = await db.select({ n: count() }).from(reservations).where(openRequestsWhere(ctx));
  return row?.n ?? 0;
}
