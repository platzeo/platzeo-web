import { db } from "@/lib/db";
import { guests, reservations } from "@/lib/db/schema";
import { eq, sql } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";

export async function GET() {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const result = await db
    .select({
      id: guests.id,
      restaurantId: guests.restaurantId,
      firstName: guests.firstName,
      lastName: guests.lastName,
      email: guests.email,
      phone: guests.phone,
      notes: guests.notes,
      noShowCount: guests.noShowCount,
      createdAt: guests.createdAt,
      updatedAt: guests.updatedAt,
      reservationCount: sql<number>`count(${reservations.id})::int`,
    })
    .from(guests)
    .leftJoin(reservations, eq(guests.id, reservations.guestId))
    .where(eq(guests.restaurantId, restaurantId))
    .groupBy(guests.id)
    .having(
      sql`bool_or(${reservations.source} IS NULL OR ${reservations.source} <> 'walkin')`,
    )
    .orderBy(guests.lastName);

  return Response.json(result);
}
