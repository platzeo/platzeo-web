import { afterEach, describe, expect, it, vi } from "vitest";

// lib/oauth-clients.ts imports the database module, which only needs a URL
// to be present when it is loaded. The functions tested here run no query.
vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgres://unit:unit@127.0.0.1:1/unit";
});

import { checkRedirectUri } from "@/lib/oauth-clients";
import { isMcpResource, mcpResourceMetadataUrl, mcpUrl } from "@/lib/mcp/config";
import { MCP_DEFAULT_SCOPES, OAUTH_SCOPES, isMcpOnlyScope, permissionsOfScopeString } from "@/lib/permissions/oauth-scopes";
import { OAUTH_PERMISSIONS } from "@/lib/permissions/catalogue";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("where the MCP server lives", () => {
  it("is its own host on platzeo.de and /api/mcp elsewhere", () => {
    vi.stubEnv("MCP_PUBLIC_URL", "");
    vi.stubEnv("AUTH_URL", "https://www.platzeo.de");
    expect(mcpUrl()).toBe("https://mcp.platzeo.de");
    expect(mcpResourceMetadataUrl()).toBe("https://mcp.platzeo.de/.well-known/oauth-protected-resource");

    vi.stubEnv("AUTH_URL", "http://localhost:3000/");
    expect(mcpUrl()).toBe("http://localhost:3000/api/mcp");
    expect(mcpResourceMetadataUrl()).toBe("http://localhost:3000/.well-known/oauth-protected-resource/api/mcp");
  });

  it("takes the server as clients name it, and nothing else", () => {
    vi.stubEnv("MCP_PUBLIC_URL", "");
    vi.stubEnv("AUTH_URL", "https://www.platzeo.de");
    for (const ok of ["https://mcp.platzeo.de", "https://mcp.platzeo.de/", "https://mcp.platzeo.de/mcp"]) {
      expect(isMcpResource(ok), ok).toBe(true);
    }
    for (const bad of [
      "https://mcp.platzeo.de.evil.example/",
      "https://evil.example/https://mcp.platzeo.de",
      "http://mcp.platzeo.de/",
      "https://www.platzeo.de/api/mcp",
      "https://mcp.platzeo.de/?x=1",
      "https://user@mcp.platzeo.de/",
      "not a url",
      "",
      null,
    ]) {
      expect(isMcpResource(bad), String(bad)).toBe(false);
    }

    vi.stubEnv("AUTH_URL", "http://localhost:3000");
    expect(isMcpResource("http://localhost:3000/api/mcp")).toBe(true);
    expect(isMcpResource("http://localhost:3000/api/mcp/")).toBe(true);
    expect(isMcpResource("http://localhost:3000/api/mcpx")).toBe(false);
    expect(isMcpResource("http://localhost:3000/api/admin")).toBe(false);
  });
});

describe("redirect URIs of clients that registered themselves (rule 5)", () => {
  const app = "cursor://anysphere.cursor-retrieval/oauth/callback";

  it("allows an app's own scheme only for such a client", () => {
    expect(checkRedirectUri({ clientId: "plz_mcp_x", redirectUris: [app], dynamic: true }, app).ok).toBe(true);
    expect(checkRedirectUri({ clientId: "partner", redirectUris: [app] }, app)).toEqual({
      ok: false,
      reason: "scheme_not_allowed",
    });
  });

  it("never allows a scheme the browser runs or reads itself", () => {
    for (const uri of [
      "javascript:alert(1)",
      "data:text/html,x",
      "file:///etc/passwd",
      "vbscript:x",
      "blob:https://a.example/x",
      "http://evil.example/cb",
      "intent://x#Intent;end",
    ]) {
      const result = checkRedirectUri({ clientId: "plz_mcp_x", redirectUris: [uri], dynamic: true }, uri);
      expect(result.ok, uri).toBe(false);
    }
  });

  it("still needs the exact registered URI", () => {
    const result = checkRedirectUri(
      { clientId: "plz_mcp_x", redirectUris: [app], dynamic: true },
      "cursor://anysphere.cursor-retrieval/oauth/other",
    );
    expect(result).toEqual({ ok: false, reason: "not_registered" });
  });
});

describe("the scopes of the MCP server", () => {
  it("are available, MCP-only, and grant only what an OAuth token may hold", () => {
    for (const name of MCP_DEFAULT_SCOPES) {
      expect(OAUTH_SCOPES[name].available, name).toBe(true);
      expect(isMcpOnlyScope(name), name).toBe(true);
      for (const p of permissionsOfScopeString(name)) expect(OAUTH_PERMISSIONS.has(p), p).toBe(true);
    }
    expect(isMcpOnlyScope("restaurants")).toBe(false);
  });

  it("never reach the people-only and account-level permissions", () => {
    const all = permissionsOfScopeString(MCP_DEFAULT_SCOPES.join(" "));
    for (const p of ["guests.export", "guests.delete", "staff.manage", "billing.manage", "apikeys.manage", "integrations.oauth.authorize"] as const) {
      expect(all.has(p), p).toBe(false);
    }
  });

  it("never reach the guests' own data: guest list, signups, activity bookings, loyalty cards, the activity log", () => {
    const all = permissionsOfScopeString(MCP_DEFAULT_SCOPES.join(" "));
    for (const p of [
      "guests.read",
      "guests.update",
      "events.signups.read",
      "events.signups.manage",
      "resources.bookings.read",
      "resources.bookings.update",
      "resources.bookings.delete",
      "loyalty.scan",
      "loyalty.stamp",
      "loyalty.redeem",
      "loyalty.adjust",
      "loyalty.cards.issue",
      "loyalty.cards.update",
      "loyalty.cards.delete",
      "loyalty.export",
      "audit.read",
    ] as const) {
      expect(all.has(p), p).toBe(false);
    }
  });
});

