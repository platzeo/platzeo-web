import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { oauthTokens } from "@/lib/db/schema";
import { eq, and, isNull, gt } from "drizzle-orm";
import { hashToken } from "@/lib/security";

/**
 * Authenticates an incoming request using an OAuth Bearer token.
 * Returns the userId if the token is valid, or null otherwise.
 *
 * Tokens are stored as SHA-256 hashes at rest; the incoming plaintext
 * token is hashed before the DB lookup so a database leak never yields
 * a usable bearer credential.
 */
export async function authenticateOAuth(
  request: NextRequest
): Promise<{ userId: string } | null> {
  const authHeader = request.headers.get("authorization");

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }

  const token = authHeader.slice(7);

  if (!token) {
    return null;
  }

  const [tokenRecord] = await db
    .select({ userId: oauthTokens.userId })
    .from(oauthTokens)
    .where(
      and(
        eq(oauthTokens.accessToken, hashToken(token)),
        isNull(oauthTokens.revokedAt),
        gt(oauthTokens.expiresAt, new Date())
      )
    )
    .limit(1);

  if (!tokenRecord) {
    return null;
  }

  return { userId: tokenRecord.userId };
}
