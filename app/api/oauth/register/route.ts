import { db } from "@/lib/db";
import { oauthClients } from "@/lib/db/schema";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { checkRedirectUri } from "@/lib/oauth-clients";
import { corsJson, preflight } from "@/lib/mcp/http";
import { clientIp, generateSecureToken } from "@/lib/security";

/**
 * POST /api/oauth/register
 *
 * Dynamic client registration (RFC 7591) for MCP clients: an AI assistant
 * registers itself before it sends a person to the consent page. Every
 * client is public (no secret, PKCE as for all clients) and its redirect
 * URIs follow rule 5 of lib/oauth-clients.ts. A registration grants
 * nothing: a person still has to allow the connection on the consent page,
 * which says that the name is the application's own claim and shows where
 * the access goes. Clients that never connect are removed by the nightly
 * job (lib/account-retention.ts).
 */

const REGISTRATIONS_PER_HOUR = 30;
const HOUR_MS = 3_600_000;
const MAX_REDIRECT_URIS = 10;
const MAX_URI_LENGTH = 2000;
const DEFAULT_NAME = "KI-Assistent";

const GRANT_TYPES = new Set(["authorization_code", "refresh_token"]);

function refuse(error: "invalid_client_metadata" | "invalid_redirect_uri", description: string): Response {
  return corsJson({ error, error_description: description }, { status: 400 });
}

/** The name as a person reads it: one line of printable text, at most 100 characters. */
function cleanName(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_NAME;
  const name = value.replace(/[\p{C}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 100).trim();
  return name || DEFAULT_NAME;
}

function stringList(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) return null;
  return value as string[];
}

export async function POST(request: Request) {
  const limit = await rateLimitDb(`oauth-register:ip:${clientIp(request)}`, REGISTRATIONS_PER_HOUR, HOUR_MS);
  if (!limit.ok) {
    return corsJson(
      { error: "slow_down", error_description: "Too many registrations from this address" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }

  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return refuse("invalid_client_metadata", "The body must be a JSON object");
  }
  const metadata = body as Record<string, unknown>;

  const redirectUris = stringList(metadata.redirect_uris);
  if (!redirectUris || redirectUris.length === 0) {
    return refuse("invalid_redirect_uri", "redirect_uris must be a non-empty array of strings");
  }
  if (redirectUris.length > MAX_REDIRECT_URIS) {
    return refuse("invalid_redirect_uri", `At most ${MAX_REDIRECT_URIS} redirect_uris`);
  }
  for (const uri of redirectUris) {
    const check =
      uri.length <= MAX_URI_LENGTH && !uri.includes("\u0000")
        ? checkRedirectUri({ clientId: "", redirectUris: [uri], dynamic: true }, uri)
        : null;
    if (!check?.ok) {
      return refuse(
        "invalid_redirect_uri",
        "Each redirect URI must be https, http on a loopback address, or a private-use scheme of an app",
      );
    }
  }

  const grantTypes = stringList(metadata.grant_types);
  if (!grantTypes || grantTypes.some((g) => !GRANT_TYPES.has(g))) {
    return refuse("invalid_client_metadata", "Only the grant types authorization_code and refresh_token are supported");
  }
  const responseTypes = stringList(metadata.response_types);
  if (!responseTypes || responseTypes.some((r) => r !== "code")) {
    return refuse("invalid_client_metadata", "Only the response type code is supported");
  }
  // A client that asks for a secret gets none: every client here is public
  // and proves itself with PKCE. RFC 7591 lets the server say so in the answer.

  const clientId = `plz_mcp_${generateSecureToken(18)}`;
  const name = cleanName(metadata.client_name);
  const [row] = await db
    .insert(oauthClients)
    .values({ clientId, name, redirectUris: [...new Set(redirectUris)], dynamic: true })
    .returning();

  return corsJson(
    {
      client_id: row.clientId,
      client_id_issued_at: Math.floor(row.createdAt.getTime() / 1000),
      client_name: row.name,
      redirect_uris: row.redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    { status: 201 },
  );
}

export function OPTIONS() {
  return preflight();
}
