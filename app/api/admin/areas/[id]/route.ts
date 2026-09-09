import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { areas, tables } from "@/lib/db/schema";
import { eq, and, count } from "drizzle-orm";
import { requireRestaurantAuth, requireRole, STAFF_ADMIN_ROLES } from "@/lib/api-auth";

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_ADMIN_ROLES);
  if (forbidden) return forbidden;

  const { id } = await params;
  const body = await request.json();

  const allowedFields = ["name", "sortOrder", "isActive", "isOnlineBookable", "color"] as const;

  const updates: Record<string, unknown> = {};
  for (const field of allowedFields) {
    if (body[field] !== undefined) {
      updates[field] = body[field];
    }
  }

  const [updated] = await db
    .update(areas)
    .set(updates)
    .where(and(eq(areas.id, id), eq(areas.restaurantId, restaurantId)))
    .returning();

  if (!updated) {
    return Response.json({ error: "Area not found" }, { status: 404 });
  }

  return Response.json(updated);
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_ADMIN_ROLES);
  if (forbidden) return forbidden;

  const { id } = await params;

  // Check if area has tables
  const [{ tableCount }] = await db
    .select({ tableCount: count() })
    .from(tables)
    .where(eq(tables.areaId, id));

  if (tableCount > 0) {
    return Response.json(
      { error: `Bereich hat noch ${tableCount} Tisch(e). Bitte zuerst die Tische entfernen oder verschieben.` },
      { status: 409 }
    );
  }

  const [deleted] = await db
    .delete(areas)
    .where(and(eq(areas.id, id), eq(areas.restaurantId, restaurantId)))
    .returning();

  if (!deleted) {
    return Response.json({ error: "Area not found" }, { status: 404 });
  }

  return Response.json({ success: true });
}
