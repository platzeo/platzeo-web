import { afterEach, describe, expect, it, vi } from "vitest";

// lib/oauth-clients.ts imports the database module, which only needs a URL
// to be present when it is loaded. The functions tested here run no query.
vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgres://unit:unit@127.0.0.1:1/unit";
});

import {
  WORDPRESS_CLIENT_ID,
  checkRedirectUri,
  isValidCodeChallenge,
  isValidCodeVerifier,
  oauthBaseUrl,
} from "@/lib/oauth-clients";

// api-auth finding 21 and seed finding 1: the WordPress plugin runs on any
// customer site, so its redirect URI cannot be registered literally. These
// are the rules the plugin (and its tests) can rely on.

const CALLBACK = "/wp-admin/admin-post.php?action=platzeo_oauth_callback";
// What older databases hold for the plugin client. It must not matter.
const wordpress = { clientId: WORDPRESS_CLIENT_ID, redirectUris: ["*"] };
const ordinary = {
  clientId: "partner-app",
  redirectUris: ["https://partner.example/oauth/callback", "http://127.0.0.1:3999/oauth/callback"],
};

function reasonOf(client: { clientId: string; redirectUris: string[] }, uri: string): string {
  const result = checkRedirectUri(client, uri);
  return result.ok ? "ok" : result.reason;
}

describe("redirect URIs of the WordPress plugin", () => {
  it("accepts the plugin callback on any https site", () => {
    for (const site of [
      "https://www.example-restaurant.de",
      "https://example-restaurant.de",
      "https://restaurant.example.co.uk:8443",
      "https://example.org/blog", // WordPress in a subdirectory
      "https://example.org/sites/zwei", // multisite
    ]) {
      expect(reasonOf(wordpress, site + CALLBACK), site).toBe("ok");
    }
  });

  it("tells the caller which host the consent page has to name", () => {
    const result = checkRedirectUri(wordpress, `https://www.example-restaurant.de${CALLBACK}`);
    expect(result).toMatchObject({ ok: true, displayHost: "www.example-restaurant.de", anySite: true });
    const withPort = checkRedirectUri(wordpress, `https://example.org:8443${CALLBACK}`);
    expect(withPort).toMatchObject({ ok: true, displayHost: "example.org:8443" });
  });

  it("shows an internationalised host in its ASCII form, so look-alike letters are visible", () => {
    const result = checkRedirectUri(wordpress, `https://bäckerei.example${CALLBACK}`);
    expect(result).toMatchObject({ ok: true, displayHost: "xn--bckerei-5wa.example" });
  });

  it("accepts http only for the machine the browser runs on", () => {
    expect(reasonOf(wordpress, `http://localhost:8088${CALLBACK}`)).toBe("ok");
    expect(reasonOf(wordpress, `http://127.0.0.1:8088${CALLBACK}`)).toBe("ok");
    expect(reasonOf(wordpress, `http://[::1]:8088${CALLBACK}`)).toBe("ok");
    expect(reasonOf(wordpress, `http://www.example-restaurant.de${CALLBACK}`)).toBe("scheme_not_allowed");
    expect(reasonOf(wordpress, `http://localhost.evil.example${CALLBACK}`)).toBe("scheme_not_allowed");
    expect(reasonOf(wordpress, `http://192.168.0.10${CALLBACK}`)).toBe("scheme_not_allowed");
  });

  it("refuses every other path or query on the site", () => {
    const site = "https://www.example-restaurant.de";
    const refused = [
      `${site}/wp-admin/admin.php?page=platzeo`,
      `${site}/wp-admin/admin-post.php`,
      `${site}/wp-admin/admin-post.php?action=other`,
      `${site}/wp-admin/admin-post.php?action=platzeo_oauth_callback&next=https://evil.example`,
      `${site}/wp-admin/admin-post.php?next=x&action=platzeo_oauth_callback`,
      `${site}/redirect?to=https://evil.example&x=${CALLBACK}`,
      `${site}/?u=${CALLBACK}`,
      `${site}/wp-admin/admin-post.phpx?action=platzeo_oauth_callback`,
      `${site}/wp-admin/../evil/wp-admin/admin-post.php?action=platzeo_oauth_callback`,
      `${site}/a%2f..%2fwp-admin/admin-post.php?action=platzeo_oauth_callback`,
      `${site}`,
    ];
    for (const uri of refused) expect(reasonOf(wordpress, uri), uri).toBe("not_the_plugin_callback");
  });

  it("refuses fragments, credentials, other schemes and things that are no URL", () => {
    const site = "https://www.example-restaurant.de";
    expect(reasonOf(wordpress, `${site}${CALLBACK}#token`)).toBe("has_fragment");
    expect(reasonOf(wordpress, `https://platzeo.de@evil.example${CALLBACK}`)).toBe("has_credentials");
    expect(reasonOf(wordpress, `https://user:pw@www.example-restaurant.de${CALLBACK}`)).toBe("has_credentials");
    expect(reasonOf(wordpress, `javascript:alert(1)//${CALLBACK}`)).toBe("scheme_not_allowed");
    expect(reasonOf(wordpress, `platzeo://callback${CALLBACK}`)).toBe("scheme_not_allowed");
    expect(reasonOf(wordpress, "*")).toBe("not_a_url");
    expect(reasonOf(wordpress, "")).toBe("not_a_url");
    expect(reasonOf(wordpress, CALLBACK)).toBe("not_a_url");
  });

  it("does not depend on what is stored for the client", () => {
    const uri = `https://www.example-restaurant.de${CALLBACK}`;
    expect(reasonOf({ clientId: WORDPRESS_CLIENT_ID, redirectUris: [] }, uri)).toBe("ok");
    expect(reasonOf({ clientId: WORDPRESS_CLIENT_ID, redirectUris: ["https://other.example/x"] }, uri)).toBe("ok");
  });
});

