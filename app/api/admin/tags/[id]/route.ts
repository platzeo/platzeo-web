import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { tags, tables } from "@/lib/db/schema";
import { and, eq, ne } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { apiError, isUuid, readJson, validationError } from "@/lib/api-errors";
import { recordEvent, diff } from "@/lib/events";
import { sameName, tagNamesLock, takenOnClash } from "@/lib/area-names";

const NAME_REQUIRED = "Bitte geben Sie einen Namen ein.";
const NAME_TOO_LONG = "Der Name darf höchstens 100 Zeichen lang sein.";
const NAME_TAKEN = "Es gibt bereits ein Merkmal mit diesem Namen.";
const SORT_INVALID = "Die Reihenfolge muss eine ganze Zahl sein.";

/** `sort_order` is a smallint: anything else used to end in a database error. */
function isSortOrder(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && Math.abs(value) <= 32767;
}
const TAG_NOT_FOUND = "Merkmal nicht gefunden";

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize("tables.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  if (!isUuid(id)) return apiError("NOT_FOUND", { error: TAG_NOT_FOUND });
  const body = await readJson(request);
  if (body instanceof Response) return body;

  const updates: Partial<typeof tags.$inferInsert> = {};
  if (body.name !== undefined) {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return validationError({ name: NAME_REQUIRED });
    if (name.length > 100) return validationError({ name: NAME_TOO_LONG });
    updates.name = name;
  }
  if (body.sortOrder !== undefined) {
    if (!isSortOrder(body.sortOrder)) return validationError({ sortOrder: SORT_INVALID });
    updates.sortOrder = body.sortOrder;
  }
  // Nothing to write: an UPDATE without columns is a database error.
  if (Object.keys(updates).length === 0) return apiError("NO_CHANGES");

  // Check of the name and write under one lock, so that a rename and a new
  // tag at the same moment cannot both take one name (S2RA-2).
  // The unique index on the names (0068) answers a clash the check missed.
  const result = await takenOnClash(() => db.transaction(async (tx) => {
    const newName = updates.name;
    if (newName !== undefined) {
      await tx.execute(tagNamesLock(ctx.restaurantId));
      const [clash] = await tx
        .select({ id: tags.id })
        .from(tags)
        .where(
          and(
            eq(tags.restaurantId, ctx.restaurantId),
            sameName(tags.name, newName),
            ne(tags.id, id),
          ),
        )
        .limit(1);
      if (clash) return "taken" as const;
    }

    // The row as it was, for the audit diff.
    const [before] = await tx
      .select()
      .from(tags)
      .where(and(eq(tags.id, id), eq(tags.restaurantId, ctx.restaurantId)))
      .limit(1);

    const [updated] = await tx
      .update(tags)
      .set(updates)
      .where(and(eq(tags.id, id), eq(tags.restaurantId, ctx.restaurantId)))
      .returning();
    return updated ? { before, updated } : null;
  }));

  if (result === "taken") {
    return apiError("NAME_TAKEN", { error: NAME_TAKEN, errors: { name: NAME_TAKEN } });
  }
  if (!result) return apiError("NOT_FOUND", { error: TAG_NOT_FOUND });
  const { before, updated } = result;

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
  if (!isUuid(id)) return apiError("NOT_FOUND", { error: TAG_NOT_FOUND });

  const [deleted] = await db
    .delete(tags)
    .where(and(eq(tags.id, id), eq(tags.restaurantId, ctx.restaurantId)))
    .returning();

  if (!deleted) return apiError("NOT_FOUND", { error: TAG_NOT_FOUND });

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
