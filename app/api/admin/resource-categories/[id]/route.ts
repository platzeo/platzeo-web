import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { resourceCategories } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { recordEvent, diff, touched } from "@/lib/events";
import { resourceCategoryUpdateSchema } from "@/lib/validations";
import { apiError, isUniqueViolation, isUuid, readJson, validationError } from "@/lib/api-errors";
import { slugTaken } from "../_lib/slug";

const NOT_FOUND = { error: "Kategorie nicht gefunden" };

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("resources.manage");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const { id } = await params;
  if (!isUuid(id)) return apiError("NOT_FOUND", NOT_FOUND);
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = resourceCategoryUpdateSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);

  // Only the keys the caller really sent are applied. The schema fills in
  // nothing for a missing key; this guard stays as the second line.
  const sent = new Set(Object.keys(body));
  const updates: Record<string, unknown> = { updatedAt: new Date() };
  for (const k of [
    "name",
    "slug",
    "description",
    "icon",
    "sortOrder",
    "isActive",
  ] as const) {
    if (sent.has(k) && parsed.data[k] !== undefined) updates[k] = parsed.data[k];
  }

  // The row as it was, for the audit diff.
  const [before] = await db
    .select()
    .from(resourceCategories)
    .where(
      and(
        eq(resourceCategories.id, id),
        eq(resourceCategories.restaurantId, restaurantId),
      ),
    )
    .limit(1);
  if (!before) return apiError("NOT_FOUND", NOT_FOUND);

  let updated: typeof resourceCategories.$inferSelect | undefined;
  try {
    [updated] = await db
      .update(resourceCategories)
      .set(updates)
      .where(
        and(
          eq(resourceCategories.id, id),
          eq(resourceCategories.restaurantId, restaurantId),
        ),
      )
      .returning();
  } catch (err) {
    if (isUniqueViolation(err)) return slugTaken(restaurantId, String(updates.slug ?? ""));
    console.error("updating a resource category failed", err);
    return apiError("INTERNAL_ERROR");
  }

  if (!updated) return apiError("NOT_FOUND", NOT_FOUND);

  await recordEvent(ctx, {
    action: "resource.category.updated",
    entity: { type: "resource_category", id: updated.id, label: updated.name },
    changes: [
      ...diff(before, updated, ["name", "slug", "icon", "sortOrder", "isActive"]),
      ...touched(before, updated, ["description"]),
    ],
  });

  return Response.json(updated);
}

/**
 * Deletes the category. Its activities stay: they lose the category
 * (`category_id` is set to null by the database) and show up without a
 * heading on the booking page.
 */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("resources.manage");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const { id } = await params;
  if (!isUuid(id)) return apiError("NOT_FOUND", NOT_FOUND);
  const [deleted] = await db
    .delete(resourceCategories)
    .where(
      and(
        eq(resourceCategories.id, id),
        eq(resourceCategories.restaurantId, restaurantId),
      ),
    )
    .returning();

  if (!deleted) return apiError("NOT_FOUND", NOT_FOUND);

  await recordEvent(ctx, {
    action: "resource.category.deleted",
    entity: { type: "resource_category", id: deleted.id, label: deleted.name },
  });

  return Response.json({ success: true });
}
