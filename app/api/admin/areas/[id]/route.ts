import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { areas, tables } from "@/lib/db/schema";
import { and, count, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { authorize } from "@/lib/permissions/authorize";
import { apiError, isUuid, readJson, validationError } from "@/lib/api-errors";
import { recordEvent, diff } from "@/lib/events";
import { areaNamesLock, sameName, takenOnClash } from "@/lib/area-names";

// Same rules as POST /api/admin/areas, every field optional.
const areaUpdateSchema = z.object({
  name: z
    .string("Name ist erforderlich")
    .trim()
    .min(1, "Name ist erforderlich")
    .max(100, "Name darf höchstens 100 Zeichen lang sein")
    .optional(),
  sortOrder: z.number().int().min(-32768).max(32767).optional(),
  isActive: z.boolean().optional(),
  isOnlineBookable: z.boolean().optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "Farbe muss ein Hex-Wert wie #14422b sein")
    .nullable()
    .optional(),
});

const NAME_TAKEN = "Es gibt bereits einen Bereich mit diesem Namen. Bitte wählen Sie einen anderen Namen.";
const AREA_NOT_FOUND = "Bereich nicht gefunden";

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize("tables.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  if (!isUuid(id)) return apiError("NOT_FOUND", { error: AREA_NOT_FOUND });
  const body = await readJson(request);
  if (body instanceof Response) return body;

  const parsed = areaUpdateSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);

  const updates: Partial<typeof areas.$inferInsert> = {};
  if (parsed.data.name !== undefined) updates.name = parsed.data.name;
  if (parsed.data.sortOrder !== undefined) updates.sortOrder = parsed.data.sortOrder;
  if (parsed.data.isActive !== undefined) updates.isActive = parsed.data.isActive;
  if (parsed.data.isOnlineBookable !== undefined) {
    updates.isOnlineBookable = parsed.data.isOnlineBookable;
  }
  if (parsed.data.color !== undefined) updates.color = parsed.data.color;

  if (Object.keys(updates).length === 0) return apiError("NO_CHANGES");

  // A new name is checked and written under the lock of the restaurant's
  // area names (lib/area-names.ts), like a new area.
  const newName = updates.name;
  // The unique index on the names (0068) answers a clash the check missed.
  const result = await takenOnClash(() => db.transaction(async (tx) => {
    if (newName !== undefined) {
      await tx.execute(areaNamesLock(ctx.restaurantId));
      const [clash] = await tx
        .select({ id: areas.id })
        .from(areas)
        .where(
          and(
            eq(areas.restaurantId, ctx.restaurantId),
            sameName(areas.name, newName),
            ne(areas.id, id),
          ),
        )
        .limit(1);
      if (clash) return "taken" as const;
    }

    // The row as it was, for the audit diff.
    const [before] = await tx
      .select()
      .from(areas)
      .where(and(eq(areas.id, id), eq(areas.restaurantId, ctx.restaurantId)))
      .limit(1);

    const [updated] = await tx
      .update(areas)
      .set(updates)
      .where(and(eq(areas.id, id), eq(areas.restaurantId, ctx.restaurantId)))
      .returning();
    return updated ? { before, updated } : null;
  }));

  if (result === "taken") return apiError("NAME_TAKEN", { error: NAME_TAKEN, errors: { name: NAME_TAKEN } });
  if (!result) return apiError("NOT_FOUND", { error: AREA_NOT_FOUND });
  const { before, updated } = result;

  await recordEvent(ctx, {
    action: "area.updated",
    entity: { type: "area", id: updated.id, label: updated.name },
    changes: diff(before, updated, Object.keys(updates)),
  });

  return Response.json(updated);
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize("tables.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  if (!isUuid(id)) return apiError("NOT_FOUND", { error: AREA_NOT_FOUND });

  // The area must be the caller's before anything about it is counted, so a
  // foreign id is answered exactly like an unknown one.
  const [area] = await db
    .select({ id: areas.id })
    .from(areas)
    .where(and(eq(areas.id, id), eq(areas.restaurantId, ctx.restaurantId)))
    .limit(1);

  if (!area) return apiError("NOT_FOUND", { error: AREA_NOT_FOUND });

  const [{ tableCount }] = await db
    .select({ tableCount: count() })
    .from(tables)
    .where(and(eq(tables.areaId, id), eq(tables.restaurantId, ctx.restaurantId)));

  if (tableCount > 0) {
    return apiError("AREA_HAS_TABLES", {
      error:
        tableCount === 1
          ? "In diesem Bereich steht noch ein Tisch. Bitte verschieben oder löschen Sie ihn zuerst."
          : `In diesem Bereich stehen noch ${tableCount} Tische. Bitte verschieben oder löschen Sie diese zuerst.`,
      tables: tableCount,
    });
  }

  const [deleted] = await db
    .delete(areas)
    .where(and(eq(areas.id, id), eq(areas.restaurantId, ctx.restaurantId)))
    .returning();

  if (!deleted) return apiError("NOT_FOUND", { error: AREA_NOT_FOUND });

  await recordEvent(ctx, {
    action: "area.deleted",
    entity: { type: "area", id: deleted.id, label: deleted.name },
  });

  return Response.json({ success: true });
}
