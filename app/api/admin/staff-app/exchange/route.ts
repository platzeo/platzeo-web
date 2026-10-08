import { db } from "@/lib/db";
import {
  staffLoginTokens,
  users,
  restaurants,
  staffDevices,
  oauthTokens,
  oauthClients,
} from "@/lib/db/schema";
import { eq, and, isNull, gt } from "drizzle-orm";
import { hashToken, rateLimit, clientIp, generateSecureToken } from "@/lib/security";
import { devicePermissions, membershipPermissions } from "@/lib/permissions/access";
import { sanitizePermissions } from "@/lib/permissions/catalogue";
import { roleLabel } from "@/lib/permissions/roles";
import { loadMember } from "@/lib/permissions/team";
import { recordEvent } from "@/lib/events";

/**
 * POST /api/admin/staff-app/exchange
 * Exchange a QR login token for a long-lived staff session bound to a device.
 * Body: { token, device: { fingerprint, name?, platform?, appVersion?, model? } }
 *
 * No login is needed: the one-time token is the credential. The device gets
 * the permission set that was chosen when the QR code was made, and the
 * answer lists what it may do (`permissions`).
 */
export async function POST(request: Request) {
  // Rate-limit QR-code exchanges per IP to make brute-forcing the 64-char
  // hex token infeasible and to bound DoS against the login table.
  const ip = clientIp(request);
  const rl = rateLimit(`staff-exchange:${ip}`, 10, 60_000);
  if (!rl.ok) {
    return Response.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfter) } }
    );
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const token = body.token as string;
  const device = (body.device ?? {}) as {
    fingerprint?: string;
    name?: string;
    platform?: string;
    appVersion?: string;
    model?: string;
  };

  if (!token || typeof token !== "string") {
    return Response.json({ error: "Token is required" }, { status: 400 });
  }
  if (!device.fingerprint || typeof device.fingerprint !== "string") {
    return Response.json({ error: "Device fingerprint is required" }, { status: 400 });
  }

  const [loginToken] = await db
    .select()
    .from(staffLoginTokens)
    .where(
      and(
        eq(staffLoginTokens.token, hashToken(token)),
        isNull(staffLoginTokens.usedAt),
        gt(staffLoginTokens.expiresAt, new Date())
      )
    )
    .limit(1);

  if (!loginToken) {
    return Response.json({ error: "Invalid or expired token" }, { status: 401 });
  }

  // Claim the token in one statement, so two tablets scanning the same code
  // at the same moment cannot both get a session.
  const [claimed] = await db
    .update(staffLoginTokens)
    .set({ usedAt: new Date() })
    .where(and(eq(staffLoginTokens.id, loginToken.id), isNull(staffLoginTokens.usedAt)))
    .returning({ id: staffLoginTokens.id });
  if (!claimed) {
    return Response.json({ error: "Invalid or expired token" }, { status: 401 });
  }

  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      firstName: users.firstName,
      lastName: users.lastName,
      role: users.role,
    })
    .from(users)
    .where(eq(users.id, loginToken.userId))
    .limit(1);

  if (!user) {
    return Response.json({ error: "User not found" }, { status: 404 });
  }

  // A device only ever acts for a member of its restaurant. If the person
  // was removed between making the QR code and scanning it, there is nothing
  // to sign in to.
  const membership = await loadMember(loginToken.restaurantId, loginToken.userId);
  if (!membership) {
    return Response.json(
      { error: "Diese Person gehört nicht mehr zum Team des Restaurants." },
      { status: 403 }
    );
  }
  const deviceSet =
    loginToken.permissions === null ? null : sanitizePermissions(loginToken.permissions);

  const [restaurant] = await db
    .select({ name: restaurants.name, orgId: restaurants.orgId })
    .from(restaurants)
    .where(eq(restaurants.id, loginToken.restaurantId))
    .limit(1);

  const now = new Date();
  const deviceName = device.name?.slice(0, 100) ?? "";
  const platform = device.platform?.slice(0, 20) ?? "";
  const appVersion = device.appVersion?.slice(0, 20) ?? "";
  const model = device.model?.slice(0, 100) ?? "";

  let deviceRow:
    | typeof staffDevices.$inferSelect
    | undefined;

  if (loginToken.deviceId) {
    // Re-authentication flow: token is bound to a specific device row. Keep
    // its id (so permissions remain attached) and update the fingerprint
    // plus metadata to match the scanning tablet.
    const [target] = await db
      .select()
      .from(staffDevices)
      .where(
        and(
          eq(staffDevices.id, loginToken.deviceId),
          eq(staffDevices.restaurantId, loginToken.restaurantId)
        )
      )
      .limit(1);

    if (!target) {
      return Response.json({ error: "Device not found" }, { status: 404 });
    }
    if (target.lockedAt) {
      return Response.json(
        { error: "Device is locked. Contact your manager." },
        { status: 403 }
      );
    }

    if (target.fingerprint !== device.fingerprint) {
      // Another row already owns this fingerprint for the same user —
      // remove it so the unique index doesn't block the update.
      const [collision] = await db
        .select()
        .from(staffDevices)
        .where(
          and(
            eq(staffDevices.userId, target.userId),
            eq(staffDevices.restaurantId, target.restaurantId),
            eq(staffDevices.fingerprint, device.fingerprint)
          )
        )
        .limit(1);

      if (collision && collision.id !== target.id) {
        await db
          .update(oauthTokens)
          .set({ revokedAt: now })
          .where(eq(oauthTokens.deviceId, collision.id));
        await db.delete(staffDevices).where(eq(staffDevices.id, collision.id));
      }
    }

    // Revoke prior sessions — the old tablet (or prior pairing) must not
    // keep working after re-authentication.
    await db
      .update(oauthTokens)
      .set({ revokedAt: now })
      .where(eq(oauthTokens.deviceId, target.id));

    const [updated] = await db
      .update(staffDevices)
      .set({
        fingerprint: device.fingerprint,
        name: deviceName || target.name,
        platform: platform || target.platform,
        appVersion: appVersion || target.appVersion,
        model: model || target.model,
        permissions: deviceSet,
        lastSeenAt: now,
      })
      .where(eq(staffDevices.id, target.id))
      .returning();
    deviceRow = updated;
  } else {
    // New-device onboarding: upsert by fingerprint under the user.
    const [existingDevice] = await db
      .select()
      .from(staffDevices)
      .where(
        and(
          eq(staffDevices.userId, loginToken.userId),
          eq(staffDevices.restaurantId, loginToken.restaurantId),
          eq(staffDevices.fingerprint, device.fingerprint)
        )
      )
      .limit(1);

    if (existingDevice?.lockedAt) {
      return Response.json(
        { error: "Device is locked. Contact your manager." },
        { status: 403 }
      );
    }

    if (!existingDevice) {
      const [inserted] = await db
        .insert(staffDevices)
        .values({
          userId: loginToken.userId,
          restaurantId: loginToken.restaurantId,
          fingerprint: device.fingerprint,
          name: deviceName,
          platform,
          appVersion,
          model,
          permissions: deviceSet,
          lastSeenAt: now,
        })
        .returning();
      deviceRow = inserted;
    } else {
      await db
        .update(staffDevices)
        .set({
          name: deviceName || existingDevice.name,
          platform: platform || existingDevice.platform,
          appVersion: appVersion || existingDevice.appVersion,
          model: model || existingDevice.model,
          permissions: deviceSet,
          lastSeenAt: now,
        })
        .where(eq(staffDevices.id, existingDevice.id));
      deviceRow = existingDevice;
    }
  }

  if (!deviceRow) {
    return Response.json({ error: "Device upsert failed" }, { status: 500 });
  }

  const sessionToken = `plz_staff_${generateSecureToken(32)}`;
  // 1 year - staff tablets stay logged in long-term; a stolen bearer is
  // mitigated via manual device lock (staffDevices.lockedAt) from the admin UI.
  const sessionExpiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);

  const existingClient = await db
    .select()
    .from(oauthClients)
    .where(eq(oauthClients.clientId, "staff-app"))
    .limit(1);

  if (existingClient.length === 0) {
    await db.insert(oauthClients).values({
      clientId: "staff-app",
      name: "platzeo Staff App",
      redirectUris: [],
    });
  }

  await db.insert(oauthTokens).values({
    clientId: "staff-app",
    userId: loginToken.userId,
    accessToken: hashToken(sessionToken),
    scope: "staff",
    deviceId: deviceRow.id,
    lastSeenAt: now,
    expiresAt: sessionExpiresAt,
  });

  // Audit: the person the code was made for paired this device. Every call
  // here redeems a pairing code; a running session is never refreshed here.
  await recordEvent(
    { user },
    {
      action: "device.paired",
      restaurantId: loginToken.restaurantId,
      organisationId: restaurant?.orgId ?? null,
      entity: {
        type: "device",
        id: deviceRow.id,
        label: deviceName || deviceRow.name || model || deviceRow.model || "Gerät",
      },
      ...(loginToken.deviceId ? { meta: { rePaired: true } } : {}),
    },
  );

  return Response.json({
    sessionToken,
    expiresAt: sessionExpiresAt.toISOString(),
    user: {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      // The role in THIS restaurant; "custom" for a custom role.
      role: membership.customRoleId ? "custom" : membership.role,
    },
    roleLabel: membership.customRoleId
      ? (membership.customRoleName ?? "")
      : roleLabel(membership.role),
    // What this device may do. The app hides everything else; the server
    // checks every request anyway.
    permissions: [...devicePermissions(membershipPermissions(membership), deviceSet)].sort(),
    restaurant: {
      id: loginToken.restaurantId,
      name: restaurant?.name ?? "",
    },
    device: {
      id: deviceRow.id,
      name: deviceRow.name,
    },
  });
}
