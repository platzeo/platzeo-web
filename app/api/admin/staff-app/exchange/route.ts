import { db } from "@/lib/db";
import {
  staffLoginTokens,
  users,
  userRestaurants,
  restaurants,
  staffDevices,
  oauthTokens,
  oauthClients,
} from "@/lib/db/schema";
import { eq, and, isNull, gt } from "drizzle-orm";
import { hashToken, rateLimit, clientIp, generateSecureToken } from "@/lib/security";

/**
 * POST /api/admin/staff-app/exchange
 * Exchange a QR login token for a long-lived staff session bound to a device.
 * Body: { token, device: { fingerprint, name?, platform?, appVersion?, model? } }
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

  const body = await request.json();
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

  await db
    .update(staffLoginTokens)
    .set({ usedAt: new Date() })
    .where(eq(staffLoginTokens.id, loginToken.id));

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

  const [membership] = await db
    .select({ role: userRestaurants.role })
    .from(userRestaurants)
    .where(
      and(
        eq(userRestaurants.userId, loginToken.userId),
        eq(userRestaurants.restaurantId, loginToken.restaurantId)
      )
    )
    .limit(1);

  const [restaurant] = await db
    .select({ name: restaurants.name })
    .from(restaurants)
    .where(eq(restaurants.id, loginToken.restaurantId))
    .limit(1);

  // Upsert device: one device per (user, restaurant, fingerprint).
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

  let deviceRow = existingDevice;

  if (deviceRow?.lockedAt) {
    return Response.json(
      { error: "Device is locked. Contact your manager." },
      { status: 403 }
    );
  }

  const now = new Date();
  const deviceName = device.name?.slice(0, 100) ?? "";
  const platform = device.platform?.slice(0, 20) ?? "";
  const appVersion = device.appVersion?.slice(0, 20) ?? "";
  const model = device.model?.slice(0, 100) ?? "";

  if (!deviceRow) {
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
        lastSeenAt: now,
      })
      .returning();
    deviceRow = inserted;
  } else {
    await db
      .update(staffDevices)
      .set({
        name: deviceName || deviceRow.name,
        platform: platform || deviceRow.platform,
        appVersion: appVersion || deviceRow.appVersion,
        model: model || deviceRow.model,
        lastSeenAt: now,
      })
      .where(eq(staffDevices.id, deviceRow.id));
  }

  const sessionToken = `plz_staff_${generateSecureToken(32)}`;
  // Shortened to 30 days (from 90) to limit the impact of a stolen bearer.
  const sessionExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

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

  return Response.json({
    sessionToken,
    expiresAt: sessionExpiresAt.toISOString(),
    user: {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      role: membership?.role ?? user.role,
    },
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
