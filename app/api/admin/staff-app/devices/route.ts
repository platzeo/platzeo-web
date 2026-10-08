import { db } from "@/lib/db";
import { staffDevices, oauthTokens, users, userRestaurants, customRoles } from "@/lib/db/schema";
import { eq, and, isNull, gt, desc, sql } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { roleLabel } from "@/lib/permissions/roles";

/**
 * GET /api/admin/staff-app/devices
 * Lists every registered device for the current restaurant, grouped by user.
 * Each device includes its current active session count + last-seen timestamps.
 */
export async function GET() {
  const ctx = await authorize("devices.read");
  if (ctx instanceof Response) return ctx;

  const devices = await db
    .select({
      id: staffDevices.id,
      userId: staffDevices.userId,
      name: staffDevices.name,
      platform: staffDevices.platform,
      model: staffDevices.model,
      appVersion: staffDevices.appVersion,
      fingerprint: staffDevices.fingerprint,
      permissions: staffDevices.permissions,
      lockedAt: staffDevices.lockedAt,
      lockedReason: staffDevices.lockedReason,
      lastSeenAt: staffDevices.lastSeenAt,
      firstSeenAt: staffDevices.firstSeenAt,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      // The role in this restaurant, which is what the device acts with.
      userRole: userRestaurants.role,
      customRoleId: customRoles.id,
      customRoleName: customRoles.name,
    })
    .from(staffDevices)
    .innerJoin(users, eq(users.id, staffDevices.userId))
    .leftJoin(
      userRestaurants,
      and(
        eq(userRestaurants.userId, staffDevices.userId),
        eq(userRestaurants.restaurantId, staffDevices.restaurantId),
      ),
    )
    .leftJoin(
      customRoles,
      and(
        eq(customRoles.id, userRestaurants.customRoleId),
        eq(customRoles.restaurantId, userRestaurants.restaurantId),
      ),
    )
    .where(eq(staffDevices.restaurantId, ctx.restaurantId))
    .orderBy(desc(staffDevices.lastSeenAt));

  const now = new Date();
  const activeCounts = await db
    .select({
      deviceId: oauthTokens.deviceId,
      count: sql<number>`count(*)::int`,
    })
    .from(oauthTokens)
    .innerJoin(staffDevices, eq(staffDevices.id, oauthTokens.deviceId))
    .where(
      and(
        eq(staffDevices.restaurantId, ctx.restaurantId),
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
      userRole: d.customRoleId ? "custom" : d.userRole,
      roleLabel: d.customRoleId ? (d.customRoleName ?? "") : roleLabel(d.userRole),
      activeSessions: activeByDevice.get(d.id) ?? 0,
      locked: !!d.lockedAt,
    })),
  });
}
