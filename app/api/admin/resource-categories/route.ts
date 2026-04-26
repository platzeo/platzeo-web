import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { resourceCategories } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import {
  requireRestaurantAuth,
  requireRole,
  STAFF_ADMIN_ROLES,
} from "@/lib/api-auth";
import { resourceCategorySchema, zodFieldErrors } from "@/lib/validations";

export async function GET() {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const rows = await db
    .select()
    .from(resourceCategories)
    .where(eq(resourceCategories.restaurantId, restaurantId))
    .orderBy(resourceCategories.sortOrder, resourceCategories.name);

  return Response.json(rows);
}

export async function POST(request: NextRequest) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_ADMIN_ROLES);
  if (forbidden) return forbidden;

  const body = await request.json();
  const parsed = resourceCategorySchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 },
    );
  }

  const [created] = await db
    .insert(resourceCategories)
    .values({
      restaurantId,
      name: parsed.data.name,
      slug: parsed.data.slug,
      description: parsed.data.description ?? "",
      icon: parsed.data.icon ?? "Gamepad2",
      sortOrder: parsed.data.sortOrder ?? 0,
      isActive: parsed.data.isActive ?? true,
    })
    .returning();

  return Response.json(created, { status: 201 });
}
