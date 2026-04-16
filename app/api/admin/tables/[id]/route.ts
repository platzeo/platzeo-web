import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { tables } from "@/lib/db/schema";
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
    "size",
    "floorWidth",
    "floorHeight",
    "seatLayout",
    "combinableWith",
    "combiSeatsLost",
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
      .select({ id: tables.id, combinableWith: tables.combinableWith, combiSeatsLost: tables.combiSeatsLost })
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
        // Remove this table from sibling's combinableWith and clean up combiSeatsLost
        const siblingSeatsLost = (sibling.combiSeatsLost as Record<string, number>) ?? {};
        const { [id]: _, ...cleanedSeatsLost } = siblingSeatsLost;
        await db
          .update(tables)
          .set({
            combinableWith: siblingCombines.filter((x) => x !== id),
            combiSeatsLost: cleanedSeatsLost,
          })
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
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_ADMIN_ROLES);
  if (forbidden) return forbidden;

  const { id } = await params;

  const [deleted] = await db
    .delete(tables)
    .where(and(eq(tables.id, id), eq(tables.restaurantId, restaurantId)))
    .returning();

  if (!deleted) {
    return Response.json({ error: "Table not found" }, { status: 404 });
  }

  // Remove deleted table from all other tables' combinableWith and combiSeatsLost
  const siblings = await db
    .select({ id: tables.id, combinableWith: tables.combinableWith, combiSeatsLost: tables.combiSeatsLost })
    .from(tables)
    .where(eq(tables.restaurantId, restaurantId));

  for (const sibling of siblings) {
    const siblingCombines = (sibling.combinableWith as string[]) ?? [];
    if (siblingCombines.includes(id)) {
      const siblingSeatsLost = (sibling.combiSeatsLost as Record<string, number>) ?? {};
      const { [id]: _, ...cleanedSeatsLost } = siblingSeatsLost;
      await db
        .update(tables)
        .set({
          combinableWith: siblingCombines.filter((x) => x !== id),
          combiSeatsLost: cleanedSeatsLost,
        })
        .where(eq(tables.id, sibling.id));
    }
  }

  return Response.json({ success: true });
}
