import { db } from "@/lib/db";
import { users, userRestaurants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { requireRestaurantAuth, STAFF_ADMIN_ROLES } from "@/lib/api-auth";

/**
 * GET /api/admin/staff-app/team
 * List all team members for the current restaurant.
 */
export async function GET() {
  const [currentUser, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  if (!STAFF_ADMIN_ROLES.has(currentUser.role)) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  const members = await db
    .select({
      userId: userRestaurants.userId,
      role: userRestaurants.role,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
    })
    .from(userRestaurants)
    .innerJoin(users, eq(users.id, userRestaurants.userId))
    .where(eq(userRestaurants.restaurantId, restaurantId));

  return Response.json({ members });
}
