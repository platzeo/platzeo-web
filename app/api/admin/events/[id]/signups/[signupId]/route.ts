import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { eventSignups, events } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";

// Signups carry no restaurant id of their own: the event is loaded with the
// caller's restaurant first, and the signup is then matched by event id.
async function loadEvent(id: string, restaurantId: string) {
  const [row] = await db
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.id, id), eq(events.restaurantId, restaurantId)))
    .limit(1);
  return row;
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; signupId: string }> },
) {
  const ctx = await authorize("events.signups.manage");
  if (ctx instanceof Response) return ctx;

  const { id, signupId } = await params;
  const event = await loadEvent(id, ctx.restaurantId);
  if (!event) return notFound("Not found");

  const body = await request.json();
  const updates: Record<string, unknown> = { updatedAt: new Date() };
  if (body.status && ["pending", "confirmed", "cancelled"].includes(body.status)) {
    updates.status = body.status;
  }
  if (typeof body.notes === "string") updates.notes = body.notes;

  const [updated] = await db
    .update(eventSignups)
    .set(updates)
    .where(and(eq(eventSignups.id, signupId), eq(eventSignups.eventId, event.id)))
    .returning();

  if (!updated) return notFound("Not found");
  return Response.json(updated);
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; signupId: string }> },
) {
  const ctx = await authorize("events.signups.manage");
  if (ctx instanceof Response) return ctx;

  const { id, signupId } = await params;
  const event = await loadEvent(id, ctx.restaurantId);
  if (!event) return notFound("Not found");

  const [deleted] = await db
    .delete(eventSignups)
    .where(and(eq(eventSignups.id, signupId), eq(eventSignups.eventId, event.id)))
    .returning();

  if (!deleted) return notFound("Not found");
  return Response.json({ success: true });
}
