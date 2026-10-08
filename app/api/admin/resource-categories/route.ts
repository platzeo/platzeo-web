import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { resourceCategories } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { resourceCategorySchema } from "@/lib/validations";
import { recordEvent } from "@/lib/events";
import { apiError, isUniqueViolation, readJson, validationError } from "@/lib/api-errors";
import { slugTaken } from "./_lib/slug";

export async function GET() {
  const ctx = await authorize("resources.read");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const rows = await db
    .select()
    .from(resourceCategories)
    .where(eq(resourceCategories.restaurantId, restaurantId))
    .orderBy(resourceCategories.sortOrder, resourceCategories.name);

  return Response.json(rows);
}

export async function POST(request: NextRequest) {
  const ctx = await authorize("resources.manage");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = resourceCategorySchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);

  let created: typeof resourceCategories.$inferSelect;
  try {
    [created] = await db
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
  } catch (err) {
    // Two categories of one restaurant cannot share a slug (unique index).
    if (isUniqueViolation(err)) return slugTaken(restaurantId, parsed.data.slug);
    console.error("creating a resource category failed", err);
    return apiError("INTERNAL_ERROR");
  }

  await recordEvent(ctx, {
    action: "resource.category.created",
    entity: { type: "resource_category", id: created.id, label: created.name },
  });

  return Response.json(created, { status: 201 });
}
