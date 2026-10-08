import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { tags, tables } from "@/lib/db/schema";
import { eq, and, ne } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { recordEvent, diff } from "@/lib/events";

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize("tables.manage");
  if (ctx instanceof Response) return ctx;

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
          eq(tags.restaurantId, ctx.restaurantId),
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

  // The row as it was, for the audit diff.
  const [before] = await db
    .select()
    .from(tags)
    .where(and(eq(tags.id, id), eq(tags.restaurantId, ctx.restaurantId)))
    .limit(1);

  const [updated] = await db
    .update(tags)
    .set(updates)
    .where(and(eq(tags.id, id), eq(tags.restaurantId, ctx.restaurantId)))
    .returning();

  if (!updated) {
    return notFound("Tag not found");
  }

  await recordEvent(ctx, {
    action: "tag.updated",
    entity: { type: "tag", id: updated.id, label: updated.name },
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

  const [deleted] = await db
    .delete(tags)
    .where(and(eq(tags.id, id), eq(tags.restaurantId, ctx.restaurantId)))
    .returning();

  if (!deleted) {
    return notFound("Tag not found");
  }

  await recordEvent(ctx, {
    action: "tag.deleted",
    entity: { type: "tag", id: deleted.id, label: deleted.name },
  });

  // Remove the deleted tag ID from any tables that reference it
  const affected = await db
    .select({ id: tables.id, tags: tables.tags })
    .from(tables)
    .where(eq(tables.restaurantId, ctx.restaurantId));

  for (const row of affected) {
    const current = (row.tags as string[]) ?? [];
    if (current.includes(id)) {
      await db
        .update(tables)
        .set({ tags: current.filter((t) => t !== id) })
        .where(and(eq(tables.id, row.id), eq(tables.restaurantId, ctx.restaurantId)));
    }
  }

  return Response.json({ success: true });
}
