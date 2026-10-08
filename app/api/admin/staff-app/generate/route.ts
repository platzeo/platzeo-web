import { randomBytes } from "crypto";
import { db } from "@/lib/db";
import { staffLoginTokens, staffDevices, users } from "@/lib/db/schema";
import { recordEvent } from "@/lib/events";
import { personName } from "@/lib/events/actor";
import { eq, and } from "drizzle-orm";
import { hashToken } from "@/lib/security";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { apiError, validationError } from "@/lib/api-errors";
import { devicePermissions, isUuid, membershipPermissions } from "@/lib/permissions/access";
import {
  DEVICE_PERMISSIONS,
  isPermission,
  sanitizePermissions,
  type Permission,
} from "@/lib/permissions/catalogue";
import {
  canManageMember,
  cannotManageMember,
  grantCheck,
  loadMember,
} from "@/lib/permissions/team";

/**
 * Reads the optional per-device permission set from a body (decision R8).
 * `undefined`: not sent. `null`: no limit beyond the person's role.
 * A list: exactly these, each of which must be something a device may hold.
 */
function parseDevicePermissions(
  input: unknown,
): { ok: true; value: Permission[] | null | undefined } | { ok: false; response: Response } {
  if (input === undefined) return { ok: true, value: undefined };
  if (input === null) return { ok: true, value: null };
  if (!Array.isArray(input)) {
    return {
      ok: false,
      response: validationError({ permissions: "Die Berechtigungen müssen als Liste angegeben werden." }),
    };
  }
  const unknown = input.filter((p) => !isPermission(p));
  if (unknown.length > 0) {
    return {
      ok: false,
      response: Response.json(
        { error: "Unbekannte Berechtigung", code: "UNKNOWN_PERMISSION", unknown },
        { status: 400 },
      ),
    };
  }
  const notForDevices = (input as Permission[]).filter((p) => !DEVICE_PERMISSIONS.has(p));
  if (notForDevices.length > 0) {
    return {
      ok: false,
      response: Response.json(
        {
          error: "Diese Berechtigungen können einem Gerät nicht gegeben werden.",
          code: "NOT_A_DEVICE_PERMISSION",
          notForDevices,
        },
        { status: 400 },
      ),
    };
  }
  return { ok: true, value: [...new Set(input as Permission[])].sort() };
}

/**
 * POST /api/admin/staff-app/generate
 * Create a QR login for the staff app.
 * Body: { userId, permissions? } to pair a new device for a team member,
 *       or { deviceId, permissions? } to pair an existing device again
 *       (the device row and its permission set are kept).
 *
 * `permissions` is the set the device is limited to: a list of permission
 * keys, or null for "everything the person's role allows on a device".
 *
 * Guard rails: only a browser session can call this (a device cannot mint
 * logins), and only for a team member who holds no more than the caller.
 * Otherwise pairing would be a way to borrow somebody else's rights.
 */
export async function POST(request: Request) {
  const ctx = await authorize("devices.pair");
  if (ctx instanceof Response) return ctx;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const targetDeviceId = typeof body?.deviceId === "string" ? body.deviceId : null;
  let targetUserId = typeof body?.userId === "string" ? body.userId : null;

  if (!targetDeviceId && !targetUserId) {
    return apiError("MISSING_PARAMETER", { error: "Bitte wählen Sie eine Person oder ein Gerät." });
  }
  const wanted = parseDevicePermissions(body?.permissions);
  if (!wanted.ok) return wanted.response;

  // The set the device ends up with. Pairing an existing device again without
  // naming a set keeps the one it has.
  let deviceSet: Permission[] | null = wanted.value ?? null;
  // Name of the device that is paired again, for the audit entry.
  let rePairedDevice: string | null = null;

  if (targetDeviceId) {
    const [device] = isUuid(targetDeviceId)
      ? await db
          .select()
          .from(staffDevices)
          .where(and(eq(staffDevices.id, targetDeviceId), eq(staffDevices.restaurantId, ctx.restaurantId)))
          .limit(1)
      : [];

    if (!device) return notFound("Gerät nicht gefunden");
    if (wanted.value === undefined) {
      deviceSet = device.permissions === null ? null : sanitizePermissions(device.permissions);
    }
    if (device.lockedAt) {
      return apiError("DEVICE_LOCKED", {
        status: 409,
        error: "Dieses Gerät ist gesperrt. Bitte entsperren Sie es, bevor Sie es neu anmelden.",
      });
    }
    targetUserId = device.userId;
    rePairedDevice = device.name || device.model || "Gerät";
  }

  // The person must be a member of THIS restaurant. Anybody else, including
  // members of other restaurants, is "not found".
  const member = await loadMember(ctx.restaurantId, targetUserId!);
  if (!member) return notFound("Diese Person gehört nicht zum Team des Restaurants.");

  // No login for somebody who holds more than the caller.
  if (!canManageMember(ctx.permissions, member)) return cannotManageMember();

  // And no device set beyond what the caller holds.
  if (wanted.value) {
    const denied = grantCheck(ctx.permissions, wanted.value);
    if (denied) return denied;
  }

  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000);

  await db.insert(staffLoginTokens).values({
    token: hashToken(token),
    userId: targetUserId!,
    restaurantId: ctx.restaurantId,
    createdBy: ctx.user.id,
    deviceId: targetDeviceId,
    permissions: deviceSet,
    expiresAt,
  });

  // Audit: who the code is for and, when it pairs a device again, which one.
  // Never the token.
  const [person] = await db
    .select({ id: users.id, firstName: users.firstName, lastName: users.lastName, email: users.email })
    .from(users)
    .where(eq(users.id, targetUserId!))
    .limit(1)
    .catch(() => []);
  await recordEvent(ctx, {
    action: "device.pairing.created",
    entity: {
      type: targetDeviceId ? "device" : "user",
      id: targetDeviceId ?? targetUserId,
      label: rePairedDevice ? `${personName(person)} (${rePairedDevice})` : personName(person),
    },
  });

  // What the device will be able to do, for the confirmation screen.
  const effective = [
    ...devicePermissions(membershipPermissions(member), deviceSet),
  ].sort();

  return Response.json({
    token,
    expiresAt: expiresAt.toISOString(),
    qrValue: `platzeo-staff://login?token=${token}`,
    deviceId: targetDeviceId,
    permissions: deviceSet,
    effectivePermissions: effective,
  });
}
