import { db } from "@/lib/db";
import { users, userRestaurants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";

/**
 * GET /api/admin/staff-app/team
 * The team members a device can be paired for. Kept for the Staff App page;
 * the full team list with roles and guard rails is GET /api/admin/team.
 */
export async function GET() {
  const ctx = await authorize("staff.read");
  if (ctx instanceof Response) return ctx;
  const restaurantId = ctx.restaurantId;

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
