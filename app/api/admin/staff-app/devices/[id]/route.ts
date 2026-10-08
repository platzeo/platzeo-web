import { db } from "@/lib/db";
import { staffDevices, oauthTokens } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { devicePermissions, isUuid, membershipPermissions } from "@/lib/permissions/access";
import { DEVICE_PERMISSIONS, isPermission, type Permission } from "@/lib/permissions/catalogue";
import { grantCheck, loadMember } from "@/lib/permissions/team";

/**
 * PATCH /api/admin/staff-app/devices/[id]
 * Body: { locked?: boolean, reason?: string, name?: string, permissions?: string[] | null }
 * - Toggling locked revokes all active sessions for the device when locking.
 * - `permissions` is the set the device is limited to (decision R8): a list
 *   of permission keys a device may hold, or null for "everything the paired
 *   person's role allows on a device". It applies from the device's next
 *   request. Nobody can give a device more than they hold themselves.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize("devices.manage");
  if (ctx instanceof Response) return ctx;
  const currentUser = ctx.user;

  const { id } = await params;
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;

  const [device] = isUuid(id)
    ? await db
        .select()
        .from(staffDevices)
        .where(and(eq(staffDevices.id, id), eq(staffDevices.restaurantId, ctx.restaurantId)))
        .limit(1)
    : [];

  if (!device) {
    return notFound("Device not found");
  }

  const update: Record<string, unknown> = {};

  if (body.permissions !== undefined) {
    let next: Permission[] | null = null;
    if (body.permissions !== null) {
      if (!Array.isArray(body.permissions) || !body.permissions.every(isPermission)) {
        return Response.json(
          { error: "Unbekannte Berechtigung", code: "UNKNOWN_PERMISSION" },
          { status: 400 },
        );
      }
      const list = body.permissions as Permission[];
      const notForDevices = list.filter((p) => !DEVICE_PERMISSIONS.has(p));
      if (notForDevices.length > 0) {
        return Response.json(
          {
            error: "Diese Berechtigungen können einem Gerät nicht gegeben werden.",
            code: "NOT_A_DEVICE_PERMISSION",
            notForDevices,
          },
          { status: 400 },
        );
      }
      next = [...new Set(list)].sort();
    }
    // What the device would hold afterwards must be covered by the caller:
    // the named set, or with null everything the paired person may do on a
    // device.
    const member = await loadMember(ctx.restaurantId, device.userId);
    const afterwards = member ? devicePermissions(membershipPermissions(member), next) : new Set<Permission>();
    const denied = grantCheck(ctx.permissions, afterwards);
    if (denied) return denied;
    update.permissions = next;
  }

  if (typeof body.name === "string") {
    update.name = body.name.slice(0, 100);
  }

  if (typeof body.locked === "boolean") {
    if (body.locked) {
      update.lockedAt = new Date();
      update.lockedBy = currentUser.id;
      update.lockedReason = typeof body.reason === "string" ? body.reason.slice(0, 500) : null;

      await db
        .update(oauthTokens)
        .set({ revokedAt: new Date() })
        .where(eq(oauthTokens.deviceId, device.id));
    } else {
      update.lockedAt = null;
      update.lockedBy = null;
      update.lockedReason = null;
    }
  }

  if (Object.keys(update).length === 0) {
    return Response.json({ error: "No changes" }, { status: 400 });
  }

  const [updated] = await db
    .update(staffDevices)
    .set(update)
    .where(eq(staffDevices.id, device.id))
    .returning();

  return Response.json({ device: updated });
}

/**
 * DELETE /api/admin/staff-app/devices/[id]
 * Removes the device and revokes all its sessions.
 */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize("devices.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;

  const [device] = isUuid(id)
    ? await db
        .select()
        .from(staffDevices)
        .where(and(eq(staffDevices.id, id), eq(staffDevices.restaurantId, ctx.restaurantId)))
        .limit(1)
    : [];

  if (!device) {
    return notFound("Device not found");
  }

  await db
    .update(oauthTokens)
    .set({ revokedAt: new Date() })
    .where(eq(oauthTokens.deviceId, device.id));

  await db.delete(staffDevices).where(eq(staffDevices.id, device.id));

  return Response.json({ success: true });
}
