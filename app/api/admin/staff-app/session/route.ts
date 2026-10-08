import { db } from "@/lib/db";
import { oauthTokens, staffDevices } from "@/lib/db/schema";
import { eq, and, isNull } from "drizzle-orm";
import { hashToken } from "@/lib/security";
import {
  STAFF_APP_CLIENT_ID,
  STAFF_TOKEN_PREFIX,
  deviceIdentity,
} from "@/lib/permissions/identity";
import { overviewFor } from "@/lib/permissions/overview";

/**
 * GET /api/admin/staff-app/session
 * Header: Authorization: Bearer plz_staff_...
 *
 * The staff app calls this on start and when it comes back to the
 * foreground. It answers who the device acts for, in which restaurant, and
 * what the device may do there (`permissions`), so the app can hide the rest.
 * Updates last-seen on the session and the device.
 *
 * 401: the session is gone (expired, revoked, device removed, or the person
 *      is no longer in the restaurant's team). The app has to pair again.
 * 403 with `locked: true`: the device was locked in the admin.
 */
export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  const token = authHeader?.replace(/^Bearer\s+/i, "").trim();

  if (!token?.startsWith(STAFF_TOKEN_PREFIX)) {
    return Response.json({ error: "Invalid token", code: "UNAUTHENTICATED" }, { status: 401 });
  }

  const identity = await deviceIdentity(token);
  if (!identity || identity.kind !== "device") {
    // Tell a locked device apart from a dead session: the app shows a
    // different screen for it.
    const [row] = await db
      .select({ tokenId: oauthTokens.id, lockedAt: staffDevices.lockedAt })
      .from(oauthTokens)
      .innerJoin(staffDevices, eq(staffDevices.id, oauthTokens.deviceId))
      .where(
        and(
          eq(oauthTokens.accessToken, hashToken(token)),
          eq(oauthTokens.clientId, STAFF_APP_CLIENT_ID),
          isNull(oauthTokens.revokedAt),
        ),
      )
      .limit(1);
    if (row?.lockedAt) {
      await db
        .update(oauthTokens)
        .set({ revokedAt: new Date() })
        .where(eq(oauthTokens.id, row.tokenId));
      return Response.json({ error: "Device is locked", locked: true }, { status: 403 });
    }
    return Response.json({ error: "Session expired", code: "UNAUTHENTICATED" }, { status: 401 });
  }

  // Resolves the restaurant, the person's membership there and the device's
  // permission set: the same resolution every other route uses.
  const overview = await overviewFor(identity);
  if (!overview || !overview.restaurant) {
    return Response.json(
      {
        error: "Dieses Gerät ist keinem Teammitglied des Restaurants mehr zugeordnet.",
        code: "UNAUTHENTICATED",
      },
      { status: 401 },
    );
  }

  const now = new Date();
  await Promise.all([
    db.update(staffDevices).set({ lastSeenAt: now }).where(eq(staffDevices.id, identity.deviceId)),
    db.update(oauthTokens).set({ lastSeenAt: now }).where(eq(oauthTokens.id, identity.tokenId)),
  ]);

  return Response.json({
    user: {
      id: overview.user.id,
      email: overview.user.email,
      firstName: overview.user.firstName,
      lastName: overview.user.lastName,
      // The role in this restaurant: a built-in role key, or "custom".
      role: overview.role,
    },
    restaurant: {
      id: overview.restaurant.id,
      name: overview.restaurant.name,
      // Locked by the platform: every other call answers 403 TENANT_LOCKED.
      locked: overview.restaurant.locked,
    },
    device: {
      id: identity.deviceId,
      name: identity.deviceName,
      // The set chosen for this device; null means no limit beyond the role.
      permissions: identity.devicePermissions,
    },
    role: overview.role,
    roleLabel: overview.roleLabel,
    customRole: overview.customRole,
    // Effective permissions of this device, sorted. The app shows a feature
    // only if its key is in this list.
    permissions: overview.permissions,
    expiresAt: identity.tokenExpiresAt.toISOString(),
  });
}
