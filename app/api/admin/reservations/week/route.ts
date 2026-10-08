import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { reservations, guests, tables as tablesSchema, shifts } from "@/lib/db/schema";
import { eq, and, gte, lte } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { clampToReservationWindow, guestOnReservation } from "@/lib/permissions/day-plan";

export async function GET(request: NextRequest) {
  const ctx = await authorize("reservations.read");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const from = request.nextUrl.searchParams.get("from");
  const to = request.nextUrl.searchParams.get("to");

  if (!from || !to) {
    return Response.json(
      { error: "from and to query parameters are required" },
      { status: 400 },
    );
  }

  // Day plan: without reservations.read_all only the part of the range that
  // falls on today is read. Shifts are returned either way.
  const range = clampToReservationWindow(ctx, from, to);

  const [rows, shiftRows] = await Promise.all([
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
          .orderBy(reservations.date, reservations.time)
      : [],
    db
      .select()
      .from(shifts)
      .where(eq(shifts.restaurantId, restaurantId))
      .orderBy(shifts.dayOfWeek, shifts.startTime),
  ]);

  const result = rows.map((r) => ({
    ...r.reservation,
    guest: guestOnReservation(ctx, r.guest),
    table: r.table,
  }));

  return Response.json({ reservations: result, shifts: shiftRows });
}
