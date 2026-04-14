import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { reservations, guests, tables as tablesSchema, shifts } from "@/lib/db/schema";
import { eq, and, gte, lte } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";

export async function GET(request: NextRequest) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const from = request.nextUrl.searchParams.get("from");
  const to = request.nextUrl.searchParams.get("to");

  if (!from || !to) {
    return Response.json(
      { error: "from and to query parameters are required" },
      { status: 400 },
    );
  }

  const [rows, shiftRows] = await Promise.all([
    db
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
          gte(reservations.date, from),
          lte(reservations.date, to),
        ),
      )
      .orderBy(reservations.date, reservations.time),
    db
      .select()
      .from(shifts)
      .where(eq(shifts.restaurantId, restaurantId))
      .orderBy(shifts.dayOfWeek, shifts.startTime),
  ]);

  const result = rows.map((r) => ({
    ...r.reservation,
    guest: r.guest,
    table: r.table,
  }));

  return Response.json({ reservations: result, shifts: shiftRows });
}
