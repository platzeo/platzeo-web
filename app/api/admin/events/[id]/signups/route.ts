import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { eventSignups, events } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const { id } = await params;

  // Ensure the event belongs to the caller's restaurant.
  const [event] = await db
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.id, id), eq(events.restaurantId, restaurantId)))
    .limit(1);

  if (!event) return Response.json({ error: "Not found" }, { status: 404 });

  const rows = await db
    .select()
    .from(eventSignups)
    .where(eq(eventSignups.eventId, id))
    .orderBy(eventSignups.createdAt);

  return Response.json(rows);
}
