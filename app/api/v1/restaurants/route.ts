import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { restaurants, userRestaurants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { authenticateV1 } from "../_auth";

export async function GET(request: NextRequest) {
  const authResult = await authenticateV1(request);
  if (authResult instanceof Response) return authResult;

  const { userId } = authResult;

  // Fetch all restaurants the user has access to
  const rows = await db
    .select({
      slug: restaurants.slug,
      name: restaurants.name,
      plan: restaurants.plan,
      primaryColor: restaurants.primaryColor,
      themeMode: restaurants.themeMode,
    })
    .from(userRestaurants)
    .innerJoin(restaurants, eq(userRestaurants.restaurantId, restaurants.id))
    .where(eq(userRestaurants.userId, userId));

  return Response.json(rows);
}
