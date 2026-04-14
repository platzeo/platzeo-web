import { randomBytes, createHash } from "crypto";
import { db } from "@/lib/db";
import { oauthTokens } from "@/lib/db/schema";
import { eq, and, isNull } from "drizzle-orm";
import { authorizationCodes } from "../authorize/route";

// TODO: In production, tokens should be hashed before storage (bcrypt or SHA-256).
// Currently stored as plaintext for simplicity.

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
  return "plz_at_" + randomBytes(64).toString("hex");
}

function generateRefreshToken(): string {
  return "plz_rt_" + randomBytes(64).toString("hex");
}

export async function POST(request: Request) {
  const contentType = request.headers.get("content-type") || "";

  let params: Record<string, string>;

  if (contentType.includes("application/json")) {
    params = await request.json();
  } else {
    // application/x-www-form-urlencoded (standard OAuth)
    const formData = await request.formData();
    params = Object.fromEntries(formData.entries()) as Record<string, string>;
  }

  const grantType = params.grant_type;

  // ── Authorization Code Grant ────────────────────────────────────

  if (grantType === "authorization_code") {
    const { code, redirect_uri, client_id, code_verifier } = params;

    if (!code || !redirect_uri || !client_id || !code_verifier) {
      return Response.json(
        { error: "invalid_request", error_description: "Missing required parameters" },
        { status: 400 }
      );
    }

    // Look up the authorization code
    const storedCode = authorizationCodes.get(code);

    if (!storedCode) {
      return Response.json(
        { error: "invalid_grant", error_description: "Invalid or expired authorization code" },
        { status: 400 }
      );
    }

    // Check expiry
    if (storedCode.expiresAt < Date.now()) {
      authorizationCodes.delete(code);
      return Response.json(
        { error: "invalid_grant", error_description: "Authorization code has expired" },
        { status: 400 }
      );
    }

    // Verify client_id matches
    if (storedCode.clientId !== client_id) {
      return Response.json(
        { error: "invalid_grant", error_description: "client_id mismatch" },
        { status: 400 }
      );
    }

    // Verify redirect_uri matches
    if (storedCode.redirectUri !== redirect_uri) {
      return Response.json(
        { error: "invalid_grant", error_description: "redirect_uri mismatch" },
        { status: 400 }
      );
    }

    // Verify PKCE
    const computedChallenge = computeCodeChallenge(code_verifier);
    if (computedChallenge !== storedCode.codeChallenge) {
      return Response.json(
        { error: "invalid_grant", error_description: "PKCE verification failed" },
        { status: 400 }
      );
    }

    // Single-use: delete the code
    authorizationCodes.delete(code);

    // Generate tokens
    const accessToken = generateAccessToken();
    const refreshToken = generateRefreshToken();
    const expiresAt = new Date(Date.now() + 3600 * 1000); // 1 hour

    await db.insert(oauthTokens).values({
      clientId: storedCode.clientId,
      userId: storedCode.userId,
      accessToken,
      refreshToken,
      scope: storedCode.scope || null,
      expiresAt,
    });

    return Response.json({
      access_token: accessToken,
      refresh_token: refreshToken,
      token_type: "Bearer",
      expires_in: 3600,
    });
  }

  // ── Refresh Token Grant ─────────────────────────────────────────

  if (grantType === "refresh_token") {
    const { refresh_token } = params;

    if (!refresh_token) {
      return Response.json(
        { error: "invalid_request", error_description: "Missing refresh_token" },
        { status: 400 }
      );
    }

    // Find the token record
    const [tokenRecord] = await db
      .select()
      .from(oauthTokens)
      .where(
        and(
          eq(oauthTokens.refreshToken, refresh_token),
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

    // Revoke the old token
    await db
      .update(oauthTokens)
      .set({ revokedAt: new Date() })
      .where(eq(oauthTokens.id, tokenRecord.id));

    // Issue new tokens
    const newAccessToken = generateAccessToken();
    const newRefreshToken = generateRefreshToken();
    const expiresAt = new Date(Date.now() + 3600 * 1000);

    await db.insert(oauthTokens).values({
      clientId: tokenRecord.clientId,
      userId: tokenRecord.userId,
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
      scope: tokenRecord.scope,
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
