import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  reservations,
  guests,
  tables as tablesSchema,
} from "@/lib/db/schema";
import { eq, and, gte, lte, sql } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { guestOnReservation, reservationWindow } from "@/lib/permissions/day-plan";
import { withMailFlag } from "@/lib/reservation-guest-mail";
import { todayStr } from "@/lib/dates";

export async function GET(request: NextRequest) {
  const ctx = await authorize("reservations.read");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const limitParam = request.nextUrl.searchParams.get("limit");
  const limit = Math.min(Math.max(parseInt(limitParam || "10", 10), 1), 50);
  const includeToday =
    request.nextUrl.searchParams.get("includeToday") === "true";

  // The restaurant's day, not the UTC day (which lags behind after midnight).
  const today = todayStr();
  const dateClause = includeToday
    ? sql`${reservations.date} >= ${today}::date`
    : sql`${reservations.date} > ${today}::date`;
  // Day plan: without reservations.read_all nothing after today is visible.
  const dateWindow = reservationWindow(ctx);

  const rows = await db
    .select({
      reservation: reservations,
      guest: guests,
      table: tablesSchema,
    })
    .from(reservations)
    .leftJoin(guests, eq(reservations.guestId, guests.id))
    .leftJoin(tablesSchema, eq(reservations.tableId, tablesSchema.id))
    .where(
      and(
        eq(reservations.restaurantId, restaurantId),
        dateClause,
        ...(dateWindow
          ? [gte(reservations.date, dateWindow.from), lte(reservations.date, dateWindow.to)]
          : []),
        sql`${reservations.status} NOT IN ('cancelled', 'no_show')`,
      ),
    )
    .orderBy(reservations.date, reservations.time)
    .limit(limit);

  const result = rows.map((r) => ({
    ...r.reservation,
    guest: withMailFlag(guestOnReservation(ctx, r.guest), r.guest),
    table: r.table,
  }));

  return Response.json(result);
}
