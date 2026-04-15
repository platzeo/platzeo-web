import { db } from "@/lib/db";
import { staffLoginTokens, users, userRestaurants, restaurants } from "@/lib/db/schema";
import { eq, and, isNull, gt } from "drizzle-orm";

/**
 * POST /api/admin/staff-app/exchange
 * Exchange a QR login token for a long-lived staff session.
 * Body: { token: string }
 * No authentication required — the token IS the authentication.
 */
export async function POST(request: Request) {
  const body = await request.json();
  const token = body.token as string;

  if (!token || typeof token !== "string") {
    return Response.json({ error: "Token is required" }, { status: 400 });
  }

  // Find the token — must be unused and not expired
  const [loginToken] = await db
    .select()
    .from(staffLoginTokens)
    .where(
      and(
        eq(staffLoginTokens.token, token),
        isNull(staffLoginTokens.usedAt),
        gt(staffLoginTokens.expiresAt, new Date())
      )
    )
    .limit(1);

  if (!loginToken) {
    return Response.json({ error: "Invalid or expired token" }, { status: 401 });
  }

  // Mark as used immediately (single-use)
  await db
    .update(staffLoginTokens)
    .set({ usedAt: new Date() })
    .where(eq(staffLoginTokens.id, loginToken.id));

  // Fetch the user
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

  // Get the user's role for this specific restaurant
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

  // Get restaurant name
  const [restaurant] = await db
    .select({ name: restaurants.name })
    .from(restaurants)
    .where(eq(restaurants.id, loginToken.restaurantId))
    .limit(1);

  // Generate a long-lived session token for the staff app
  const { randomBytes } = await import("crypto");
  const sessionToken = `plz_staff_${randomBytes(32).toString("hex")}`;
  const sessionExpiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000); // 90 days

  // Store as an OAuth-style token with client_id "staff-app"
  const { oauthTokens, oauthClients } = await import("@/lib/db/schema");

  // Ensure the staff-app OAuth client exists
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
    accessToken: sessionToken,
    scope: "staff",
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
  });
}
