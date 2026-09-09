import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { areas } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { requireRestaurantAuth, requireRole, STAFF_ADMIN_ROLES } from "@/lib/api-auth";

export async function GET() {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const result = await db
    .select()
    .from(areas)
    .where(eq(areas.restaurantId, restaurantId))
    .orderBy(areas.sortOrder);

  return Response.json(result);
}

export async function POST(request: NextRequest) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_ADMIN_ROLES);
  if (forbidden) return forbidden;

  const body = await request.json();

  if (!body.name) {
    return Response.json({ error: "name is required" }, { status: 400 });
  }

  const [area] = await db
    .insert(areas)
    .values({
      restaurantId,
      name: body.name,
      sortOrder: body.sortOrder ?? 0,
      isActive: body.isActive ?? true,
      isOnlineBookable: body.isOnlineBookable ?? true,
      color: body.color ?? null,
    })
    .returning();

  return Response.json(area, { status: 201 });
}
