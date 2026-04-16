import { db } from "@/lib/db";
import {
  oauthTokens,
  users,
  userRestaurants,
  restaurants,
  staffDevices,
} from "@/lib/db/schema";
import { eq, and, isNull, gt } from "drizzle-orm";
import { hashToken } from "@/lib/security";

/**
 * GET /api/admin/staff-app/session
 * Validate a staff app session token and return user + device + restaurant info.
 * Updates last_seen on both the session and the device.
 * Header: Authorization: Bearer plz_staff_...
 */
export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  const token = authHeader?.replace("Bearer ", "");

  if (!token?.startsWith("plz_staff_")) {
    return Response.json({ error: "Invalid token" }, { status: 401 });
  }

  const [session] = await db
    .select()
    .from(oauthTokens)
    .where(
      and(
        eq(oauthTokens.accessToken, hashToken(token)),
        eq(oauthTokens.clientId, "staff-app"),
        isNull(oauthTokens.revokedAt),
        gt(oauthTokens.expiresAt, new Date())
      )
    )
    .limit(1);

  if (!session) {
    return Response.json({ error: "Session expired" }, { status: 401 });
  }

  // If the session is bound to a device, enforce the device lock.
  let device: { id: string; name: string } | null = null;
  if (session.deviceId) {
    const [deviceRow] = await db
      .select()
      .from(staffDevices)
      .where(eq(staffDevices.id, session.deviceId))
      .limit(1);

    if (!deviceRow) {
      return Response.json({ error: "Device no longer registered" }, { status: 401 });
    }
    if (deviceRow.lockedAt) {
      await db
        .update(oauthTokens)
        .set({ revokedAt: new Date() })
        .where(eq(oauthTokens.id, session.id));
      return Response.json(
        { error: "Device is locked", locked: true },
        { status: 403 }
      );
    }

    device = { id: deviceRow.id, name: deviceRow.name };

    await db
      .update(staffDevices)
      .set({ lastSeenAt: new Date() })
      .where(eq(staffDevices.id, deviceRow.id));
  }

  await db
    .update(oauthTokens)
    .set({ lastSeenAt: new Date() })
    .where(eq(oauthTokens.id, session.id));

  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      firstName: users.firstName,
      lastName: users.lastName,
      role: users.role,
    })
    .from(users)
    .where(eq(users.id, session.userId))
    .limit(1);

  if (!user) {
    return Response.json({ error: "User not found" }, { status: 404 });
  }

  // Return the restaurant tied to the device if available, else first membership.
  let restaurantId: string | null = null;
  let restaurantName = "";
  let role = user.role;

  if (session.deviceId) {
    const [deviceRow] = await db
      .select({ restaurantId: staffDevices.restaurantId })
      .from(staffDevices)
      .where(eq(staffDevices.id, session.deviceId))
      .limit(1);
    if (deviceRow) restaurantId = deviceRow.restaurantId;
  }

  if (!restaurantId) {
    const [membership] = await db
      .select({ restaurantId: userRestaurants.restaurantId })
      .from(userRestaurants)
      .where(eq(userRestaurants.userId, session.userId))
      .limit(1);
    if (membership) restaurantId = membership.restaurantId;
  }

  if (restaurantId) {
    const [[r], [m]] = await Promise.all([
      db.select({ name: restaurants.name }).from(restaurants).where(eq(restaurants.id, restaurantId)).limit(1),
      db
        .select({ role: userRestaurants.role })
        .from(userRestaurants)
        .where(
          and(
            eq(userRestaurants.userId, session.userId),
            eq(userRestaurants.restaurantId, restaurantId)
          )
        )
        .limit(1),
    ]);
    restaurantName = r?.name ?? "";
    if (m?.role) role = m.role;
  }

  return Response.json({
    user: {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      role,
    },
    restaurant: {
      id: restaurantId,
      name: restaurantName,
    },
    device,
    expiresAt: session.expiresAt.toISOString(),
  });
}
