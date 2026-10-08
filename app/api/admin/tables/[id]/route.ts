import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { tables, areas, tags, tableStatusEnum } from "@/lib/db/schema";
import { eq, and, ne } from "drizzle-orm";
import { z } from "zod";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { belongsToRestaurant } from "@/lib/permissions/ownership";
import { tableUpdateSchema, zodFieldErrors } from "@/lib/validations";
const tableStatusSchema = z.enum(tableStatusEnum.enumValues);

// Where and how a table sits on the floor plan. A body with nothing but
// these needs `floorplan.edit` instead of `tables.manage`.
const FLOOR_PLAN_FIELDS: ReadonlySet<string> = new Set([
  "posX",
  "posY",
  "rotation",
  "shape",
  "size",
  "floorWidth",
  "floorHeight",
  "seatLayout",
]);

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize(["tables.set_status", "tables.manage", "floorplan.edit"]);
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  const body: unknown = await request.json();
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Validation failed" }, { status: 400 });
  }

  const bodyKeys = Object.keys(body);
  const statusOnly = bodyKeys.length === 1 && bodyKeys[0] === "status";
  const floorPlanOnly =
    bodyKeys.length > 0 && bodyKeys.every((key) => FLOOR_PLAN_FIELDS.has(key));

  const updates: Record<string, unknown> = {};

  if (statusOnly) {
    // Flipping a table's state is day-to-day floor work.
    const denied = await ctx.require("tables.set_status");
    if (denied) return denied;

    const status = tableStatusSchema.safeParse((body as { status: unknown }).status);
    if (!status.success) {
      return Response.json(
        { error: "Validation failed", errors: { status: "Ungültiger Status" } },
        { status: 400 }
      );
    }
    updates.status = status.data;
  } else {
    // Moving or reshaping a table on the plan is floor-plan work; everything
    // else is configuration.
    const denied = await ctx.require(floorPlanOnly ? "floorplan.edit" : "tables.manage");
    if (denied) return denied;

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

    // Ids that get stored as references must be the caller's own.
    if (!(await belongsToRestaurant(areas, data.areaId, ctx.restaurantId))) {
      return Response.json(
        { error: "Bereich nicht gefunden", errors: { areaId: "Bereich nicht gefunden" } },
        { status: 400 }
      );
    }
    if (!(await belongsToRestaurant(tags, data.tags, ctx.restaurantId))) {
      return Response.json(
        { error: "Tag nicht gefunden", errors: { tags: "Tag nicht gefunden" } },
        { status: 400 }
      );
    }
    if (!(await belongsToRestaurant(tables, data.combinableWith, ctx.restaurantId))) {
      return Response.json(
        { error: "Tisch nicht gefunden", errors: { combinableWith: "Tisch nicht gefunden" } },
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
    .where(and(eq(tables.id, id), eq(tables.restaurantId, ctx.restaurantId)))
    .returning();

  if (!updated) return notFound("Table not found");

  // Sync bidirectional combinableWith when it changes
  if (updates.combinableWith !== undefined) {
    const newIds = (updates.combinableWith as string[] | null) ?? [];

    // Fetch all sibling tables for this restaurant
    const siblings = await db
      .select({ id: tables.id, combinableWith: tables.combinableWith, combiSeatsLost: tables.combiSeatsLost })
      .from(tables)
      .where(and(eq(tables.restaurantId, ctx.restaurantId), ne(tables.id, id)));

    for (const sibling of siblings) {
      const siblingCombines = (sibling.combinableWith as string[]) ?? [];
      const shouldLink = newIds.includes(sibling.id);
      const isLinked = siblingCombines.includes(id);

      if (shouldLink && !isLinked) {
        // Add this table to sibling's combinableWith
        await db
          .update(tables)
          .set({ combinableWith: [...siblingCombines, id] })
          .where(and(eq(tables.id, sibling.id), eq(tables.restaurantId, ctx.restaurantId)));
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
          .where(and(eq(tables.id, sibling.id), eq(tables.restaurantId, ctx.restaurantId)));
      }
    }
  }

  return Response.json(updated);
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize("tables.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;

  const [deleted] = await db
    .delete(tables)
    .where(and(eq(tables.id, id), eq(tables.restaurantId, ctx.restaurantId)))
    .returning();

  if (!deleted) return notFound("Table not found");

  // Remove deleted table from all other tables' combinableWith and combiSeatsLost
  const siblings = await db
    .select({ id: tables.id, combinableWith: tables.combinableWith, combiSeatsLost: tables.combiSeatsLost })
    .from(tables)
    .where(eq(tables.restaurantId, ctx.restaurantId));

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
        .where(and(eq(tables.id, sibling.id), eq(tables.restaurantId, ctx.restaurantId)));
    }
  }

  return Response.json({ success: true });
}
