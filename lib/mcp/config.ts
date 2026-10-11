/**
 * Where the MCP server lives, and which tokens are for it.
 *
 * On platzeo.de the server is its own host, https://mcp.platzeo.de, which
 * proxy.ts maps onto /api/mcp. Anywhere else (local, tests) it is
 * /api/mcp of the app itself. `MCP_PUBLIC_URL` overrides both.
 *
 * A token is for the MCP server when its `resource` (RFC 8707) names it.
 * Clients send the address they were given, sometimes with a trailing slash
 * or a path below it, so anything on the server's origin below its path
 * counts as the server.
 */
import { oauthBaseUrl } from "@/lib/oauth-clients";
import { appBaseUrl } from "@/lib/security";

export const MCP_HOST = "mcp.platzeo.de";

/** The help article on connecting an assistant. proxy.ts sends browsers there. */
export const MCP_DOCS_URL = "https://www.platzeo.de/dokumentation/ki-assistent";

/** The address people paste into their assistant. No trailing slash. */
export function mcpUrl(): string {
  const override = process.env.MCP_PUBLIC_URL;
  if (override) return override.replace(/\/+$/, "");
  const base = appBaseUrl();
  try {
    const host = new URL(base).hostname.toLowerCase();
    if (host === "platzeo.de" || host === "www.platzeo.de") return `https://${MCP_HOST}`;
  } catch {
    // fall through
  }
  return `${base}/api/mcp`;
}

/** The canonical resource identifier of the MCP server (RFC 8707). */
export function mcpResource(): string {
  return mcpUrl();
}

/** Is `value` the MCP server as a client names it? */
export function isMcpResource(value: string | null | undefined): boolean {
  if (!value) return false;
  let given: URL;
  let ours: URL;
  try {
    given = new URL(value);
    ours = new URL(mcpUrl());
  } catch {
    return false;
  }
  if (given.hash || given.search || given.username || given.password) return false;
  if (given.origin !== ours.origin) return false;
  const base = ours.pathname.replace(/\/+$/, "");
  const path = given.pathname.replace(/\/+$/, "");
  return path === base || path.startsWith(`${base}/`);
}

/** Protected resource metadata (RFC 9728), as the 401 of the server names it. */
export function mcpResourceMetadataUrl(): string {
  const url = new URL(mcpUrl());
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.origin}/.well-known/oauth-protected-resource${path}`;
}

/** The issuer of the authorization server, the base of its metadata URL (RFC 8414). */
export function oauthIssuer(): string {
  return oauthBaseUrl();
}
