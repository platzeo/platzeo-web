import { db } from "@/lib/db";
import { oauthTokens } from "@/lib/db/schema";
import { eq, and, isNull } from "drizzle-orm";
import { hashToken } from "@/lib/security";

export async function POST(request: Request) {
  const authHeader = request.headers.get("authorization");

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return Response.json(
      { error: "invalid_request", error_description: "Missing or invalid Authorization header" },
      { status: 401 }
    );
  }

  const token = authHeader.slice(7);

  // Find the token record to identify user + client
  const [tokenRecord] = await db
    .select()
    .from(oauthTokens)
    .where(
      and(
        eq(oauthTokens.accessToken, hashToken(token)),
        isNull(oauthTokens.revokedAt)
      )
    )
    .limit(1);

  if (!tokenRecord) {
    // Per RFC 7009, revocation of an invalid token is not an error
    return Response.json({ success: true });
  }

  // Revoke ALL tokens for this user + client combination
  await db
    .update(oauthTokens)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(oauthTokens.userId, tokenRecord.userId),
        eq(oauthTokens.clientId, tokenRecord.clientId),
        isNull(oauthTokens.revokedAt)
      )
    );

  return Response.json({ success: true });
}
