import { db } from "@/lib/db";
import { oauthTokens } from "@/lib/db/schema";
import { eq, and, isNull, or } from "drizzle-orm";
import { hashToken } from "@/lib/security";
import { endGrant, recordGrantEnded } from "@/lib/oauth/grants";

const NO_STORE = { "Cache-Control": "no-store" };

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
 * refresh token of that grant is still alive. A token that was already
 * replaced by a refresh ends nothing: its grant lives on in the newer pair.
 *
 * Audit: a grant that ends here gets one entry, `oauth.revoked`, in the log
 * of its restaurant. Its actor is "System" and the summary says that the
 * application did it: the request carries nothing but the application's own
 * token, nobody is signed in, and the person who once gave the grant need
 * not be the one who disconnected the website. That person is named in
 * `meta.grantedBy`. A second call for the same grant, an unknown token and a
 * staff-app session (a device signing out, not an application) write nothing.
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
      { status: 401, headers: NO_STORE }
    );
  }
  // No token holds a NUL byte, and the database refuses one with an error.
  if (token.includes("\u0000")) return Response.json({ success: true }, { headers: NO_STORE });

  const hash = hashToken(token);

  // Per RFC 7009 an unknown or already revoked token is not an error.
  const revoked = await db
    .update(oauthTokens)
    .set({ revokedAt: new Date() })
    .where(
      and(
        or(eq(oauthTokens.accessToken, hash), eq(oauthTokens.refreshToken, hash)),
        isNull(oauthTokens.revokedAt)
      )
    )
    .returning({
      clientId: oauthTokens.clientId,
      userId: oauthTokens.userId,
      restaurantId: oauthTokens.restaurantId,
      deviceId: oauthTokens.deviceId,
      grantId: oauthTokens.grantId,
    });

  for (const token of revoked) {
    // Staff-app sessions live in the same table; they belong to a device.
    if (!token.restaurantId || token.deviceId) continue;
    if (token.grantId) {
      const grant = await endGrant(token.grantId, "application");
      if (grant) await recordGrantEnded(grant, "application");
    } else {
      // A token from before grants existed (migration 0060).
      await recordGrantEnded(
        { clientId: token.clientId, userId: token.userId, restaurantId: token.restaurantId, siteOrigin: null },
        "application",
      );
    }
  }

  return Response.json({ success: true }, { headers: NO_STORE });
}
