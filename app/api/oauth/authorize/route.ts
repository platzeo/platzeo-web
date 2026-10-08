import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { oauthAuthorizationCodes } from "@/lib/db/schema";
import { authorize } from "@/lib/permissions/authorize";
import { parseRequestedScopes } from "@/lib/permissions/oauth-scopes";
import {
  generateSecureToken,
  hashToken,
  safeEqual,
  appBaseUrl,
} from "@/lib/security";
import {
  checkRedirectUri,
  getOAuthClient,
  isValidCodeChallenge,
  oauthBaseUrl,
} from "@/lib/oauth-clients";
import { cookies } from "next/headers";
import { recordEvent, change } from "@/lib/events";

// Where an authorization may be sent is decided in lib/oauth-clients.ts
// (`checkRedirectUri`); the rules are written down there.

/** 400 for a scope string that is empty or names a scope we do not know. */
function invalidScope(unknown: readonly string[]): Response {
  return Response.json(
    {
      error: "invalid_scope",
      error_description:
        unknown.length > 0
          ? `Unknown scope: ${unknown.join(", ")}`
          : "At least one scope is required",
    },
    { status: 400 },
  );
}

/**
 * GET /api/oauth/authorize
 * Validates parameters, checks session, then redirects to the consent page.
 *
 * A grant is for the restaurant that is active for the signed-in person, and
 * only somebody who may connect external apps there
 * (`integrations.oauth.authorize`) can give it. Scopes must be known names
 * (lib/permissions/oauth-scopes.ts); anything else is refused.
 */
export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;

  const responseType = searchParams.get("response_type");
  const clientId = searchParams.get("client_id");
  const redirectUri = searchParams.get("redirect_uri");
  const codeChallenge = searchParams.get("code_challenge");
  const codeChallengeMethod = searchParams.get("code_challenge_method");
  const scope = searchParams.get("scope") || "";
  const state = searchParams.get("state") || "";

  if (responseType !== "code") {
    return Response.json(
      { error: "unsupported_response_type", error_description: "Only response_type=code is supported" },
      { status: 400 }
    );
  }

  if (!clientId || !redirectUri || !codeChallenge) {
    return Response.json(
      { error: "invalid_request", error_description: "Missing required parameters: client_id, redirect_uri, code_challenge" },
      { status: 400 }
    );
  }

  if (codeChallengeMethod !== "S256") {
    return Response.json(
      { error: "invalid_request", error_description: "Only code_challenge_method=S256 is supported" },
      { status: 400 }
    );
  }

  if (!isValidCodeChallenge(codeChallenge)) {
    return Response.json(
      { error: "invalid_request", error_description: "code_challenge must be the base64url SHA-256 of the verifier (43 characters)" },
      { status: 400 }
    );
  }

  const client = await getOAuthClient(clientId);

  if (!client) {
    return Response.json(
      { error: "invalid_client", error_description: "Unknown client_id" },
      { status: 400 }
    );
  }

  // Never redirect to a URI that did not pass this check, not even with an
  // error: the answer to a bad redirect_uri is a plain 400.
  if (!checkRedirectUri(client, redirectUri).ok) {
    return Response.json(
      { error: "invalid_request", error_description: "redirect_uri is not allowed for this client" },
      { status: 400 }
    );
  }

  const requested = parseRequestedScopes(scope);
  if (!requested.ok) return invalidScope(requested.unknown);
  if (requested.scopes.length === 0) return invalidScope([]);

  const ctx = await authorize("integrations.oauth.authorize");

  if (ctx instanceof Response && ctx.status === 401) {
    // Build the callback URL from the configured bases - never trust Host.
    const origin = appBaseUrl();
    const callbackBase = new URL("/api/oauth/authorize", oauthBaseUrl());
    for (const [k, v] of searchParams.entries()) callbackBase.searchParams.set(k, v);

    const loginUrl = new URL("/login", origin);
    loginUrl.searchParams.set("callbackUrl", callbackBase.toString());
    return Response.redirect(loginUrl.toString());
  }
  // Signed in, but not allowed to connect apps here (or no restaurant).
  if (ctx instanceof Response) return ctx;

  // The consent page looks the client up itself; its name is never taken
  // from the query string.
  const consentUrl = new URL("/api/oauth/consent", oauthBaseUrl());
  consentUrl.searchParams.set("client_id", clientId);
  consentUrl.searchParams.set("redirect_uri", redirectUri);
  consentUrl.searchParams.set("code_challenge", codeChallenge);
  consentUrl.searchParams.set("scope", requested.scopes.join(" "));
  if (state) consentUrl.searchParams.set("state", state);

  // Seed a CSRF token in a cookie; the consent form echoes it back.
  const csrfToken = generateSecureToken(24);
  const cookieStore = await cookies();
  cookieStore.set("oauth_csrf", csrfToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 600,
  });
  consentUrl.searchParams.set("csrf", csrfToken);

  return Response.redirect(consentUrl.toString());
}

