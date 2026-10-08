import { describe, expect, it } from "vitest";
import { safeRedirectTarget } from "@/lib/safe-redirect";

const ORIGIN = "https://www.platzeo.de";

describe("safeRedirectTarget", () => {
  it("keeps a plain path with query and hash", () => {
    expect(safeRedirectTarget("/admin/reservations?date=2026-10-08#top", ORIGIN)).toBe(
      "/admin/reservations?date=2026-10-08#top",
    );
  });

  it("turns a same-origin absolute URL into a path", () => {
    expect(safeRedirectTarget("https://www.platzeo.de/admin/dashboard", ORIGIN)).toBe("/admin/dashboard");
  });

  it.each([
    ["protocol-relative", "//evil.example/x"],
    ["a tab between the slashes", "/\t/evil.example/x"],
    ["a line feed between the slashes", "/\n/evil.example/x"],
    ["a carriage return between the slashes", "/\r/evil.example/x"],
    ["a backslash", "/\\evil.example/x"],
    ["backslashes as scheme separators", "https:\\\\evil.example/x"],
    ["another host", "https://evil.example/login"],
    ["a look-alike suffix", "https://platzeo.de.evil.example/"],
    ["a look-alike prefix", "https://evilplatzeo.de/"],
    ["credentials in the URL", "https://www.platzeo.de@evil.example/"],
    ["a javascript: URL", "javascript:alert(1)"],
    ["a data: URL", "data:text/html,<script>alert(1)</script>"],
    ["a NUL byte", "/admin\u0000//evil.example"],
    ["an empty value", "   "],
  ])("rejects %s", (_name, value) => {
    expect(safeRedirectTarget(value, ORIGIN)).toBeNull();
    expect(safeRedirectTarget(value, ORIGIN, { allowSiblingHosts: true })).toBeNull();
  });

  it("rejects null and undefined", () => {
    expect(safeRedirectTarget(null, ORIGIN)).toBeNull();
    expect(safeRedirectTarget(undefined, ORIGIN)).toBeNull();
  });

  it("rejects sibling hosts unless asked", () => {
    expect(safeRedirectTarget("https://oauth.platzeo.de/api/oauth/authorize?x=1", ORIGIN)).toBeNull();
  });

  it("accepts the oauth and www hosts when asked", () => {
    const opts = { allowSiblingHosts: true };
    expect(safeRedirectTarget("https://oauth.platzeo.de/api/oauth/authorize?x=1", ORIGIN, opts)).toBe(
      "https://oauth.platzeo.de/api/oauth/authorize?x=1",
    );
    expect(safeRedirectTarget("https://platzeo.de/login", ORIGIN, opts)).toBe("https://platzeo.de/login");
  });

  it("does not accept a restaurant's subdomain as a sibling host", () => {
    expect(
      safeRedirectTarget("https://some-restaurant.platzeo.de/", ORIGIN, { allowSiblingHosts: true }),
    ).toBeNull();
  });

  it("does not downgrade to http or change the port for a sibling host", () => {
    const opts = { allowSiblingHosts: true };
    expect(safeRedirectTarget("http://oauth.platzeo.de/x", ORIGIN, opts)).toBeNull();
    expect(safeRedirectTarget("https://oauth.platzeo.de:8443/x", ORIGIN, opts)).toBeNull();
  });

  it("works for a local origin with a port", () => {
    expect(safeRedirectTarget("/admin/dashboard", "http://localhost:3000")).toBe("/admin/dashboard");
    expect(safeRedirectTarget("http://localhost:3000/platform", "http://localhost:3000")).toBe("/platform");
    expect(safeRedirectTarget("http://localhost:4000/platform", "http://localhost:3000")).toBeNull();
  });

  describe("with a path prefix", () => {
    const opts = { pathPrefix: "/my" };
    it("accepts the prefix and paths below it", () => {
      expect(safeRedirectTarget("/my", ORIGIN, opts)).toBe("/my");
      expect(safeRedirectTarget("/my/cards/abc?x=1", ORIGIN, opts)).toBe("/my/cards/abc?x=1");
    });
    it("rejects other paths, look-alikes and traversal out of the prefix", () => {
      expect(safeRedirectTarget("/admin", ORIGIN, opts)).toBeNull();
      expect(safeRedirectTarget("/mystery", ORIGIN, opts)).toBeNull();
      expect(safeRedirectTarget("/my/../admin", ORIGIN, opts)).toBeNull();
      expect(safeRedirectTarget("https://evil.example/my", ORIGIN, opts)).toBeNull();
    });
    it("never accepts another host, even a sibling", () => {
      expect(
        safeRedirectTarget("https://oauth.platzeo.de/my", ORIGIN, { pathPrefix: "/my", allowSiblingHosts: true }),
      ).toBeNull();
    });
  });
});
