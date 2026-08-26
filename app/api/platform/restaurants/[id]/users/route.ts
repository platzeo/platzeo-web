import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { userRestaurants, users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { requirePlatformScope } from "@/lib/api-auth";
import { restaurantInScope } from "@/lib/account";

/** GET /api/platform/restaurants/[id]/users - staff attached to a restaurant. */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const [scope, errorRes] = await requirePlatformScope();
  if (errorRes) return errorRes;

  const { id } = await params;

  if (!(await restaurantInScope(scope, id))) {
    return Response.json({ error: "Restaurant nicht gefunden" }, { status: 404 });
  }

  const result = await db
    .select({
      userId: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      role: userRestaurants.role,
      accountRole: users.role,
      lastLoginAt: users.lastLoginAt,
    })
    .from(userRestaurants)
    .innerJoin(users, eq(userRestaurants.userId, users.id))
    .where(eq(userRestaurants.restaurantId, id))
    .orderBy(users.lastName, users.firstName);

  return Response.json(result);
}
