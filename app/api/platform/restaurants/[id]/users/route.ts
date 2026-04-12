import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { userRestaurants, users } from "@/lib/db/schema";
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
      userId: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      role: userRestaurants.role,
    })
    .from(userRestaurants)
    .innerJoin(users, eq(userRestaurants.userId, users.id))
    .where(eq(userRestaurants.restaurantId, id));

  return Response.json(result);
}
