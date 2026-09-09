import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { tags, tables } from "@/lib/db/schema";
import { eq, and, ne } from "drizzle-orm";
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

  const updates: Record<string, unknown> = {};
  if (body.name !== undefined) {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) {
      return Response.json({ error: "name is required" }, { status: 400 });
    }
    if (name.length > 100) {
      return Response.json({ error: "name too long" }, { status: 400 });
    }
    const clash = await db
      .select({ id: tags.id })
      .from(tags)
      .where(
        and(
          eq(tags.restaurantId, restaurantId),
          eq(tags.name, name),
          ne(tags.id, id),
        ),
      )
      .limit(1);
    if (clash.length > 0) {
      return Response.json(
        { error: "Tag mit diesem Namen existiert bereits" },
        { status: 409 },
      );
    }
    updates.name = name;
  }
  if (body.sortOrder !== undefined) {
    updates.sortOrder = body.sortOrder;
  }

  const [updated] = await db
    .update(tags)
    .set(updates)
    .where(and(eq(tags.id, id), eq(tags.restaurantId, restaurantId)))
    .returning();

  if (!updated) {
    return Response.json({ error: "Tag not found" }, { status: 404 });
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

  const [deleted] = await db
    .delete(tags)
    .where(and(eq(tags.id, id), eq(tags.restaurantId, restaurantId)))
    .returning();

  if (!deleted) {
    return Response.json({ error: "Tag not found" }, { status: 404 });
  }

  // Remove the deleted tag ID from any tables that reference it
  const affected = await db
    .select({ id: tables.id, tags: tables.tags })
    .from(tables)
    .where(eq(tables.restaurantId, restaurantId));

  for (const row of affected) {
    const current = (row.tags as string[]) ?? [];
    if (current.includes(id)) {
      await db
        .update(tables)
        .set({ tags: current.filter((t) => t !== id) })
        .where(eq(tables.id, row.id));
    }
  }

  return Response.json({ success: true });
}
