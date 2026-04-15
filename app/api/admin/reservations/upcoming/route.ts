import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  reservations,
  guests,
  tables as tablesSchema,
} from "@/lib/db/schema";
import { eq, and, sql } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";

export async function GET(request: NextRequest) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const limitParam = request.nextUrl.searchParams.get("limit");
  const limit = Math.min(Math.max(parseInt(limitParam || "10", 10), 1), 50);
  const includeToday =
    request.nextUrl.searchParams.get("includeToday") === "true";

  const today = new Date().toISOString().split("T")[0];
  const dateClause = includeToday
    ? sql`${reservations.date} >= ${today}::date`
    : sql`${reservations.date} > ${today}::date`;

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
        sql`${reservations.status} NOT IN ('cancelled', 'no_show')`,
      ),
    )
    .orderBy(reservations.date, reservations.time)
    .limit(limit);

  const result = rows.map((r) => ({
    ...r.reservation,
    guest: r.guest,
    table: r.table,
  }));

  return Response.json(result);
}
