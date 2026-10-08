import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { resourceCategories } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
import {
  resourceCategoryUpdateSchema,
  zodFieldErrors,
} from "@/lib/validations";

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("resources.manage");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const { id } = await params;
  const body: unknown = await request.json().catch(() => null);
  const parsed = resourceCategoryUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 },
    );
  }

  // The schema fills in defaults for keys that were not sent (description,
  // icon), so only the keys the caller really sent are applied.
  const sent = new Set(Object.keys(body as Record<string, unknown>));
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

  const [updated] = await db
    .update(resourceCategories)
    .set(updates)
    .where(
      and(
        eq(resourceCategories.id, id),
        eq(resourceCategories.restaurantId, restaurantId),
      ),
    )
    .returning();

  if (!updated) return notFound("Not found");
  return Response.json(updated);
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("resources.manage");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const { id } = await params;
  const [deleted] = await db
    .delete(resourceCategories)
    .where(
      and(
        eq(resourceCategories.id, id),
        eq(resourceCategories.restaurantId, restaurantId),
      ),
    )
    .returning();

  if (!deleted) return notFound("Not found");
  return Response.json({ success: true });
}