/**
 * POST /api/oauth/authorize
 * Called by the consent page when the user clicks "Erlauben".
 * Generates the auth code and redirects back to the client.
 */
export async function POST(request: NextRequest) {
  const ctx = await authorize("integrations.oauth.authorize");
  if (ctx instanceof Response) return ctx;

  const body = await request.formData();
  const clientId = body.get("client_id") as string;
  const redirectUri = body.get("redirect_uri") as string;
  const codeChallenge = body.get("code_challenge") as string;
  const scope = (body.get("scope") as string) || "";
  const state = (body.get("state") as string) || "";
  const action = body.get("action") as string;
  const submittedCsrf = (body.get("csrf") as string) || "";

  if (!clientId || !redirectUri || !codeChallenge) {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }

  // CSRF: require a matching token from the cookie set during GET above.
  const cookieStore = await cookies();
  const csrfCookie = cookieStore.get("oauth_csrf")?.value;
  if (!csrfCookie || !submittedCsrf || !safeEqual(csrfCookie, submittedCsrf)) {
    return Response.json({ error: "invalid_request", error_description: "CSRF check failed" }, { status: 400 });
  }
  cookieStore.delete("oauth_csrf");

  // Re-validate client, redirect target and challenge: the hidden form
  // fields could have been changed on the way.
  const client = await getOAuthClient(clientId);
  const redirect = client ? checkRedirectUri(client, redirectUri) : null;
  if (!client || !redirect?.ok) {
    return Response.json({ error: "invalid_client" }, { status: 400 });
  }
  if (!isValidCodeChallenge(codeChallenge)) {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }

  // Only redirect with the error back to a *validated* redirect_uri.
  if (action === "deny") {
    const callbackUrl = new URL(redirect.url);
    callbackUrl.searchParams.set("error", "access_denied");
    callbackUrl.searchParams.set("error_description", "User denied the authorization request");
    if (state) callbackUrl.searchParams.set("state", state);
    return Response.redirect(callbackUrl.toString(), 303);
  }

  // The scope the person saw on the consent page, checked again: the form
  // field could have been changed on the way.
  const requested = parseRequestedScopes(scope);
  if (!requested.ok) return invalidScope(requested.unknown);
  if (requested.scopes.length === 0) return invalidScope([]);

  // Generate authorization code; persist only SHA-256(code) in DB.
  const code = generateSecureToken(32);
  const codeHash = hashToken(code);

  await db.insert(oauthAuthorizationCodes).values({
    codeHash,
    clientId,
    userId: ctx.user.id,
    codeChallenge,
    redirectUri,
    scope: requested.scopes.join(" "),
    // The grant is for the restaurant that is active right now.
    restaurantId: ctx.restaurantId,
    expiresAt: new Date(Date.now() + 5 * 60 * 1000),
  });

  // Audit: the person connected the application. Scopes only, never the code.
  await recordEvent(ctx, {
    action: "oauth.granted",
    entity: { type: "oauth_client", id: clientId, label: client.name },
    changes: change("scopes", null, requested.scopes),
  });

  const callbackUrl = new URL(redirect.url);
  callbackUrl.searchParams.set("code", code);
  if (state) callbackUrl.searchParams.set("state", state);

  return Response.redirect(callbackUrl.toString(), 303);
}
