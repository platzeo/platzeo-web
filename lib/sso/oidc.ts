/**
 * Single sign-on with a Platzeo account for Platzeo's own tools, as an
 * OpenID Connect provider at /api/sso. Today the only client is the helpdesk
 * at support.platzeo.de (Zammad).
 *
 * This is kept apart from the OAuth server under /api/oauth on purpose: that
 * one hands out API access to a restaurant, with a consent page and a grant
 * the restaurant can end. Signing in to a first-party tool needs neither; it
 * only tells the tool who the person is.
 *
 * - Clients are fixed here, not registered. Each has exactly one redirect URI
 *   and must use PKCE (S256); none has a secret.
 * - The code is not stored. It is a signed, short-lived record of the request
 *   (who, for which client and redirect URI, with which PKCE challenge and
 *   nonce). Without the verifier, which only the client's session holds, a
 *   code that leaks is worthless, and it runs out after a minute.
 * - Only an address the person has confirmed is passed on. The helpdesk
 *   links an existing account by email, so an unconfirmed address could
 *   otherwise open somebody else's account there.
 * - ID tokens are signed with RS256. The private key is SSO_SIGNING_KEY (PEM;
 *   literal "\n" sequences are allowed). Without it the endpoints answer 503.
 */
import { createHash, createHmac, createPrivateKey, createPublicKey, sign, type KeyObject } from "crypto";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { appBaseUrl, safeEqual } from "@/lib/security";

export type SsoClient = {
  clientId: string;
  name: string;
  redirectUri: string;
};

/** The tools that may sign people in with their Platzeo account. */
export function ssoClients(): SsoClient[] {
  return [
    {
      clientId: "zammad",
      name: "Platzeo Support",
      redirectUri: process.env.SSO_ZAMMAD_REDIRECT_URI || "https://support.platzeo.de/auth/openid_connect/callback",
    },
  ];
}

export function ssoClient(clientId: string | null | undefined): SsoClient | null {
  if (!clientId) return null;
  return ssoClients().find((c) => c.clientId === clientId) ?? null;
}

export function ssoIssuer(): string {
  return `${appBaseUrl()}/api/sso`;
}

export const SSO_SCOPES = ["openid", "email", "profile"] as const;
const CODE_TTL_S = 60;
const ACCESS_TTL_S = 300;
const ID_TOKEN_TTL_S = 300;

// ─── Keys ───────────────────────────────────────────────────────────

type SigningKey = { privateKey: KeyObject; jwk: Record<string, string> };
let cachedKey: { pem: string; key: SigningKey } | null = null;

/** The RS256 key from SSO_SIGNING_KEY, or null when it is not configured. */
export function signingKey(): SigningKey | null {
  const raw = process.env.SSO_SIGNING_KEY;
  if (!raw) return null;
  const pem = raw.includes("\\n") ? raw.replace(/\\n/g, "\n") : raw;
  if (cachedKey?.pem === pem) return cachedKey.key;
  const privateKey = createPrivateKey(pem);
  const pub = createPublicKey(privateKey).export({ format: "jwk" }) as { n: string; e: string };
  const kid = createHash("sha256").update(pub.n).digest("base64url").slice(0, 16);
  const key = { privateKey, jwk: { kty: "RSA", use: "sig", alg: "RS256", kid, n: pub.n, e: pub.e } };
  cachedKey = { pem, key };
  return key;
}

function b64(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

export function signJwt(payload: Record<string, unknown>, key: SigningKey): string {
  const head = b64({ alg: "RS256", typ: "JWT", kid: key.jwk.kid });
  const body = b64(payload);
  const signature = sign("RSA-SHA256", Buffer.from(`${head}.${body}`), key.privateKey).toString("base64url");
  return `${head}.${body}.${signature}`;
}

// ─── Codes and access tokens (HMAC-sealed, not stored) ──────────────

function macSecret(): string {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set");
  return secret;
}

function seal(kind: "code" | "access", payload: Record<string, unknown>): string {
  const body = b64(payload);
  const mac = createHmac("sha256", macSecret()).update(`sso-${kind}:${body}`).digest("base64url");
  return `${body}.${mac}`;
}

function unseal<T>(kind: "code" | "access", value: string): T | null {
  const [body, mac, extra] = value.split(".");
  if (!body || !mac || extra !== undefined) return null;
  const expected = createHmac("sha256", macSecret()).update(`sso-${kind}:${body}`).digest("base64url");
  if (!safeEqual(mac, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T & { exp?: number };
    if (typeof payload.exp !== "number" || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export type CodePayload = {
  sub: string;
  client: string;
  redirect: string;
  challenge: string;
  nonce: string | null;
  scope: string;
  exp: number;
};

export function issueCode(data: Omit<CodePayload, "exp">): string {
  return seal("code", { ...data, exp: Math.floor(Date.now() / 1000) + CODE_TTL_S });
}

export function readCode(code: string): CodePayload | null {
  return unseal<CodePayload>("code", code);
}

type AccessPayload = { sub: string; client: string; scope: string; exp: number };

export function issueAccessToken(data: Omit<AccessPayload, "exp">): string {
  return "plz_sso_" + seal("access", { ...data, exp: Math.floor(Date.now() / 1000) + ACCESS_TTL_S });
}

export function readAccessToken(token: string): AccessPayload | null {
  if (!token.startsWith("plz_sso_")) return null;
  return unseal<AccessPayload>("access", token.slice("plz_sso_".length));
}

export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

// ─── The person ─────────────────────────────────────────────────────

export type SsoPerson = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  orgId: string | null;
  emailVerified: boolean;
};

export async function loadPerson(id: string): Promise<SsoPerson | null> {
  const [row] = await db
    .select({
      id: users.id,
      email: users.email,
      firstName: users.firstName,
      lastName: users.lastName,
      orgId: users.orgId,
      emailVerifiedAt: users.emailVerifiedAt,
    })
    .from(users)
    .where(eq(users.id, id))
    .limit(1);
  if (!row) return null;
  return {
    id: row.id,
    email: row.email.toLowerCase(),
    firstName: row.firstName,
    lastName: row.lastName,
    orgId: row.orgId,
    emailVerified: !!row.emailVerifiedAt,
  };
}

/** The claims for the scopes granted. `sub` is the user's id and never changes. */
export function claimsFor(person: SsoPerson, scope: string): Record<string, unknown> {
  const scopes = new Set(scope.split(" "));
  const claims: Record<string, unknown> = { sub: person.id };
  if (scopes.has("email")) {
    claims.email = person.email;
    claims.email_verified = person.emailVerified;
  }
  if (scopes.has("profile")) {
    claims.name = `${person.firstName} ${person.lastName}`.trim();
    claims.given_name = person.firstName;
    claims.family_name = person.lastName;
  }
  return claims;
}

export function issueIdToken(
  person: SsoPerson,
  code: CodePayload,
  accessToken: string,
  key: SigningKey,
): string {
  const now = Math.floor(Date.now() / 1000);
  // at_hash (OIDC Core 3.1.3.6): left half of SHA-256 of the access token.
  const atHash = createHash("sha256").update(accessToken).digest().subarray(0, 16).toString("base64url");
  return signJwt(
    {
      iss: ssoIssuer(),
      aud: code.client,
      iat: now,
      exp: now + ID_TOKEN_TTL_S,
      at_hash: atHash,
      ...(code.nonce ? { nonce: code.nonce } : {}),
      ...claimsFor(person, code.scope),
    },
    key,
  );
}

export const SSO_ACCESS_TTL_S = ACCESS_TTL_S;
