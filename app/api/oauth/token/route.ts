import { createHash } from "crypto";
import { db } from "@/lib/db";
import { oauthGrants, oauthTokens, oauthAuthorizationCodes } from "@/lib/db/schema";
import { eq, and, inArray, isNull, sql } from "drizzle-orm";
import {
  generateSecureToken,
  hashToken,
  safeEqual,
} from "@/lib/security";
import { getOAuthClient, isValidCodeVerifier } from "@/lib/oauth-clients";
import { isMcpResource } from "@/lib/mcp/config";
import {
  REFRESH_REUSE_GRACE_MS,
  endGrant,
  isGrantIdle,
  grantActor,
  recordGrantEnded,
  recordGrantStarted,
  siteOriginOf,
  type GrantRow,
} from "@/lib/oauth/grants";

// RFC 6749, 5.1: an answer with tokens is never stored by anything on the
// way. The same goes for the errors: they say whether a token was good.
const NO_STORE = { "Cache-Control": "no-store", Pragma: "no-cache" };

function tokenError(error: string, description: string, status = 400): Response {
  return Response.json({ error, error_description: description }, { status, headers: NO_STORE });
}

function tokenAnswer(accessToken: string, refreshToken: string, scope: string | null): Response {
  return Response.json(
    {
      access_token: accessToken,
      refresh_token: refreshToken,
      token_type: "Bearer",
      expires_in: 3600,
      // What the grant really carries; it can be less than was asked for.
      ...(scope ? { scope } : {}),
    },
    { headers: NO_STORE },
  );
}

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

/**
 * RFC 8707: a token request may name the server again. It must be the one
 * the grant is for; a grant for the public API names none.
 */
