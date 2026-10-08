import { hasVisibleCharacter } from "@/lib/visible-text";
import { db } from "@/lib/db";
import { staffDevices, oauthTokens } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { apiError, validationError } from "@/lib/api-errors";
import { devicePermissions, isUuid, membershipPermissions } from "@/lib/permissions/access";
import { DEVICE_PERMISSIONS, isPermission, type Permission } from "@/lib/permissions/catalogue";
import { deviceManagementRefusal, grantCheck, loadMember } from "@/lib/permissions/team";
import { recordEvent, change, diff, type Change } from "@/lib/events";
import { removePushTokensOfDevices } from "@/lib/events/push/tokens";

/** No own set: the device may do what the paired person's role allows. */
const ROLE_SET_LABEL = "Alle Rechte der Rolle";

/** A change of the device's permission set for the audit entry: added and removed keys. */
function permissionSetChanges(
  before: readonly string[] | null,
  after: readonly string[] | null,
): Change[] {
  if (before === null || after === null) {
    return change("permissions", before ?? ROLE_SET_LABEL, after ?? ROLE_SET_LABEL);
  }
  const added = after.filter((p) => !before.includes(p));
  const removed = before.filter((p) => !after.includes(p));
  return [
    ...(added.length > 0 ? change("permissionsAdded", null, added) : []),
    ...(removed.length > 0 ? change("permissionsRemoved", removed, null) : []),
  ];
}

/**
 * PATCH /api/admin/staff-app/devices/[id]
 * Body: { locked?: boolean, reason?: string, name?: string, permissions?: string[] | null }
 * - Toggling locked revokes all active sessions for the device when locking.
 * - Nobody changes the device of a person who holds more than they do
 *   (403 CANNOT_MANAGE_MEMBER), as in the team routes.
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
    return notFound("Gerät nicht gefunden");
  }

  // Not the device of somebody who holds more than the caller (VA-04).
  const refused = await deviceManagementRefusal(
    { userId: ctx.user.id, permissions: ctx.permissions },
    ctx.restaurantId,
    device.userId,
  );
  if (refused) return refused;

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

  if (body.name !== undefined) {
    // A device without a name cannot be told from the others in the list.
    const name = typeof body.name === "string" ? body.name.trim() : "";
    // Nor can one whose name shows nothing (zero-width characters, V2M-D7).
    if (name === "" || name.length > 100 || !hasVisibleCharacter(name)) {
      return validationError({ name: "Bitte geben Sie dem Gerät einen Namen mit höchstens 100 Zeichen." });
    }
    update.name = name;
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
      // A locked device is not notified any more.
      await removePushTokensOfDevices([device.id]);
    } else {
      update.lockedAt = null;
      update.lockedBy = null;
      update.lockedReason = null;
    }
  }

  if (Object.keys(update).length === 0) {
    return apiError("NO_CHANGES");
  }

  const [updated] = await db
    .update(staffDevices)
    .set(update)
    .where(eq(staffDevices.id, device.id))
    .returning();

  if (updated) {
    // One entry per request, named after what matters most:
    // locked, then the permission set, then unlocked, then the rest.
    const locking = body.locked === true;
    const unlocking = body.locked === false && !!device.lockedAt;
    const permissionChanges = permissionSetChanges(device.permissions, updated.permissions);
    const changes = [
      ...(locking ? change("locked", !!device.lockedAt, true) : []),
      ...(locking ? change("lockedReason", null, updated.lockedReason) : []),
      ...(unlocking ? change("locked", true, false) : []),
      ...permissionChanges,
      ...diff(device, updated, ["name"]),
    ];
    await recordEvent(ctx, {
      action: locking
        ? "device.locked"
        : permissionChanges.length > 0
          ? "device.permissions.updated"
          : unlocking
            ? "device.unlocked"
            : "device.updated",
      entity: { type: "device", id: device.id, label: updated.name || updated.model || "Gerät" },
      // Locking ended the sessions even when the row looks the same as before.
      ...(locking && changes.length === 0 ? {} : { changes }),
      ...(locking || permissionChanges.length > 0 ? { reauthorize: { deviceId: device.id } } : {}),
    });
  }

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

  await db.delete(staffDevices).where(eq(staffDevices.id, device.id));

  // The push token went with the device row (cascade).
  await recordEvent(ctx, {
    action: "device.removed",
    entity: { type: "device", id: device.id, label: device.name || device.model || "Gerät" },
    reauthorize: { deviceId: device.id },
  });

  return Response.json({ success: true });
}
