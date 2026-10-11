/**
 * Headers of the endpoints MCP clients call: the MCP server, the metadata
 * documents and client registration. Some clients run in a browser (the MCP
 * Inspector, web IDEs), so these answer any origin. None of them reads a
 * cookie: the caller is the bearer token or nobody, so a page on another
 * site gains nothing it could not get from a script on its own server.
 */
import { MCP_DEFAULT_SCOPES } from "@/lib/permissions/oauth-scopes";
import { mcpResourceMetadataUrl } from "./config";

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id, Mcp-Protocol-Version",
  "Access-Control-Max-Age": "86400",
};

export function preflight(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export function corsJson(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return Response.json(body, {
    status: init.status ?? 200,
    headers: { "Cache-Control": "no-store", ...CORS_HEADERS, ...init.headers },
  });
}

/** RFC 6750 / RFC 9728: where a client finds out how to get a token. */
export function wwwAuthenticate(error?: { code: "invalid_token" | "insufficient_scope"; description: string }): string {
  const parts = [
    `resource_metadata="${mcpResourceMetadataUrl()}"`,
    `scope="${MCP_DEFAULT_SCOPES.join(" ")}"`,
  ];
  if (error) parts.push(`error="${error.code}"`, `error_description="${error.description.replace(/"/g, "'")}"`);
  return `Bearer ${parts.join(", ")}`;
}
