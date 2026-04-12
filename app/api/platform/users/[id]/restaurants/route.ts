import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { userRestaurants, restaurants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { requirePlatformAuth } from "@/lib/api-auth";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const [, errorRes] = await requirePlatformAuth();
  if (errorRes) return errorRes;

  const { id } = await params;

  const result = await db
    .select({
      restaurantId: userRestaurants.restaurantId,
      role: userRestaurants.role,
      restaurantName: restaurants.name,
      restaurantSlug: restaurants.slug,
    })
    .from(userRestaurants)
    .innerJoin(restaurants, eq(userRestaurants.restaurantId, restaurants.id))
    .where(eq(userRestaurants.userId, id));

  return Response.json(result);
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const [, errorRes] = await requirePlatformAuth();
  if (errorRes) return errorRes;

  const { id } = await params;
  const body = await request.json();

  if (!body.restaurantId) {
    return Response.json({ error: "restaurantId is required" }, { status: 400 });
  }

  const [assignment] = await db
    .insert(userRestaurants)
    .values({
      userId: id,
      restaurantId: body.restaurantId,
      role: body.role || "host",
    })
    .onConflictDoNothing()
    .returning();

  if (!assignment) {
    return Response.json({ error: "Assignment already exists" }, { status: 409 });
  }

  return Response.json(assignment, { status: 201 });
}
