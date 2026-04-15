import { randomBytes } from "crypto";
import { db } from "@/lib/db";
import { staffLoginTokens, users, userRestaurants } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";
import { hashToken } from "@/lib/security";

/**
 * POST /api/admin/staff-app/generate
 * Generate a QR login token for a specific user to log into the staff app.
 * Body: { userId: string }
 * Only restaurant owners/managers can generate these tokens.
 */
export async function POST(request: Request) {
  const [currentUser, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  // Only owners and managers can generate staff login codes
  if (!["platform_admin", "org_owner", "restaurant_owner", "restaurant_manager"].includes(currentUser.role)) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json();
  const targetUserId = body.userId as string;

  if (!targetUserId) {
    return Response.json({ error: "userId is required" }, { status: 400 });
  }

  // Verify the target user belongs to this restaurant
  const membership = await db
    .select()
    .from(userRestaurants)
    .where(
      and(
        eq(userRestaurants.userId, targetUserId),
        eq(userRestaurants.restaurantId, restaurantId)
      )
    )
    .limit(1);

  if (membership.length === 0) {
    return Response.json({ error: "User not found in this restaurant" }, { status: 404 });
  }

  // Generate a cryptographically secure token
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes

  await db.insert(staffLoginTokens).values({
    token: hashToken(token),
    userId: targetUserId,
    restaurantId,
    createdBy: currentUser.id,
    expiresAt,
  });

  return Response.json({
    token,
    expiresAt: expiresAt.toISOString(),
    qrValue: `platzeo-staff://login?token=${token}`,
  });
}
