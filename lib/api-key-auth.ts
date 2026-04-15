import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { apiKeys } from "@/lib/db/schema";
import { eq, and, isNull } from "drizzle-orm";
import { hashToken } from "@/lib/security";

export interface ApiKeyIdentity {
  userId: string;
  restaurantId: string;
}

/**
 * Authenticate an incoming request via the X-API-Key header.
 * Looks up the key in the apiKeys table (non-revoked only),
 * updates lastUsedAt, and returns the associated userId and restaurantId.
 * Returns null if the key is missing, invalid, or revoked.
 */
export async function authenticateApiKey(
  request: NextRequest
): Promise<ApiKeyIdentity | null> {
  const key = request.headers.get("X-API-Key");
  if (!key) return null;

  const [apiKey] = await db
    .select({
      id: apiKeys.id,
      userId: apiKeys.userId,
      restaurantId: apiKeys.restaurantId,
    })
    .from(apiKeys)
    .where(and(eq(apiKeys.key, hashToken(key)), isNull(apiKeys.revokedAt)))
    .limit(1);

  if (!apiKey) return null;

  // Update lastUsedAt (fire-and-forget, don't block the response)
  db.update(apiKeys)
    .set({ lastUsedAt: new Date() })
    .where(eq(apiKeys.id, apiKey.id))
    .then(() => {})
    .catch(() => {});

  return {
    userId: apiKey.userId,
    restaurantId: apiKey.restaurantId,
  };
}
