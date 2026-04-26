import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { resourceCategories } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import {
  requireRestaurantAuth,
  requireRole,
  STAFF_ADMIN_ROLES,
} from "@/lib/api-auth";
import {
  resourceCategoryUpdateSchema,
  zodFieldErrors,
} from "@/lib/validations";

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_ADMIN_ROLES);
  if (forbidden) return forbidden;

  const { id } = await params;
  const body = await request.json();
  const parsed = resourceCategoryUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 },
    );
  }

  const updates: Record<string, unknown> = { updatedAt: new Date() };
  for (const k of [
    "name",
    "slug",
    "description",
    "icon",
    "sortOrder",
    "isActive",
  ] as const) {
    if (parsed.data[k] !== undefined) updates[k] = parsed.data[k];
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

  if (!updated) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json(updated);
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_ADMIN_ROLES);
  if (forbidden) return forbidden;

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

  if (!deleted) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ success: true });
}
