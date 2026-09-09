import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { tables, tableStatusEnum } from "@/lib/db/schema";
import { eq, and, ne } from "drizzle-orm";
import { z } from "zod";
import {
  requireRestaurantAuth,
  requireRole,
  STAFF_ADMIN_ROLES,
  STAFF_OPS_ROLES,
} from "@/lib/api-auth";
import { tableUpdateSchema, zodFieldErrors } from "@/lib/validations";
const tableStatusSchema = z.enum(tableStatusEnum.enumValues);

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const { id } = await params;
  const body: unknown = await request.json();
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Validation failed" }, { status: 400 });
  }

  const bodyKeys = Object.keys(body);
  const statusOnly = bodyKeys.length === 1 && bodyKeys[0] === "status";

  const updates: Record<string, unknown> = {};

  if (statusOnly) {
    // Floor staff (incl. hosts on the staff app) may flip a table's state.
    const forbidden = requireRole(user, STAFF_OPS_ROLES);
    if (forbidden) return forbidden;

    const status = tableStatusSchema.safeParse((body as { status: unknown }).status);
    if (!status.success) {
      return Response.json(
        { error: "Validation failed", errors: { status: "Ungültiger Status" } },
        { status: 400 }
      );
    }
    updates.status = status.data;
  } else {
    // Everything else is layout / configuration — admin roles only.
    const forbidden = requireRole(user, STAFF_ADMIN_ROLES);
    if (forbidden) return forbidden;

    const parsed = tableUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return Response.json(
        { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
        { status: 400 }
      );
    }
    const data = parsed.data;
    if (
      data.minCapacity !== undefined &&
      data.maxCapacity !== undefined &&
      data.maxCapacity < data.minCapacity
    ) {
      return Response.json(
        {
          error: "Validation failed",
          errors: { maxCapacity: "Max. Kapazität muss ≥ Min. Kapazität sein" },
        },
        { status: 400 }
      );
    }

    for (const [field, value] of Object.entries(data)) {
      if (value !== undefined) updates[field] = value;
    }
    if ("areaId" in data) updates.areaId = data.areaId || null;
  }

  if (Object.keys(updates).length === 0) {
    return Response.json({ error: "No fields to update" }, { status: 400 });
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
  if (updates.combinableWith !== undefined) {
    const newIds = (updates.combinableWith as string[] | null) ?? [];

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
