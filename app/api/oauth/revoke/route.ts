import { db } from "@/lib/db";
import { oauthTokens } from "@/lib/db/schema";
import { eq, and, isNull, or } from "drizzle-orm";
import { hashToken } from "@/lib/security";

/**
 * POST /api/oauth/revoke
 *
 * Ends one grant: the access token that is presented and the refresh token
 * issued with it. Other grants of the same person stay, also for the same
 * client (the WordPress plugin is one client for every site, so "all tokens
 * of this user and client" would disconnect their other websites).
 *
 * The token comes as `Authorization: Bearer <token>` (what the plugin sends)
 * or as the form field `token` (RFC 7009); an access or a refresh token is
 * accepted. An expired access token still ends its grant, because the
 * refresh token of that grant is still alive.
 */
export async function POST(request: Request) {
  let token = "";

  const authHeader = request.headers.get("authorization");
  if (authHeader && authHeader.startsWith("Bearer ")) {
    token = authHeader.slice(7).trim();
  } else {
    const contentType = request.headers.get("content-type") || "";
    try {
      if (contentType.includes("application/json")) {
        const body: unknown = await request.json();
        const value = (body as { token?: unknown } | null)?.token;
        if (typeof value === "string") token = value;
      } else if (contentType.includes("form")) {
        const value = (await request.formData()).get("token");
        if (typeof value === "string") token = value;
      }
    } catch {
      // handled below as a missing token
    }
  }

  if (!token) {
    return Response.json(
      { error: "invalid_request", error_description: "Send the token as a Bearer header or as the form field token" },
      { status: 401 }
    );
  }

  const hash = hashToken(token);

  // Per RFC 7009 an unknown or already revoked token is not an error.
  await db
    .update(oauthTokens)
    .set({ revokedAt: new Date() })
    .where(
      and(
        or(eq(oauthTokens.accessToken, hash), eq(oauthTokens.refreshToken, hash)),
        isNull(oauthTokens.revokedAt)
      )
    );

  return Response.json({ success: true });
}
