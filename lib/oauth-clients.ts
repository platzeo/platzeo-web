import { db } from "@/lib/db";
import { oauthClients } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { appBaseUrl } from "@/lib/security";

/**
 * OAuth clients and the rules for where an authorization may be sent.
 *
 * All clients are public clients (no secret) and must use PKCE with S256.
 *
 * Redirect URI rules, checked by `checkRedirectUri` at every step
 * (authorize, consent, approval):
 *
 *  1. An absolute URL without fragment and without user:password@.
 *  2. Scheme https. Plain http only for a loopback host (localhost,
 *     127.0.0.1, [::1]): that sends the browser to the same machine it runs
 *     on, which is what a local WordPress or a development tool needs.
 *  3. An ordinary client: the URI must equal one of its registered URIs,
 *     character for character.
 *  4. The WordPress plugin (`wordpress-plugin`) runs on any customer site, so
 *     its URIs cannot be registered one by one. For this client the URI must
 *     be the plugin's callback and nothing else: the path ends in
 *     `/wp-admin/admin-post.php` and the query is exactly
 *     `action=platzeo_oauth_callback`. The host is free, which is why the
 *     consent page names it and the code is bound to the exact URI.
 *
 *  5. A client that registered itself (`dynamic`, RFC 7591: the MCP clients
 *     of AI assistants) may also name an app of its own on the device: a
 *     private-use scheme such as `cursor://…` (RFC 8252, 7.1). Never one a
 *     browser runs or reads (javascript:, data:, file: and the like), and
 *     still registered character for character as in rule 3.
 *
 * The stored `redirect_uris` of the WordPress client (older databases hold
 * `["*"]`) are not consulted for rule 4; `"*"` never matches anything.
 */

export const WORDPRESS_CLIENT_ID = "wordpress-plugin";
export const WORDPRESS_CLIENT_NAME = "platzeo WordPress Plugin";
const WORDPRESS_CALLBACK_PATH_SUFFIX = "/wp-admin/admin-post.php";
const WORDPRESS_CALLBACK_QUERY = "?action=platzeo_oauth_callback";

export interface OAuthClientLike {
  clientId: string;
  name: string;
  redirectUris: string[];
  /** Registered by the application itself (rule 5); its name is its own claim. */
  dynamic: boolean;
}

export type RedirectCheck =
  | {
      ok: true;
      url: URL;
      /** Host (with a non-default port) as shown to the person who consents. */
      displayHost: string;
      /** True when the target is one site among many (rule 4). */
      anySite: boolean;
    }
  | { ok: false; reason: RedirectRejection };

export type RedirectRejection =
  | "not_a_url"
  | "has_fragment"
  | "has_credentials"
  | "scheme_not_allowed"
  | "not_registered"
  | "not_the_plugin_callback";

function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "[::1]";
}

// Schemes no app on a device owns: the browser runs, reads or sends them
// itself. Rule 5 never lets a client register one of these.
const NOT_AN_APP_SCHEME = new Set([
  "http:",
  "https:",
  "javascript:",
  "data:",
  "file:",
  "blob:",
  "about:",
  "vbscript:",
  "filesystem:",
  "view-source:",
  "chrome:",
  "ws:",
  "wss:",
  "ftp:",
  "mailto:",
  "tel:",
  "sms:",
  "intent:",
]);

/** A private-use scheme of an app (rule 5): `cursor:`, `com.example.app:`. */
function isAppScheme(protocol: string): boolean {
  return /^[a-z][a-z0-9+.-]*:$/.test(protocol) && !NOT_AN_APP_SCHEME.has(protocol);
}

