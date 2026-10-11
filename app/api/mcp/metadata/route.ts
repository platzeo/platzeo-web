import { mcpResource, oauthIssuer } from "@/lib/mcp/config";
import { corsJson, preflight } from "@/lib/mcp/http";
import { MCP_DEFAULT_SCOPES } from "@/lib/permissions/oauth-scopes";

/**
 * GET /.well-known/oauth-protected-resource[/<path>] (proxy.ts maps it here)
 *
 * Protected resource metadata of the MCP server (RFC 9728): which
 * authorization server issues its tokens. The 401 of the MCP server points
 * here.
 */
export function GET() {
  return corsJson(
    {
      resource: mcpResource(),
      authorization_servers: [oauthIssuer()],
      scopes_supported: [...MCP_DEFAULT_SCOPES],
      bearer_methods_supported: ["header"],
      resource_name: "Platzeo",
      resource_documentation: "https://www.platzeo.de/dokumentation",
    },
    { headers: { "Cache-Control": "public, max-age=3600" } },
  );
}

export function OPTIONS() {
  return preflight();
}
