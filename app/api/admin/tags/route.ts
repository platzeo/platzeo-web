import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { tags } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { requireRestaurantAuth, requireRole, STAFF_ADMIN_ROLES } from "@/lib/api-auth";

export async function GET() {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const result = await db
    .select()
    .from(tags)
    .where(eq(tags.restaurantId, restaurantId))
    .orderBy(tags.sortOrder);

  return Response.json(result);
}

export async function POST(request: NextRequest) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_ADMIN_ROLES);
  if (forbidden) return forbidden;

  const body = await request.json();
  const name = typeof body.name === "string" ? body.name.trim() : "";

  if (!name) {
    return Response.json({ error: "name is required" }, { status: 400 });
  }
  if (name.length > 100) {
    return Response.json({ error: "name too long" }, { status: 400 });
  }

  const existing = await db
    .select({ id: tags.id })
    .from(tags)
    .where(and(eq(tags.restaurantId, restaurantId), eq(tags.name, name)))
    .limit(1);
  if (existing.length > 0) {
    return Response.json({ error: "Tag mit diesem Namen existiert bereits" }, { status: 409 });
  }

  const [tag] = await db
    .insert(tags)
    .values({
      restaurantId,
      name,
      sortOrder: body.sortOrder ?? 0,
    })
    .returning();

  return Response.json(tag, { status: 201 });
}