export function checkRedirectUri(
  client: Pick<OAuthClientLike, "clientId" | "redirectUris"> & { dynamic?: boolean },
  redirectUri: string,
): RedirectCheck {
  let url: URL;
  try {
    url = new URL(redirectUri);
  } catch {
    return { ok: false, reason: "not_a_url" };
  }
  if (url.hash || redirectUri.includes("#")) return { ok: false, reason: "has_fragment" };
  if (url.username || url.password) return { ok: false, reason: "has_credentials" };
  const loopback = isLoopbackHost(url.hostname);
  const appScheme = client.dynamic === true && isAppScheme(url.protocol);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback) && !appScheme) {
    return { ok: false, reason: "scheme_not_allowed" };
  }

  // An app scheme has no host to speak of; the scheme names the app.
  const displayHost = appScheme ? `${url.protocol}//${url.host}` : url.host;

  if (client.clientId === WORDPRESS_CLIENT_ID) {
    // Compare against the string as sent, not a normalised form: a path
    // with dot segments or an encoded slash must not slip through.
    const expectedTail = WORDPRESS_CALLBACK_PATH_SUFFIX + WORDPRESS_CALLBACK_QUERY;
    const plain =
      redirectUri.endsWith(expectedTail) &&
      url.pathname.endsWith(WORDPRESS_CALLBACK_PATH_SUFFIX) &&
      url.search === WORDPRESS_CALLBACK_QUERY &&
      !/[\\\s]|%2f|%5c|\/\.{1,2}\//i.test(redirectUri.slice(redirectUri.indexOf("://") + 3));
    if (!plain) return { ok: false, reason: "not_the_plugin_callback" };
    return { ok: true, url, displayHost, anySite: true };
  }

  const registered = client.redirectUris.some((allowed) => allowed !== "*" && allowed === redirectUri);
  if (!registered) return { ok: false, reason: "not_registered" };
  return { ok: true, url, displayHost, anySite: false };
}

/**
 * Public base URL of the OAuth pages (authorize, consent). On the platzeo.de
 * deployment that is the oauth subdomain nginx maps onto /api/oauth/*;
 * anywhere else (local, tests, staging) it is the app itself. Never derived
 * from the request's Host header. `OAUTH_PUBLIC_URL` overrides it.
 */
export function oauthBaseUrl(): string {
  const override = process.env.OAUTH_PUBLIC_URL;
  if (override) return override.replace(/\/+$/, "");
  const base = appBaseUrl();
  try {
    const host = new URL(base).hostname.toLowerCase();
    if (host === "platzeo.de" || host === "www.platzeo.de") return "https://oauth.platzeo.de";
  } catch {
    // fall through
  }
  return base;
}

/**
 * The client row for `clientId`. The WordPress plugin client is part of the
 * product, so it is created on first use instead of depending on a seed.
 */
export async function getOAuthClient(clientId: string): Promise<OAuthClientLike | null> {
  const [existing] = await db
    .select({
      clientId: oauthClients.clientId,
      name: oauthClients.name,
      redirectUris: oauthClients.redirectUris,
      dynamic: oauthClients.dynamic,
    })
    .from(oauthClients)
    .where(eq(oauthClients.clientId, clientId))
    .limit(1);
  if (existing) return existing;
  if (clientId !== WORDPRESS_CLIENT_ID) return null;
  const created = await ensureWordPressClient();
  return { clientId: created.clientId, name: created.name, redirectUris: created.redirectUris, dynamic: false };
}

/**
 * Makes sure the WordPress plugin client exists. Does not touch an existing
 * row: its registered URIs play no part in the redirect check (rule 4).
 */
export async function ensureWordPressClient() {
  await db
    .insert(oauthClients)
    .values({ clientId: WORDPRESS_CLIENT_ID, name: WORDPRESS_CLIENT_NAME, redirectUris: [] })
    .onConflictDoNothing({ target: oauthClients.clientId });
  const [row] = await db
    .select()
    .from(oauthClients)
    .where(eq(oauthClients.clientId, WORDPRESS_CLIENT_ID))
    .limit(1);
  return row;
}

// ─── PKCE ───────────────────────────────────────────────────────────

/** An S256 challenge is base64url(sha256(verifier)): exactly 43 characters. */
export function isValidCodeChallenge(value: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(value);
}

/** RFC 7636: 43 to 128 characters from the unreserved set. */
export function isValidCodeVerifier(value: string): boolean {
  return /^[A-Za-z0-9._~-]{43,128}$/.test(value);
}
