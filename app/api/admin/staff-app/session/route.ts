import { db } from "@/lib/db";
import { oauthTokens, users, userRestaurants, restaurants } from "@/lib/db/schema";
import { eq, and, isNull, gt } from "drizzle-orm";

/**
 * GET /api/admin/staff-app/session
 * Validate a staff app session token and return user info.
 * Header: Authorization: Bearer plz_staff_...
 */
export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  const token = authHeader?.replace("Bearer ", "");

  if (!token?.startsWith("plz_staff_")) {
    return Response.json({ error: "Invalid token" }, { status: 401 });
  }

  const [session] = await db
    .select()
    .from(oauthTokens)
    .where(
      and(
        eq(oauthTokens.accessToken, token),
        eq(oauthTokens.clientId, "staff-app"),
        isNull(oauthTokens.revokedAt),
        gt(oauthTokens.expiresAt, new Date())
      )
    )
    .limit(1);

  if (!session) {
    return Response.json({ error: "Session expired" }, { status: 401 });
  }

  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      firstName: users.firstName,
      lastName: users.lastName,
      role: users.role,
    })
    .from(users)
    .where(eq(users.id, session.userId))
    .limit(1);

  if (!user) {
    return Response.json({ error: "User not found" }, { status: 404 });
  }

  // Get the first restaurant assignment for this user
  const [membership] = await db
    .select({
      restaurantId: userRestaurants.restaurantId,
      role: userRestaurants.role,
    })
    .from(userRestaurants)
    .where(eq(userRestaurants.userId, session.userId))
    .limit(1);

  let restaurantName = "";
  if (membership) {
    const [restaurant] = await db
      .select({ name: restaurants.name })
      .from(restaurants)
      .where(eq(restaurants.id, membership.restaurantId))
      .limit(1);
    restaurantName = restaurant?.name ?? "";
  }

  return Response.json({
    user: {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      role: membership?.role ?? user.role,
    },
    restaurant: {
      id: membership?.restaurantId ?? null,
      name: restaurantName,
    },
  });
}
