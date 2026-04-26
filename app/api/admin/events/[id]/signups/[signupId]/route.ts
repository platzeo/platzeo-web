import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { eventSignups, events } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import {
  requireRestaurantAuth,
  requireRole,
  STAFF_OPS_ROLES,
} from "@/lib/api-auth";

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
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_OPS_ROLES);
  if (forbidden) return forbidden;

  const { id, signupId } = await params;
  const event = await loadEvent(id, restaurantId);
  if (!event) return Response.json({ error: "Not found" }, { status: 404 });

  const body = await request.json();
  const updates: Record<string, unknown> = { updatedAt: new Date() };
  if (body.status && ["pending", "confirmed", "cancelled"].includes(body.status)) {
    updates.status = body.status;
  }
  if (typeof body.notes === "string") updates.notes = body.notes;

  const [updated] = await db
    .update(eventSignups)
    .set(updates)
    .where(and(eq(eventSignups.id, signupId), eq(eventSignups.eventId, id)))
    .returning();

  if (!updated) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json(updated);
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; signupId: string }> },
) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_OPS_ROLES);
  if (forbidden) return forbidden;

  const { id, signupId } = await params;
  const event = await loadEvent(id, restaurantId);
  if (!event) return Response.json({ error: "Not found" }, { status: 404 });

  const [deleted] = await db
    .delete(eventSignups)
    .where(and(eq(eventSignups.id, signupId), eq(eventSignups.eventId, id)))
    .returning();

  if (!deleted) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ success: true });
}
