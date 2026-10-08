import { createHash } from "crypto";
import { db } from "@/lib/db";
import { oauthTokens, oauthAuthorizationCodes } from "@/lib/db/schema";
import { eq, and, isNull } from "drizzle-orm";
import {
  generateSecureToken,
  hashToken,
} from "@/lib/security";

/**
 * Computes the PKCE code challenge from a code verifier.
 * code_challenge = base64url(sha256(code_verifier))
 */
function computeCodeChallenge(codeVerifier: string): string {
  const hash = createHash("sha256").update(codeVerifier).digest();
  return hash
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function generateAccessToken(): string {
  return "plz_at_" + generateSecureToken(32);
}

function generateRefreshToken(): string {
  return "plz_rt_" + generateSecureToken(32);
}

export async function POST(request: Request) {
  const contentType = request.headers.get("content-type") || "";

  let params: Record<string, string>;

  if (contentType.includes("application/json")) {
    params = await request.json();
  } else {
    const formData = await request.formData();
    params = Object.fromEntries(formData.entries()) as Record<string, string>;
  }

  const grantType = params.grant_type;

  if (grantType === "authorization_code") {
    const { code, redirect_uri, client_id, code_verifier } = params;

    if (!code || !redirect_uri || !client_id || !code_verifier) {
      return Response.json(
        { error: "invalid_request", error_description: "Missing required parameters" },
        { status: 400 }
      );
    }

    const codeHash = hashToken(code);

    // Look up the authorization code by its hash.
    const [storedCode] = await db
      .select()
      .from(oauthAuthorizationCodes)
      .where(eq(oauthAuthorizationCodes.codeHash, codeHash))
      .limit(1);

    if (!storedCode) {
      return Response.json(
        { error: "invalid_grant", error_description: "Invalid or expired authorization code" },
        { status: 400 }
      );
    }

    // Already consumed OR expired → reject and proactively delete.
    if (storedCode.consumedAt || storedCode.expiresAt < new Date()) {
      await db
        .delete(oauthAuthorizationCodes)
        .where(eq(oauthAuthorizationCodes.id, storedCode.id));
      return Response.json(
        { error: "invalid_grant", error_description: "Authorization code is no longer valid" },
        { status: 400 }
      );
    }

    if (storedCode.clientId !== client_id) {
      return Response.json(
        { error: "invalid_grant", error_description: "client_id mismatch" },
        { status: 400 }
      );
    }

    if (storedCode.redirectUri !== redirect_uri) {
      return Response.json(
        { error: "invalid_grant", error_description: "redirect_uri mismatch" },
        { status: 400 }
      );
    }

    const computedChallenge = computeCodeChallenge(code_verifier);
    if (computedChallenge !== storedCode.codeChallenge) {
      return Response.json(
        { error: "invalid_grant", error_description: "PKCE verification failed" },
        { status: 400 }
      );
    }

    // Single-use: delete the code row.
    await db
      .delete(oauthAuthorizationCodes)
      .where(eq(oauthAuthorizationCodes.id, storedCode.id));

    const accessToken = generateAccessToken();
    const refreshToken = generateRefreshToken();
    const expiresAt = new Date(Date.now() + 3600 * 1000);

    await db.insert(oauthTokens).values({
      clientId: storedCode.clientId,
      userId: storedCode.userId,
      accessToken: hashToken(accessToken),
      refreshToken: hashToken(refreshToken),
      scope: storedCode.scope || null,
      restaurantId: storedCode.restaurantId,
      expiresAt,
    });

    return Response.json({
      access_token: accessToken,
      refresh_token: refreshToken,
      token_type: "Bearer",
      expires_in: 3600,
    });
  }

  if (grantType === "refresh_token") {
    const { refresh_token } = params;

    if (!refresh_token) {
      return Response.json(
        { error: "invalid_request", error_description: "Missing refresh_token" },
        { status: 400 }
      );
    }

    const refreshHash = hashToken(refresh_token);

    const [tokenRecord] = await db
      .select()
      .from(oauthTokens)
      .where(
        and(
          eq(oauthTokens.refreshToken, refreshHash),
          isNull(oauthTokens.revokedAt)
        )
      )
      .limit(1);

    if (!tokenRecord) {
      return Response.json(
        { error: "invalid_grant", error_description: "Invalid or revoked refresh token" },
        { status: 400 }
      );
    }

    await db
      .update(oauthTokens)
      .set({ revokedAt: new Date() })
      .where(eq(oauthTokens.id, tokenRecord.id));

    const newAccessToken = generateAccessToken();
    const newRefreshToken = generateRefreshToken();
    const expiresAt = new Date(Date.now() + 3600 * 1000);

    await db.insert(oauthTokens).values({
      clientId: tokenRecord.clientId,
      userId: tokenRecord.userId,
      accessToken: hashToken(newAccessToken),
      refreshToken: hashToken(newRefreshToken),
      scope: tokenRecord.scope,
      restaurantId: tokenRecord.restaurantId,
      expiresAt,
    });

    return Response.json({
      access_token: newAccessToken,
      refresh_token: newRefreshToken,
      token_type: "Bearer",
      expires_in: 3600,
    });
  }

  return Response.json(
    { error: "unsupported_grant_type", error_description: "Only authorization_code and refresh_token are supported" },
    { status: 400 }
  );
}
