import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { apiKeys } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";
import { generateSecureToken, hashToken } from "@/lib/security";

export async function GET() {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const keys = await db
    .select({
      id: apiKeys.id,
      name: apiKeys.name,
      lastUsedAt: apiKeys.lastUsedAt,
      createdAt: apiKeys.createdAt,
      revokedAt: apiKeys.revokedAt,
    })
    .from(apiKeys)
    .where(eq(apiKeys.restaurantId, restaurantId));

  // Only a generic hint is exposed; the DB only holds a SHA-256 hash of the
  // key, so we cannot show any real digits.
  const masked = keys.map((k) => ({
    ...k,
    keyHint: "plz_live_" + "•".repeat(24),
  }));

  return Response.json(masked);
}

export async function POST(request: NextRequest) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const allowedRoles = ["platform_admin", "org_owner", "restaurant_owner", "manager"];
  if (!allowedRoles.includes(user.role)) {
    return Response.json(
      { error: "Insufficient permissions. Owner or manager role required." },
      { status: 403 }
    );
  }

  let body: { name?: string };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const name = body.name?.trim();
  if (!name || name.length === 0 || name.length > 100) {
    return Response.json(
      { error: "Name is required and must be at most 100 characters" },
      { status: 400 }
    );
  }

  // Plaintext key is returned exactly once to the admin; the DB only stores
  // SHA-256(key) so a DB leak does not yield live credentials.
  const key = "plz_live_" + generateSecureToken(24);

  const [created] = await db
    .insert(apiKeys)
    .values({
      userId: user.id,
      restaurantId,
      key: hashToken(key),
      name,
    })
    .returning();

  return Response.json(
    {
      id: created.id,
      name: created.name,
      key, // Full key returned ONCE
      createdAt: created.createdAt,
    },
    { status: 201 }
  );
}
