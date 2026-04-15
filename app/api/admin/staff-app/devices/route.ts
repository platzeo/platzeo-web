import { db } from "@/lib/db";
import { staffDevices, oauthTokens, users } from "@/lib/db/schema";
import { eq, and, isNull, gt, desc, sql } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";

/**
 * GET /api/admin/staff-app/devices
 * Lists every registered device for the current restaurant, grouped by user.
 * Each device includes its current active session count + last-seen timestamps.
 */
export async function GET() {
  const [currentUser, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  if (!["platform_admin", "org_owner", "restaurant_owner", "restaurant_manager"].includes(currentUser.role)) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  const devices = await db
    .select({
      id: staffDevices.id,
      userId: staffDevices.userId,
      name: staffDevices.name,
      platform: staffDevices.platform,
      model: staffDevices.model,
      appVersion: staffDevices.appVersion,
      fingerprint: staffDevices.fingerprint,
      lockedAt: staffDevices.lockedAt,
      lockedReason: staffDevices.lockedReason,
      lastSeenAt: staffDevices.lastSeenAt,
      firstSeenAt: staffDevices.firstSeenAt,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      userRole: users.role,
    })
    .from(staffDevices)
    .innerJoin(users, eq(users.id, staffDevices.userId))
    .where(eq(staffDevices.restaurantId, restaurantId))
    .orderBy(desc(staffDevices.lastSeenAt));

  const now = new Date();
  const activeCounts = await db
    .select({
      deviceId: oauthTokens.deviceId,
      count: sql<number>`count(*)::int`,
    })
    .from(oauthTokens)
    .where(
      and(
        eq(oauthTokens.clientId, "staff-app"),
        isNull(oauthTokens.revokedAt),
        gt(oauthTokens.expiresAt, now)
      )
    )
    .groupBy(oauthTokens.deviceId);

  const activeByDevice = new Map<string, number>();
  for (const row of activeCounts) {
    if (row.deviceId) activeByDevice.set(row.deviceId, row.count);
  }

  return Response.json({
    devices: devices.map((d) => ({
      ...d,
      activeSessions: activeByDevice.get(d.id) ?? 0,
      locked: !!d.lockedAt,
    })),
  });
}
