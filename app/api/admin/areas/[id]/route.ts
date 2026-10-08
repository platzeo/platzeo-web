import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { areas, tables } from "@/lib/db/schema";
import { eq, and, count } from "drizzle-orm";
import { z } from "zod";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { zodFieldErrors } from "@/lib/validations";
import { recordEvent, diff } from "@/lib/events";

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

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize("tables.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  const body: unknown = await request.json().catch(() => null);

  const parsed = areaUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Ungültige Daten", errors: zodFieldErrors(parsed.error) },
      { status: 400 }
    );
  }

  const updates: Partial<typeof areas.$inferInsert> = {};
  if (parsed.data.name !== undefined) updates.name = parsed.data.name;
  if (parsed.data.sortOrder !== undefined) updates.sortOrder = parsed.data.sortOrder;
  if (parsed.data.isActive !== undefined) updates.isActive = parsed.data.isActive;
  if (parsed.data.isOnlineBookable !== undefined) {
    updates.isOnlineBookable = parsed.data.isOnlineBookable;
  }
  if (parsed.data.color !== undefined) updates.color = parsed.data.color;

  if (Object.keys(updates).length === 0) {
    return Response.json({ error: "Keine Änderungen angegeben" }, { status: 400 });
  }

  // The row as it was, for the audit diff.
  const [before] = await db
    .select()
    .from(areas)
    .where(and(eq(areas.id, id), eq(areas.restaurantId, ctx.restaurantId)))
    .limit(1);

  const [updated] = await db
    .update(areas)
    .set(updates)
    .where(and(eq(areas.id, id), eq(areas.restaurantId, ctx.restaurantId)))
    .returning();

  if (!updated) return notFound("Area not found");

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

  // The area must be the caller's before anything about it is counted, so a
  // foreign id is answered exactly like an unknown one.
  const [area] = await db
    .select({ id: areas.id })
    .from(areas)
    .where(and(eq(areas.id, id), eq(areas.restaurantId, ctx.restaurantId)))
    .limit(1);

  if (!area) return notFound("Area not found");

  const [{ tableCount }] = await db
    .select({ tableCount: count() })
    .from(tables)
    .where(and(eq(tables.areaId, id), eq(tables.restaurantId, ctx.restaurantId)));

  if (tableCount > 0) {
    return Response.json(
      { error: `Bereich hat noch ${tableCount} Tisch(e). Bitte zuerst die Tische entfernen oder verschieben.` },
      { status: 409 }
    );
  }

  const [deleted] = await db
    .delete(areas)
    .where(and(eq(areas.id, id), eq(areas.restaurantId, ctx.restaurantId)))
    .returning();

  if (!deleted) return notFound("Area not found");

  await recordEvent(ctx, {
    action: "area.deleted",
    entity: { type: "area", id: deleted.id, label: deleted.name },
  });

  return Response.json({ success: true });
}