describe("redirect URIs of an ordinary client", () => {
  it("accepts a registered URI, character for character", () => {
    expect(reasonOf(ordinary, "https://partner.example/oauth/callback")).toBe("ok");
    expect(reasonOf(ordinary, "http://127.0.0.1:3999/oauth/callback")).toBe("ok");
    expect(checkRedirectUri(ordinary, "https://partner.example/oauth/callback")).toMatchObject({
      ok: true,
      anySite: false,
      displayHost: "partner.example",
    });
  });

  it("refuses anything that merely resembles a registered URI", () => {
    for (const uri of [
      "https://partner.example/oauth/callback/",
      "https://partner.example/oauth/callback?x=1",
      "https://PARTNER.example/oauth/callback",
      "https://partner.example.evil.test/oauth/callback",
      "https://partner.example/oauth/other",
      "http://127.0.0.1:4000/oauth/callback",
    ]) {
      expect(reasonOf(ordinary, uri), uri).toBe("not_registered");
    }
  });

  it("does not get the WordPress rule", () => {
    expect(reasonOf(ordinary, `https://www.example-restaurant.de${CALLBACK}`)).toBe("not_registered");
  });

  it("never treats a stored * as a wildcard", () => {
    const star = { clientId: "legacy", redirectUris: ["*"] };
    expect(reasonOf(star, "https://anything.example/cb")).toBe("not_registered");
    expect(reasonOf(star, "*")).toBe("not_a_url");
  });

  it("refuses a registered http URI on a host that is not loopback", () => {
    const client = { clientId: "old", redirectUris: ["http://partner.example/cb"] };
    expect(reasonOf(client, "http://partner.example/cb")).toBe("scheme_not_allowed");
  });
});

describe("PKCE formats", () => {
  it("accepts an S256 challenge: 43 base64url characters", () => {
    expect(isValidCodeChallenge("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")).toBe(true);
  });

  it("refuses anything else as a challenge", () => {
    for (const value of ["", "abc", "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM=", "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw+cM", "a".repeat(44)]) {
      expect(isValidCodeChallenge(value), value).toBe(false);
    }
  });

  it("accepts verifiers of 43 to 128 unreserved characters", () => {
    expect(isValidCodeVerifier("a".repeat(43))).toBe(true);
    expect(isValidCodeVerifier("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(true);
    expect(isValidCodeVerifier("A-Z_a.z~0" + "9".repeat(119))).toBe(true);
    expect(isValidCodeVerifier("a".repeat(42))).toBe(false);
    expect(isValidCodeVerifier("a".repeat(129))).toBe(false);
    expect(isValidCodeVerifier("a".repeat(42) + " ")).toBe(false);
    expect(isValidCodeVerifier("a".repeat(42) + "+")).toBe(false);
  });
});

describe("oauthBaseUrl", () => {
  const original = { ...process.env };
  afterEach(() => {
    for (const key of ["AUTH_URL", "NEXT_PUBLIC_APP_URL", "OAUTH_PUBLIC_URL"]) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  });

  it("is the oauth subdomain on the platzeo.de deployment", () => {
    delete process.env.OAUTH_PUBLIC_URL;
    process.env.AUTH_URL = "https://www.platzeo.de";
    expect(oauthBaseUrl()).toBe("https://oauth.platzeo.de");
    process.env.AUTH_URL = "https://platzeo.de/";
    expect(oauthBaseUrl()).toBe("https://oauth.platzeo.de");
  });

  it("is the app itself anywhere else", () => {
    delete process.env.OAUTH_PUBLIC_URL;
    process.env.AUTH_URL = "http://localhost:3200";
    expect(oauthBaseUrl()).toBe("http://localhost:3200");
    process.env.AUTH_URL = "https://staging.example.org";
    expect(oauthBaseUrl()).toBe("https://staging.example.org");
  });

  it("can be set explicitly", () => {
    process.env.AUTH_URL = "https://www.platzeo.de";
    process.env.OAUTH_PUBLIC_URL = "https://login.example.org/";
    expect(oauthBaseUrl()).toBe("https://login.example.org");
  });
});
