import { checkRateLimit } from "@/lib/api-rate-limit";
import { isMcpResource } from "@/lib/mcp/config";
import { CORS_HEADERS, corsJson, preflight, wwwAuthenticate } from "@/lib/mcp/http";
import { PARSE_ERROR, handleMessage, rpcError, type McpSession } from "@/lib/mcp/server";
import { resolveBoundAccess } from "@/lib/permissions/access";
import { OAUTH_TOKEN_PREFIX, oauthIdentity } from "@/lib/permissions/identity";

/**
 * POST /api/mcp (https://mcp.platzeo.de, mapped here by proxy.ts)
 *
 * The MCP server for AI assistants (lib/mcp). Every request carries an
 * OAuth access token that was issued for this server (RFC 8707: its
 * `resource`) and is bound to one restaurant. A token of the public API or
 * of a website is refused, and so is a request without a token; the 401
 * tells the client where to get one (RFC 9728).
 */

const CALLS_PER_MINUTE = 120;

function unauthorized(description?: string): Response {
  return corsJson(
    { error: "invalid_token", error_description: description ?? "An access token for the Platzeo MCP server is required" },
    {
      status: 401,
      headers: {
        "WWW-Authenticate": wwwAuthenticate(description ? { code: "invalid_token", description } : undefined),
      },
    },
  );
}

async function session(request: Request): Promise<McpSession | Response> {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(request.headers.get("authorization") ?? "");
  if (!match) return unauthorized();
  const token = match[1];
  if (!token.startsWith(OAUTH_TOKEN_PREFIX)) return unauthorized("The token is not a Platzeo access token");

  const identity = await oauthIdentity(token);
  if (!identity || identity.kind !== "oauth") return unauthorized("The token is invalid or expired");
  if (!isMcpResource(identity.resource)) return unauthorized("The token was not issued for the MCP server");

  // The person who connected must still hold the restaurant: a token whose
  // person left the team stands for nothing (access.ts).
  const access = await resolveBoundAccess(identity);
  if (!access) return unauthorized("The connection no longer has access to the restaurant");

  return { identity, permissions: access.permissions, restaurantName: access.restaurant.name };
}

export async function POST(request: Request) {
  const caller = await session(request);
  if (caller instanceof Response) return caller;

  const limit = await checkRateLimit(`mcp:user:${caller.identity.user.id}`, CALLS_PER_MINUTE, 60_000);
  if (!limit.allowed) {
    return corsJson(rpcError(null, -32000, "Too many requests. Try again in a minute."), {
      status: 429,
      headers: { "Retry-After": String(Math.max(1, Math.ceil((limit.resetAt - Date.now()) / 1000))) },
    });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return corsJson(rpcError(null, PARSE_ERROR, "Parse error"), { status: 400 });
  }

  if (Array.isArray(body)) {
    if (body.length === 0) return corsJson(rpcError(null, -32600, "Invalid request"), { status: 400 });
    const answers: object[] = [];
    for (const message of body) {
      const answer = await handleMessage(caller, message);
      if (answer) answers.push(answer);
    }
    return answers.length > 0 ? corsJson(answers) : new Response(null, { status: 202, headers: CORS_HEADERS });
  }

  const answer = await handleMessage(caller, body);
  if (!answer) return new Response(null, { status: 202, headers: CORS_HEADERS });
  return corsJson(answer);
}

// route-methods: refuses GET, DELETE (both answer 405 here, see below)

/** No event stream: this server never sends anything on its own. */
export function GET() {
  return new Response(null, { status: 405, headers: { ...CORS_HEADERS, Allow: "POST, OPTIONS" } });
}

/** Stateless: there is no session to end. */
export function DELETE() {
  return new Response(null, { status: 405, headers: { ...CORS_HEADERS, Allow: "POST, OPTIONS" } });
}

export function OPTIONS() {
  return preflight();
}
