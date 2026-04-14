import { type NextRequest } from "next/server";
import { randomBytes } from "crypto";
import { db } from "@/lib/db";
import { apiKeys } from "@/lib/db/schema";
import { eq, and, isNull } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";

export async function GET() {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const keys = await db
    .select({
      id: apiKeys.id,
      name: apiKeys.name,
      keyHint: apiKeys.key,
      lastUsedAt: apiKeys.lastUsedAt,
      createdAt: apiKeys.createdAt,
      revokedAt: apiKeys.revokedAt,
    })
    .from(apiKeys)
    .where(eq(apiKeys.restaurantId, restaurantId));

  // Mask the key: show only last 8 chars
  const masked = keys.map((k) => ({
    ...k,
    keyHint: "plz_live_" + "•".repeat(24) + k.keyHint.slice(-8),
  }));

  return Response.json(masked);
}

export async function POST(request: NextRequest) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  // Only owner/manager roles can create API keys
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

  // Generate key: plz_live_ + 32 random hex chars = 41 chars total
  const key = "plz_live_" + randomBytes(16).toString("hex");

  const [created] = await db
    .insert(apiKeys)
    .values({
      userId: user.id,
      restaurantId,
      key,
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
