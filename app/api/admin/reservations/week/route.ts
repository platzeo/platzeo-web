import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { withPayments } from "@/lib/payments/summary";
import { reservations, guests, tables as tablesSchema, shifts } from "@/lib/db/schema";
import { eq, and, gte, lte } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { apiError } from "@/lib/api-errors";
import { clampToReservationWindow } from "@/lib/permissions/day-plan";
import { reservationAnswers } from "@/lib/reservation-answer";
import { reservationTableIds } from "@/lib/table-state";

export async function GET(request: NextRequest) {
  const ctx = await authorize("reservations.read");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const from = request.nextUrl.searchParams.get("from");
  const to = request.nextUrl.searchParams.get("to");

  if (!from || !to) {
    return apiError("MISSING_PARAMETER", {
      error: "Bitte geben Sie den Zeitraum an (from, to).",
    });
  }

  // Day plan: without reservations.read_all only the part of the range that
  // falls on today is read. Shifts are returned either way.
  const range = clampToReservationWindow(ctx, from, to);

  const [rows, shiftRows, tableRows] = await Promise.all([
    range
      ? db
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
              gte(reservations.date, range.from),
              lte(reservations.date, range.to),
            ),
          )
          .orderBy(reservations.date, reservations.time, reservations.createdAt, reservations.id)
      : [],
    db
      .select()
      .from(shifts)
      .where(eq(shifts.restaurantId, restaurantId))
      .orderBy(shifts.dayOfWeek, shifts.startTime),
    range
      ? db
          .select({ id: tablesSchema.id, name: tablesSchema.name })
          .from(tablesSchema)
          .where(eq(tablesSchema.restaurantId, restaurantId))
      : [],
  ]);

  // A party at combined tables holds every one of them. `table` is the first
  // table only, so the calendars get the whole set: `tableIds` to draw the
  // block on each table, `tableNames` to say "N1 + N2".
  const tableNameById = new Map(tableRows.map((t) => [t.id, t.name]));
  const answer = await reservationAnswers(ctx, rows.map((r) => r.guest));
  const result = rows.map((r) => {
    const tableIds = reservationTableIds(r.reservation);
    return {
      ...answer(r.reservation, r.guest),
      table: r.table,
      tableIds,
      tableNames: tableIds.flatMap((id) => tableNameById.get(id) ?? []),
    };
  });

  return Response.json({ reservations: await withPayments(result), shifts: shiftRows });
}
