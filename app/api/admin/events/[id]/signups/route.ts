import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { eventSignups, events } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("events.signups.read");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;

  // Ensure the event belongs to the caller's restaurant.
  const [event] = await db
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.id, id), eq(events.restaurantId, ctx.restaurantId)))
    .limit(1);

  if (!event) return notFound("Not found");

  const rows = await db
    .select()
    .from(eventSignups)
    .where(eq(eventSignups.eventId, event.id))
    .orderBy(eventSignups.createdAt);

  return Response.json(rows);
}
