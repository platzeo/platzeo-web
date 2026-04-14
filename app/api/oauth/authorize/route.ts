import { type NextRequest } from "next/server";
import { randomBytes } from "crypto";
import { db } from "@/lib/db";
import { oauthClients } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { auth } from "@/lib/auth";

// ─── In-memory authorization code store (5-minute TTL) ─────────────

interface AuthCode {
  code: string;
  userId: string;
  clientId: string;
  codeChallenge: string;
  redirectUri: string;
  scope: string;
  expiresAt: number;
}

// Exported so the token endpoint can consume codes
export const authorizationCodes = new Map<string, AuthCode>();

// Cleanup expired codes periodically
function cleanupExpiredCodes() {
  const now = Date.now();
  for (const [key, value] of authorizationCodes) {
    if (value.expiresAt < now) {
      authorizationCodes.delete(key);
    }
  }
}

// Run cleanup every 60 seconds
if (typeof globalThis !== "undefined") {
  const g = globalThis as Record<string, unknown>;
  if (!g.__oauthCodeCleanupInterval) {
    g.__oauthCodeCleanupInterval = setInterval(cleanupExpiredCodes, 60_000);
  }
}

/**
 * Validates that a redirect URI is allowed for the given client.
 */
function isRedirectUriAllowed(redirectUri: string, allowedUris: string[]): boolean {
  if (allowedUris.includes("*")) {
    try {
      const url = new URL(redirectUri);
      return url.pathname.includes("admin-post.php");
    } catch {
      return false;
    }
  }
  return allowedUris.includes(redirectUri);
}

/**
 * GET /api/oauth/authorize
 * Validates parameters, checks session, then redirects to the consent page.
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

  // ── Validate required params ───────────────────────────────────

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

  // ── Validate client ────────────────────────────────────────────

  const [client] = await db
    .select()
    .from(oauthClients)
    .where(eq(oauthClients.clientId, clientId))
    .limit(1);

  if (!client) {
    return Response.json(
      { error: "invalid_client", error_description: "Unknown client_id" },
      { status: 400 }
    );
  }

  // ── Validate redirect URI ─────────────────────────────────────

  if (!isRedirectUriAllowed(redirectUri, client.redirectUris)) {
    return Response.json(
      { error: "invalid_request", error_description: "redirect_uri is not allowed for this client" },
      { status: 400 }
    );
  }

  // ── Check authentication ──────────────────────────────────────

  const session = await auth();

  if (!session?.user?.id) {
    const proto = request.headers.get("x-forwarded-proto") || "https";
    const host = request.headers.get("host") || "oauth.platzeo.de";
    const originalUri = request.headers.get("x-original-uri") || `${request.nextUrl.pathname}${request.nextUrl.search}`;
    const currentUrl = `${proto}://${host}${originalUri}`;
    const loginUrl = new URL("/login", `${proto}://www.platzeo.de`);
    loginUrl.searchParams.set("callbackUrl", currentUrl);
    return Response.redirect(loginUrl.toString());
  }

  // ── Redirect to consent page ──────────────────────────────────

  const proto = request.headers.get("x-forwarded-proto") || "https";
  const consentUrl = new URL("/api/oauth/consent", `${proto}://oauth.platzeo.de`);
  consentUrl.searchParams.set("client_id", clientId);
  consentUrl.searchParams.set("client_name", client.name);
  consentUrl.searchParams.set("redirect_uri", redirectUri);
  consentUrl.searchParams.set("code_challenge", codeChallenge);
  consentUrl.searchParams.set("scope", scope);
  if (state) consentUrl.searchParams.set("state", state);

  return Response.redirect(consentUrl.toString());
}

/**
 * POST /api/oauth/authorize
 * Called by the consent page when the user clicks "Erlauben".
 * Generates the auth code and redirects back to the client.
 */
export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const body = await request.formData();
  const clientId = body.get("client_id") as string;
  const redirectUri = body.get("redirect_uri") as string;
  const codeChallenge = body.get("code_challenge") as string;
  const scope = body.get("scope") as string || "";
  const state = body.get("state") as string || "";
  const action = body.get("action") as string;

  if (!clientId || !redirectUri || !codeChallenge) {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }

  // If user denied, redirect back with error
  if (action === "deny") {
    const callbackUrl = new URL(redirectUri);
    callbackUrl.searchParams.set("error", "access_denied");
    callbackUrl.searchParams.set("error_description", "User denied the authorization request");
    if (state) callbackUrl.searchParams.set("state", state);
    return Response.redirect(callbackUrl.toString(), 303);
  }

  // Re-validate client
  const [client] = await db
    .select()
    .from(oauthClients)
    .where(eq(oauthClients.clientId, clientId))
    .limit(1);

  if (!client || !isRedirectUriAllowed(redirectUri, client.redirectUris)) {
    return Response.json({ error: "invalid_client" }, { status: 400 });
  }

  // Generate authorization code
  const code = randomBytes(32).toString("hex");

  authorizationCodes.set(code, {
    code,
    userId: session.user.id,
    clientId,
    codeChallenge,
    redirectUri,
    scope,
    expiresAt: Date.now() + 5 * 60 * 1000,
  });

  const callbackUrl = new URL(redirectUri);
  callbackUrl.searchParams.set("code", code);
  if (state) callbackUrl.searchParams.set("state", state);

  return Response.redirect(callbackUrl.toString(), 303);
}
