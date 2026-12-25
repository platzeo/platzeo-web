import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { openChangeRequests } from "@/lib/guest-change";
import { withPayments } from "@/lib/payments/summary";
import {
  reservations,
  guests,
  tables as tablesSchema,
} from "@/lib/db/schema";
import { eq, and, count, gte, lte, sql } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { reservationWindow } from "@/lib/permissions/day-plan";
import { reservationAnswers } from "@/lib/reservation-answer";
import { todayStr } from "@/lib/dates";
import { countOpenRequests } from "@/lib/open-requests";

/**
 * GET /api/admin/reservations/upcoming
 *
 * The coming reservations, the earliest first, without the cancelled ones
 * and the no-shows.
 *
 *   limit         1 to 50, default 10
 *   offset        skip this many rows ("load more")
 *   includeToday  true: today's reservations as well
 *   meta          1: answer `{ reservations, total, limit, offset, openRequests }`
 *                 instead of the bare list
 *
 * Without `meta` the answer is the list itself, as it always was; a client
 * that counts in it counts only what it loaded. With `meta`, `total` is the
 * number of rows the list has in all (there is more while
 * `offset + reservations.length < total`) and `openRequests` is the number
 * of pending reservations from today on, the one the dashboard route and the
 * web admin report (lib/open-requests.ts). It does not depend on `limit`,
 * `offset` or `includeToday`.
 */
export async function GET(request: NextRequest) {
  const ctx = await authorize("reservations.read");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const params = request.nextUrl.searchParams;
  const limitParam = params.get("limit");
  const limit = Math.min(Math.max(parseInt(limitParam || "10", 10) || 10, 1), 50);
  const offset = Math.min(Math.max(parseInt(params.get("offset") || "0", 10) || 0, 0), 100_000);
  const includeToday = params.get("includeToday") === "true";
  const withMeta = ["1", "true"].includes(params.get("meta") ?? "");

  // The restaurant's day, not the UTC day (which lags behind after midnight).
  const today = todayStr();
  const dateClause = includeToday
    ? sql`${reservations.date} >= ${today}::date`
    : sql`${reservations.date} > ${today}::date`;
  // Day plan: without reservations.read_all nothing after today is visible.
  const dateWindow = reservationWindow(ctx);
  const where = and(
    eq(reservations.restaurantId, restaurantId),
    dateClause,
    ...(dateWindow
      ? [gte(reservations.date, dateWindow.from), lte(reservations.date, dateWindow.to)]
      : []),
    sql`${reservations.status} NOT IN ('cancelled', 'no_show')`,
  );

  const rows = await db
    .select({
      reservation: reservations,
      guest: guests,
      table: tablesSchema,
    })
    .from(reservations)
    .leftJoin(guests, eq(reservations.guestId, guests.id))
    .leftJoin(tablesSchema, eq(reservations.tableId, tablesSchema.id))
    .where(where)
    // Creation time and id settle the order of two reservations for the same
    // minute, so that a second page neither repeats nor skips a row.
    .orderBy(reservations.date, reservations.time, reservations.createdAt, reservations.id)
    .limit(limit)
    .offset(offset);

  const wishes = await openChangeRequests(rows.map((r) => r.reservation.id));
  const answer = await reservationAnswers(ctx, rows.map((r) => r.guest));
  const result = await withPayments(
    rows.map((r) => ({
      ...answer(r.reservation, r.guest),
      changeRequest: wishes.get(r.reservation.id) ?? null,
      table: r.table,
    })),
  );

  if (!withMeta) return Response.json(result);

  const [[totalRow], openRequests] = await Promise.all([
    db.select({ n: count() }).from(reservations).where(where),
    countOpenRequests(ctx),
  ]);
  return Response.json({
    reservations: result,
    total: totalRow?.n ?? 0,
    limit,
    offset,
    openRequests,
  });
}