function resourceMismatch(asked: string | undefined, granted: string | null): boolean {
  if (!asked) return false;
  return !granted || !isMcpResource(asked);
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
    return tokenError("invalid_request", "Body must be form-encoded or a JSON object");
  }
  // A NUL byte is in no token, code or client id, and the database refuses
  // it with an error instead of "not found".
  if (Object.values(params).some((value) => value.includes("\u0000"))) {
    return tokenError("invalid_request", "A parameter contains a character that is not allowed");
  }

  const grantType = params.grant_type;

  if (grantType === "authorization_code") {
    const { code, redirect_uri, client_id, code_verifier } = params;

    if (!code || !redirect_uri || !client_id || !code_verifier) {
      return tokenError("invalid_request", "Missing required parameters");
    }

    if (!isValidCodeVerifier(code_verifier)) {
      return tokenError("invalid_request", "code_verifier must be 43 to 128 unreserved characters");
    }

    const codeHash = hashToken(code);

    // A code is used up by the first request that presents it, whatever else
    // that request gets wrong: one UPDATE claims the row, so of two requests
    // with the same code only one can go on, and a wrong verifier, client or
    // redirect URI cannot be tried a second time. The row stays, marked as
    // used, so that the consent form it came from cannot hand the same code
    // out again (V2M-O1); the nightly job deletes it after 30 days.
    const now = new Date();
    const [storedCode] = await db
      .update(oauthAuthorizationCodes)
      .set({ consumedAt: now })
      .where(and(eq(oauthAuthorizationCodes.codeHash, codeHash), isNull(oauthAuthorizationCodes.consumedAt)))
      .returning();

    if (!storedCode) {
      return tokenError("invalid_grant", "Invalid or expired authorization code");
    }

    if (storedCode.expiresAt < now) {
      return tokenError("invalid_grant", "Authorization code is no longer valid");
    }

    if (storedCode.clientId !== client_id) {
      return tokenError("invalid_grant", "client_id mismatch");
    }

    // The code only works for the exact URI it was issued to.
    if (storedCode.redirectUri !== redirect_uri) {
      return tokenError("invalid_grant", "redirect_uri mismatch");
    }

    const computedChallenge = computeCodeChallenge(code_verifier);
    if (!safeEqual(computedChallenge, storedCode.codeChallenge)) {
      return tokenError("invalid_grant", "PKCE verification failed");
    }

    if (resourceMismatch(params.resource, storedCode.resource)) {
      return tokenError("invalid_target", "resource does not match the authorization");
    }
    // A client that registered itself gets a new client id every time it
    // registers again (a reinstall, another device of the same assistant).
    // For it "the same site" is the same person, restaurant and redirect URI.
    const client = await getOAuthClient(storedCode.clientId);
    const sameClient = client?.dynamic
      ? eq(oauthGrants.userId, storedCode.userId)
      : eq(oauthGrants.clientId, storedCode.clientId);

    const accessToken = generateAccessToken();
    const refreshToken = generateRefreshToken();
    const expiresAt = new Date(Date.now() + 3600 * 1000);

    // The grant is the connection people see under "Verbundene Anwendungen";
    // the token row is its first pair of tokens.
    const made = await db.transaction(async (tx) => {
      let grantId: string | null = null;
      let started: GrantRow | null = null;
      let replaced: GrantRow[] = [];
      if (storedCode.restaurantId) {
        // The same site connected again: the earlier connection ends, so the
        // list does not fill with rows that look alike and a forgotten pair
        // of tokens does not stay good (V2M-O3). "The same site" is the same
        // redirect URI; see lib/oauth/grants.ts.
        replaced = await tx
          .update(oauthGrants)
          .set({ revokedAt: now, revokedReason: "replaced" })
          .where(
            and(
              sameClient,
              eq(oauthGrants.restaurantId, storedCode.restaurantId),
              eq(oauthGrants.redirectUri, storedCode.redirectUri),
              storedCode.resource
                ? eq(oauthGrants.resource, storedCode.resource)
                : isNull(oauthGrants.resource),
              isNull(oauthGrants.revokedAt),
            ),
          )
          .returning();
        if (replaced.length > 0) {
          await tx
            .update(oauthTokens)
            .set({ revokedAt: now })
            .where(
              and(
                inArray(
                  oauthTokens.grantId,
                  replaced.map((g) => g.id),
                ),
                isNull(oauthTokens.revokedAt),
              ),
            );
        }
        const [grant] = await tx
          .insert(oauthGrants)
          .values({
            clientId: storedCode.clientId,
            userId: storedCode.userId,
            restaurantId: storedCode.restaurantId,
            scope: storedCode.scope || null,
            siteOrigin: siteOriginOf(storedCode.redirectUri),
            redirectUri: storedCode.redirectUri,
            resource: storedCode.resource,
          })
          .returning();
        grantId = grant.id;
        started = grant;
      }
      await tx.insert(oauthTokens).values({
        clientId: storedCode.clientId,
        userId: storedCode.userId,
        accessToken: hashToken(accessToken),
        refreshToken: hashToken(refreshToken),
        scope: storedCode.scope || null,
        restaurantId: storedCode.restaurantId,
        grantId,
        resource: storedCode.resource,
        expiresAt,
      });
      return { started, replaced };
    });

    // The activity log: the connection exists from here on, not from the
    // click on the consent page (V2M-O2). The person who gave consent is
    // the one who connected, and the one who replaced an earlier connection.
    if (made.replaced.length > 0) {
      const by = await grantActor(storedCode.userId);
      for (const old of made.replaced) await recordGrantEnded(old, "replaced", { by });
    }
    if (made.started) await recordGrantStarted(made.started);

    return tokenAnswer(accessToken, refreshToken, storedCode.scope || null);
  }

  if (grantType === "refresh_token") {
    const { refresh_token, client_id } = params;

    if (!refresh_token || !client_id) {
      return tokenError("invalid_request", "Missing refresh_token or client_id");
    }

    const refreshHash = hashToken(refresh_token);

    // Asked before the token is claimed, so a wrong `resource` does not use
    // it up. The resource of a token never changes.
    if (params.resource) {
      const [held] = await db
        .select({ resource: oauthTokens.resource })
        .from(oauthTokens)
        .where(and(eq(oauthTokens.refreshToken, refreshHash), eq(oauthTokens.clientId, client_id)))
        .limit(1);
      if (held && resourceMismatch(params.resource, held.resource)) {
        return tokenError("invalid_target", "resource does not match the grant");
      }
    }

    // A refresh token belongs to the client it was issued to and is good
    // for one exchange: the UPDATE claims it, so two requests with the same
    // token cannot both get a new pair. The claim and the new pair are one
    // transaction: a second request with the same token waits for the row
    // and then sees a grant that already has its next token (see
    // `replayedRefreshToken`).
    const now = new Date();
    const newAccessToken = generateAccessToken();
    const newRefreshToken = generateRefreshToken();

    const outcome = await db.transaction(async (tx) => {
      const [tokenRecord] = await tx
        .update(oauthTokens)
        .set({ revokedAt: now })
        .where(
          and(
            eq(oauthTokens.refreshToken, refreshHash),
            eq(oauthTokens.clientId, client_id),
            isNull(oauthTokens.revokedAt)
          )
        )
        .returning();
      if (!tokenRecord) return { kind: "unknown" as const };

      let grantId = tokenRecord.grantId;
      if (grantId) {
        const [grant] = await tx.select().from(oauthGrants).where(eq(oauthGrants.id, grantId)).limit(1);
        if (!grant || grant.revokedAt) return { kind: "ended" as const };
        // Unused for twelve months: the connection has ended.
        if (isGrantIdle(grant, now)) return { kind: "idle" as const, grantId };
        await tx.update(oauthGrants).set({ lastUsedAt: now }).where(eq(oauthGrants.id, grant.id));
      } else if (tokenRecord.restaurantId && !tokenRecord.deviceId) {
        // A token from before grants existed that the migration did not see.
        const [grant] = await tx
          .insert(oauthGrants)
          .values({
            clientId: tokenRecord.clientId,
            userId: tokenRecord.userId,
            restaurantId: tokenRecord.restaurantId,
            scope: tokenRecord.scope,
            createdAt: tokenRecord.createdAt,
            lastUsedAt: now,
          })
          .returning({ id: oauthGrants.id });
        grantId = grant.id;
      }

      await tx.insert(oauthTokens).values({
        clientId: tokenRecord.clientId,
        userId: tokenRecord.userId,
        accessToken: hashToken(newAccessToken),
        refreshToken: hashToken(newRefreshToken),
        scope: tokenRecord.scope,
        restaurantId: tokenRecord.restaurantId,
        grantId,
        resource: tokenRecord.resource,
        expiresAt: new Date(now.getTime() + 3600 * 1000),
      });
      return { kind: "ok" as const, scope: tokenRecord.scope };
    });

    if (outcome.kind === "unknown") return replayedRefreshToken(refreshHash, client_id);
    if (outcome.kind === "ended") return tokenError("invalid_grant", "Invalid or revoked refresh token");
    if (outcome.kind === "idle") {
      const ended = await endGrant(outcome.grantId, "idle", now);
      if (ended) await recordGrantEnded(ended, "idle");
      return tokenError("invalid_grant", "The grant expired because it was not used for twelve months");
    }
    return tokenAnswer(newAccessToken, newRefreshToken, outcome.scope);
  }

  return tokenError("unsupported_grant_type", "Only authorization_code and refresh_token are supported");
}

