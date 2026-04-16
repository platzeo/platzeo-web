import { randomBytes } from "crypto";
import { db } from "@/lib/db";
import { staffLoginTokens, staffDevices, userRestaurants } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";
import { hashToken } from "@/lib/security";

/**
 * POST /api/admin/staff-app/generate
 * Generate a QR login token for the staff app.
 * Body: { userId: string } to onboard a new device for a user,
 *       or { deviceId: string } to re-authenticate an existing device
 *       (keeps the staffDevices row — and any permissions bound to it).
 * Only restaurant owners/managers can generate these tokens.
 */
export async function POST(request: Request) {
  const [currentUser, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  if (!["platform_admin", "org_owner", "restaurant_owner", "restaurant_manager"].includes(currentUser.role)) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json();
  const targetDeviceId = typeof body.deviceId === "string" ? body.deviceId : null;
  let targetUserId = typeof body.userId === "string" ? body.userId : null;

  if (!targetDeviceId && !targetUserId) {
    return Response.json({ error: "userId or deviceId is required" }, { status: 400 });
  }

  if (targetDeviceId) {
    const [device] = await db
      .select()
      .from(staffDevices)
      .where(and(eq(staffDevices.id, targetDeviceId), eq(staffDevices.restaurantId, restaurantId)))
      .limit(1);

    if (!device) {
      return Response.json({ error: "Device not found" }, { status: 404 });
    }
    if (device.lockedAt) {
      return Response.json(
        { error: "Device is locked. Unlock it before re-authenticating." },
        { status: 409 }
      );
    }
    targetUserId = device.userId;
  } else {
    const membership = await db
      .select()
      .from(userRestaurants)
      .where(
        and(
          eq(userRestaurants.userId, targetUserId!),
          eq(userRestaurants.restaurantId, restaurantId)
        )
      )
      .limit(1);

    if (membership.length === 0) {
      return Response.json({ error: "User not found in this restaurant" }, { status: 404 });
    }
  }

  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000);

  await db.insert(staffLoginTokens).values({
    token: hashToken(token),
    userId: targetUserId!,
    restaurantId,
    createdBy: currentUser.id,
    deviceId: targetDeviceId,
    expiresAt,
  });

  return Response.json({
    token,
    expiresAt: expiresAt.toISOString(),
    qrValue: `platzeo-staff://login?token=${token}`,
    deviceId: targetDeviceId,
  });
}
