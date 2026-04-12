import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { tables } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const { id } = await params;
  const body = await request.json();

  const allowedFields = [
    "name",
    "areaId",
    "minCapacity",
    "maxCapacity",
    "isOnlineBookable",
    "isCombinable",
    "status",
    "tags",
    "sortOrder",
  ] as const;

  const updates: Record<string, unknown> = {};
  for (const field of allowedFields) {
    if (body[field] !== undefined) {
      updates[field] = body[field];
    }
  }

  const [updated] = await db
    .update(tables)
    .set(updates)
    .where(and(eq(tables.id, id), eq(tables.restaurantId, restaurantId)))
    .returning();

  if (!updated) {
    return Response.json({ error: "Table not found" }, { status: 404 });
  }

  return Response.json(updated);
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const { id } = await params;

  const [deleted] = await db
    .delete(tables)
    .where(and(eq(tables.id, id), eq(tables.restaurantId, restaurantId)))
    .returning();

  if (!deleted) {
    return Response.json({ error: "Table not found" }, { status: 404 });
  }

  return Response.json({ success: true });
}
