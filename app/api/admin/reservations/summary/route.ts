import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { reservations } from "@/lib/db/schema";
import { eq, and, gte, lte, sql } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";

export async function GET(request: NextRequest) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const year = request.nextUrl.searchParams.get("year");
  const month = request.nextUrl.searchParams.get("month"); // 1-indexed

  if (!year || !month) {
    return Response.json(
      { error: "year and month query parameters are required" },
      { status: 400 }
    );
  }

  const y = parseInt(year, 10);
  const m = parseInt(month, 10);

  const firstDay = `${y}-${String(m).padStart(2, "0")}-01`;
  const lastDayDate = new Date(y, m, 0); // day 0 of next month = last day of current month
  const lastDay = `${y}-${String(m).padStart(2, "0")}-${String(lastDayDate.getDate()).padStart(2, "0")}`;

  const rows = await db
    .select({
      date: reservations.date,
      count: sql<number>`count(*)::int`,
    })
    .from(reservations)
    .where(
      and(
        eq(reservations.restaurantId, restaurantId),
        gte(reservations.date, firstDay),
        lte(reservations.date, lastDay),
        sql`${reservations.status} NOT IN ('cancelled', 'no_show')`
      )
    )
    .groupBy(reservations.date);

  const result: Record<string, number> = {};
  for (const row of rows) {
    result[row.date as string] = row.count;
  }

  return Response.json(result);
}