/**
 * A refresh token that is not (or no longer) good.
 *
 * If it is one that was already exchanged while its grant is still alive,
 * somebody presents an old token of a living connection:
 *  - within a minute of the exchange it is the second of two requests the
 *    application made at the same moment. It gets 409 and no tokens. Not
 *    `invalid_grant`: the connection is fine, and an application that takes
 *    `invalid_grant` as "disconnected" (the WordPress plugin does) would
 *    throw away the new pair its other request just stored;
 *  - later, a copy of the token is in use somewhere. Nobody can tell which
 *    side holds the copy, so the grant ends for both (decision, MA-13).
 */
async function replayedRefreshToken(refreshHash: string, clientId: string): Promise<Response> {
  const invalid = tokenError("invalid_grant", "Invalid or revoked refresh token");
  const [old] = await db
    .select({ grantId: oauthTokens.grantId, revokedAt: oauthTokens.revokedAt })
    .from(oauthTokens)
    .where(and(eq(oauthTokens.refreshToken, refreshHash), eq(oauthTokens.clientId, clientId)))
    .limit(1);
  if (!old?.grantId || !old.revokedAt) return invalid;

  const [alive] = await db
    .select({ id: oauthGrants.id })
    .from(oauthGrants)
    .where(
      and(
        eq(oauthGrants.id, old.grantId),
        isNull(oauthGrants.revokedAt),
        sql`EXISTS (SELECT 1 FROM ${oauthTokens} WHERE ${oauthTokens.grantId} = ${oauthGrants.id} AND ${oauthTokens.revokedAt} IS NULL)`,
      ),
    )
    .limit(1);
  if (!alive) return invalid;

  if (Date.now() - old.revokedAt.getTime() <= REFRESH_REUSE_GRACE_MS) {
    return tokenError(
      "temporarily_unavailable",
      "This refresh token was exchanged a moment ago by another request. Use the token pair from that answer.",
      409,
    );
  }

  const ended = await endGrant(alive.id, "replayed");
  if (ended) await recordGrantEnded(ended, "replayed");
  return invalid;
}
