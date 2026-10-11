import { oauthIssuer } from "@/lib/mcp/config";
import { corsJson, preflight } from "@/lib/mcp/http";
import { OAUTH_SCOPES } from "@/lib/permissions/oauth-scopes";

/**
 * GET /.well-known/oauth-authorization-server (proxy.ts maps it here)
 *
 * Authorization server metadata (RFC 8414), which MCP clients read to find
 * the endpoints. The endpoints are named below /api/oauth on every host:
 * the OAuth host passes /api through to the app (nginx and proxy.ts), and
 * locally the issuer is the app itself.
 */
export function GET() {
  const issuer = oauthIssuer();
  const endpoint = (name: string) => `${issuer}/api/oauth/${name}`;
  return corsJson(
    {
      issuer,
      authorization_endpoint: endpoint("authorize"),
      token_endpoint: endpoint("token"),
      revocation_endpoint: endpoint("revoke"),
      registration_endpoint: endpoint("register"),
      scopes_supported: Object.entries(OAUTH_SCOPES)
        .filter(([, scope]) => scope.available)
        .map(([name]) => name),
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      service_documentation: "https://www.platzeo.de/dokumentation",
    },
    { headers: { "Cache-Control": "public, max-age=3600" } },
  );
}

export function OPTIONS() {
  return preflight();
}
