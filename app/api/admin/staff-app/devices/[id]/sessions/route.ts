import { db } from "@/lib/db";
import { staffDevices, oauthTokens } from "@/lib/db/schema";
import { eq, and, desc } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { isUuid } from "@/lib/permissions/access";
import { deviceManagementRefusal } from "@/lib/permissions/team";
import { recordEvent } from "@/lib/events";

/**
 * GET /api/admin/staff-app/devices/[id]/sessions
 * Lists every session (active + historical) that was issued to this device.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize("devices.read");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;

  // An id that is no uuid cannot be a device; asking the database would throw.
  const [device] = isUuid(id)
    ? await db
        .select()
        .from(staffDevices)
        .where(and(eq(staffDevices.id, id), eq(staffDevices.restaurantId, ctx.restaurantId)))
        .limit(1)
    : [];

  if (!device) {
    return notFound("Gerät nicht gefunden");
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
  const ctx = await authorize("devices.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;

  // An id that is no uuid cannot be a device; asking the database would throw.
  const [device] = isUuid(id)
    ? await db
        .select()
        .from(staffDevices)
        .where(and(eq(staffDevices.id, id), eq(staffDevices.restaurantId, ctx.restaurantId)))
        .limit(1)
    : [];

  if (!device) {
    return notFound("Gerät nicht gefunden");
  }

  // Not the device of somebody who holds more than the caller (VA-04).
  const refused = await deviceManagementRefusal(
    { userId: ctx.user.id, permissions: ctx.permissions },
    ctx.restaurantId,
    device.userId,
  );
  if (refused) return refused;

  await db
    .update(oauthTokens)
    .set({ revokedAt: new Date() })
    .where(eq(oauthTokens.deviceId, device.id));

  await recordEvent(ctx, {
    action: "device.sessions.revoked",
    entity: { type: "device", id: device.id, label: device.name || device.model || "Gerät" },
    reauthorize: { deviceId: device.id },
  });

  return Response.json({ success: true });
}
