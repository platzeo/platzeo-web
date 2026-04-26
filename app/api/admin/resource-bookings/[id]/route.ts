import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { resourceBookings } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import {
  requireRestaurantAuth,
  requireRole,
  STAFF_OPS_ROLES,
} from "@/lib/api-auth";

const VALID_STATUS = new Set([
  "pending",
  "confirmed",
  "cancelled",
  "completed",
  "no_show",
]);

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_OPS_ROLES);
  if (forbidden) return forbidden;

  const { id } = await params;
  const body = await request.json();
  const updates: Record<string, unknown> = { updatedAt: new Date() };
  if (typeof body.notes === "string") updates.notes = body.notes;
  if (body.status && VALID_STATUS.has(body.status)) updates.status = body.status;
  if (typeof body.partySize === "number") updates.partySize = body.partySize;

  const [updated] = await db
    .update(resourceBookings)
    .set(updates)
    .where(
      and(
        eq(resourceBookings.id, id),
        eq(resourceBookings.restaurantId, restaurantId),
      ),
    )
    .returning();

  if (!updated) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json(updated);
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_OPS_ROLES);
  if (forbidden) return forbidden;

  const { id } = await params;
  const [deleted] = await db
    .delete(resourceBookings)
    .where(
      and(
        eq(resourceBookings.id, id),
        eq(resourceBookings.restaurantId, restaurantId),
      ),
    )
    .returning();

  if (!deleted) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ success: true });
}
