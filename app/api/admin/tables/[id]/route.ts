import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { tables } from "@/lib/db/schema";
import { eq, and, ne } from "drizzle-orm";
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
    "posX",
    "posY",
    "rotation",
    "shape",
    "combinableWith",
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

  // Sync bidirectional combinableWith when it changes
  if (body.combinableWith !== undefined) {
    const newIds: string[] = body.combinableWith ?? [];

    // Fetch all sibling tables for this restaurant
    const siblings = await db
      .select({ id: tables.id, combinableWith: tables.combinableWith })
      .from(tables)
      .where(and(eq(tables.restaurantId, restaurantId), ne(tables.id, id)));

    for (const sibling of siblings) {
      const siblingCombines = (sibling.combinableWith as string[]) ?? [];
      const shouldLink = newIds.includes(sibling.id);
      const isLinked = siblingCombines.includes(id);

      if (shouldLink && !isLinked) {
        // Add this table to sibling's combinableWith
        await db
          .update(tables)
          .set({ combinableWith: [...siblingCombines, id] })
          .where(eq(tables.id, sibling.id));
      } else if (!shouldLink && isLinked) {
        // Remove this table from sibling's combinableWith
        await db
          .update(tables)
          .set({ combinableWith: siblingCombines.filter((x) => x !== id) })
          .where(eq(tables.id, sibling.id));
      }
    }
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

  // Remove deleted table from all other tables' combinableWith
  const siblings = await db
    .select({ id: tables.id, combinableWith: tables.combinableWith })
    .from(tables)
    .where(eq(tables.restaurantId, restaurantId));

  for (const sibling of siblings) {
    const siblingCombines = (sibling.combinableWith as string[]) ?? [];
    if (siblingCombines.includes(id)) {
      await db
        .update(tables)
        .set({ combinableWith: siblingCombines.filter((x) => x !== id) })
        .where(eq(tables.id, sibling.id));
    }
  }

  return Response.json({ success: true });
}
