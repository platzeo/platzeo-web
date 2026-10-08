import { createHash } from "crypto";
import { db } from "@/lib/db";
import { oauthTokens, oauthAuthorizationCodes } from "@/lib/db/schema";
import { eq, and, isNull } from "drizzle-orm";
import {
  generateSecureToken,
  hashToken,
  safeEqual,
} from "@/lib/security";
import { isValidCodeVerifier } from "@/lib/oauth-clients";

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

  try {
    const raw: unknown = contentType.includes("application/json")
      ? await request.json()
      : Object.fromEntries((await request.formData()).entries());
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("not an object");
    // Only string values count; anything else is treated as missing.
    params = Object.fromEntries(
      Object.entries(raw as Record<string, unknown>).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
  } catch {
    return Response.json(
      { error: "invalid_request", error_description: "Body must be form-encoded or a JSON object" },
      { status: 400 }
    );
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

    if (!isValidCodeVerifier(code_verifier)) {
      return Response.json(
        { error: "invalid_request", error_description: "code_verifier must be 43 to 128 unreserved characters" },
        { status: 400 }
      );
    }

    const codeHash = hashToken(code);

    // A code is used up by the first request that presents it, whatever else
    // that request gets wrong: one DELETE claims the row, so of two requests
    // with the same code only one can go on, and a wrong verifier, client or
    // redirect URI cannot be tried a second time.
    const [storedCode] = await db
      .delete(oauthAuthorizationCodes)
      .where(eq(oauthAuthorizationCodes.codeHash, codeHash))
      .returning();

    if (!storedCode) {
      return Response.json(
        { error: "invalid_grant", error_description: "Invalid or expired authorization code" },
        { status: 400 }
      );
    }

    if (storedCode.consumedAt || storedCode.expiresAt < new Date()) {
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

    // The code only works for the exact URI it was issued to.
    if (storedCode.redirectUri !== redirect_uri) {
      return Response.json(
        { error: "invalid_grant", error_description: "redirect_uri mismatch" },
        { status: 400 }
      );
    }

    const computedChallenge = computeCodeChallenge(code_verifier);
    if (!safeEqual(computedChallenge, storedCode.codeChallenge)) {
      return Response.json(
        { error: "invalid_grant", error_description: "PKCE verification failed" },
        { status: 400 }
      );
    }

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
    const { refresh_token, client_id } = params;

    if (!refresh_token || !client_id) {
      return Response.json(
        { error: "invalid_request", error_description: "Missing refresh_token or client_id" },
        { status: 400 }
      );
    }

    const refreshHash = hashToken(refresh_token);

    // A refresh token belongs to the client it was issued to and is good
    // for one exchange: the UPDATE claims it, so two requests with the same
    // token cannot both get a new pair.
    const [tokenRecord] = await db
      .update(oauthTokens)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(oauthTokens.refreshToken, refreshHash),
          eq(oauthTokens.clientId, client_id),
          isNull(oauthTokens.revokedAt)
        )
      )
      .returning();

    if (!tokenRecord) {
      return Response.json(
        { error: "invalid_grant", error_description: "Invalid or revoked refresh token" },
        { status: 400 }
      );
    }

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
