import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  reservations,
  guests,
  tables as tablesSchema,
} from "@/lib/db/schema";
import { eq, and, sql } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";
import { adminReservationApiSchema, zodFieldErrors } from "@/lib/validations";

export async function GET(request: NextRequest) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const date = request.nextUrl.searchParams.get("date");
  if (!date) {
    return Response.json(
      { error: "date query parameter is required" },
      { status: 400 }
    );
  }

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
        eq(reservations.date, date)
      )
    )
    .orderBy(reservations.time);

  const result = rows.map((r) => ({
    ...r.reservation,
    guest: r.guest,
    table: r.table,
  }));

  return Response.json(result);
}

export async function POST(request: NextRequest) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const body = await request.json();

  const parsed = adminReservationApiSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 }
    );
  }

  const { guestEmail, guestFirstName, guestLastName, date, time, partySize } =
    parsed.data;

  // Find or create guest
  let [guest] = await db
    .select()
    .from(guests)
    .where(
      and(
        eq(guests.restaurantId, restaurantId),
        eq(guests.email, guestEmail)
      )
    )
    .limit(1);

  if (!guest) {
    [guest] = await db
      .insert(guests)
      .values({
        restaurantId,
        firstName: guestFirstName,
        lastName: guestLastName,
        email: guestEmail,
        phone: body.guestPhone || "",
      })
      .returning();
  }

  // Check table availability if tableId is provided
  if (parsed.data.tableId) {
    const conflict = await checkTableConflict(
      restaurantId,
      parsed.data.tableId!,
      date,
      time,
      parsed.data.durationMinutes || 90,
      parsed.data.bufferMinutes || 15
    );
    if (conflict) {
      return Response.json(
        { error: "Table is already booked for this time slot" },
        { status: 409 }
      );
    }
  }

  const [reservation] = await db
    .insert(reservations)
    .values({
      restaurantId,
      guestId: guest.id,
      tableId: parsed.data.tableId || null,
      date,
      time,
      partySize,
      durationMinutes: parsed.data.durationMinutes || 90,
      status: parsed.data.status || "confirmed",
      occasion: parsed.data.occasion || null,
      notes: parsed.data.notes || null,
      source: parsed.data.source || "phone",
    })
    .returning();

  return Response.json({ ...reservation, guest }, { status: 201 });
}

async function checkTableConflict(
  restaurantId: string,
  tableId: string,
  date: string,
  time: string,
  durationMinutes: number,
  bufferMinutes: number
): Promise<boolean> {
  const conflicts = await db
    .select({ id: reservations.id })
    .from(reservations)
    .where(
      and(
        eq(reservations.restaurantId, restaurantId),
        eq(reservations.tableId, tableId),
        eq(reservations.date, date),
        sql`${reservations.status} NOT IN ('cancelled', 'no_show')`,
        // Check time overlap: new reservation's start < existing end AND new reservation's end > existing start
        sql`${reservations.time}::time < (${time}::time + ${durationMinutes + bufferMinutes} * interval '1 minute')`,
        sql`(${reservations.time}::time + ${reservations.durationMinutes} * interval '1 minute' + ${bufferMinutes} * interval '1 minute') > ${time}::time`
      )
    )
    .limit(1);

  return conflicts.length > 0;
}
