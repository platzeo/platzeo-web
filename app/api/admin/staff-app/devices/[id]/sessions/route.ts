import { db } from "@/lib/db";
import { staffDevices, oauthTokens } from "@/lib/db/schema";
import { eq, and, desc } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";

/**
 * GET /api/admin/staff-app/devices/[id]/sessions
 * Lists every session (active + historical) that was issued to this device.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const [currentUser, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  if (!["platform_admin", "org_owner", "restaurant_owner", "restaurant_manager"].includes(currentUser.role)) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;

  const [device] = await db
    .select()
    .from(staffDevices)
    .where(and(eq(staffDevices.id, id), eq(staffDevices.restaurantId, restaurantId)))
    .limit(1);

  if (!device) {
    return Response.json({ error: "Device not found" }, { status: 404 });
  }

  const sessions = await db
    .select({
      id: oauthTokens.id,
      createdAt: oauthTokens.createdAt,
      expiresAt: oauthTokens.expiresAt,
      revokedAt: oauthTokens.revokedAt,
      lastSeenAt: oauthTokens.lastSeenAt,
    })
    .from(oauthTokens)
    .where(eq(oauthTokens.deviceId, device.id))
    .orderBy(desc(oauthTokens.createdAt));

  const now = new Date();
  return Response.json({
    sessions: sessions.map((s) => ({
      ...s,
      active: !s.revokedAt && s.expiresAt > now,
    })),
  });
}

/**
 * DELETE /api/admin/staff-app/devices/[id]/sessions
 * Revokes all active sessions for the device (kick-out) without locking it.
 */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const [currentUser, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  if (!["platform_admin", "org_owner", "restaurant_owner", "restaurant_manager"].includes(currentUser.role)) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;

  const [device] = await db
    .select()
    .from(staffDevices)
    .where(and(eq(staffDevices.id, id), eq(staffDevices.restaurantId, restaurantId)))
    .limit(1);

  if (!device) {
    return Response.json({ error: "Device not found" }, { status: 404 });
  }

  await db
    .update(oauthTokens)
    .set({ revokedAt: new Date() })
    .where(eq(oauthTokens.deviceId, device.id));

  return Response.json({ success: true });
}
