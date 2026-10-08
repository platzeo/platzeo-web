import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { reservations } from "@/lib/db/schema";
import { eq, and, gte, lte, sql } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { apiError } from "@/lib/api-errors";
import { reservationWindow } from "@/lib/permissions/day-plan";

export async function GET(request: NextRequest) {
  const ctx = await authorize("reservations.read");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const year = request.nextUrl.searchParams.get("year");
  const month = request.nextUrl.searchParams.get("month"); // 1-indexed

  if (!year || !month) {
    return apiError("MISSING_PARAMETER", {
      error: "Bitte geben Sie Jahr und Monat an (year, month).",
    });
  }

  const y = parseInt(year, 10);
  const m = parseInt(month, 10);

  const firstDay = `${y}-${String(m).padStart(2, "0")}-01`;
  const lastDayDate = new Date(y, m, 0); // day 0 of next month = last day of current month
  const lastDay = `${y}-${String(m).padStart(2, "0")}-${String(lastDayDate.getDate()).padStart(2, "0")}`;

  // Day plan: without reservations.read_all only today's count is visible.
  const dateWindow = reservationWindow(ctx);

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
        ...(dateWindow
          ? [gte(reservations.date, dateWindow.from), lte(reservations.date, dateWindow.to)]
          : []),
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
