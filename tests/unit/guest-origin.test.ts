import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isSameOriginRequest, refuseForeignOrigin } from "@/lib/guest-origin";

const check = (headers: Record<string, string>) => isSameOriginRequest(new Headers(headers));

describe("same-origin check of the guest account API (V2G-306)", () => {
  it("passes a request without browser headers on a root host", () => {
    expect(check({ host: "www.platzeo.de" })).toBe(true);
    expect(check({ host: "localhost:3200" })).toBe(true);
  });

  it("passes the account's own pages", () => {
    expect(check({ host: "www.platzeo.de", origin: "https://www.platzeo.de", "sec-fetch-site": "same-origin" })).toBe(true);
    expect(check({ host: "www.platzeo.de", origin: "https://www.platzeo.de" })).toBe(true);
    expect(check({ host: "localhost:3200", origin: "http://localhost:3200" })).toBe(true);
  });

  it("decides by Sec-Fetch-Site when the browser sends it, also for Origin: null", () => {
    expect(check({ host: "www.platzeo.de", origin: "null", "sec-fetch-site": "same-origin" })).toBe(true);
    expect(check({ host: "www.platzeo.de", origin: "null", "sec-fetch-site": "cross-site" })).toBe(false);
    // A restaurant's host is the same site, and still another origin.
    expect(check({ host: "www.platzeo.de", origin: "https://www.platzeo.de", "sec-fetch-site": "same-site" })).toBe(false);
  });

  it.each([
    ["another site", "http://evil.example"],
    ["a restaurant's host", "https://alte-muehle.platzeo.de"],
    ["the apex next to www", "https://platzeo.de"],
    ["a look-alike", "https://www.platzeo.de.evil.example"],
    ["another port", "http://localhost:3000"],
    ["null", "null"],
    ["no origin at all", "nonsense"],
  ])("refuses Origin of %s", (_name, origin) => {
    expect(check({ host: origin.includes("localhost") ? "localhost:3200" : "www.platzeo.de", origin })).toBe(false);
  });

  it("refuses every request that arrives on a restaurant's host", () => {
    expect(check({ host: "alte-muehle.platzeo.de" })).toBe(false);
    expect(check({ host: "alte-muehle.localhost:3200", origin: "http://alte-muehle.localhost:3200" })).toBe(false);
    expect(
      check({ host: "alte-muehle.platzeo.de", origin: "https://alte-muehle.platzeo.de", "sec-fetch-site": "same-origin" }),
    ).toBe(false);
    expect(check({})).toBe(false);
  });

  it("answers 403 with a code", async () => {
    const res = refuseForeignOrigin(
      new Request("http://localhost:3200/api/my/account", {
        method: "PATCH",
        headers: { host: "localhost:3200", origin: "http://evil.example" },
      }),
    );
    expect(res?.status).toBe(403);
    expect(await res?.json()).toEqual({ error: "forbidden_origin" });
  });

  // A new route under app/api/my that changes something must ask as well.
  it("is the first thing every state-changing handler under app/api/my does", () => {
    const root = join(process.cwd(), "app", "api", "my");
    const routes: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.name === "route.ts") routes.push(path);
      }
    };
    walk(root);
    expect(routes.length).toBeGreaterThanOrEqual(11);

    let handlers = 0;
    for (const file of routes) {
      const source = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
      const pattern = /export async function (POST|PUT|PATCH|DELETE)\(([^)]*)\) \{\n([^\n]*)\n([^\n]*)\n/g;
      for (const match of source.matchAll(pattern)) {
        handlers += 1;
        const param = match[2].split(":")[0].trim();
        expect(match[3].trim(), file).toBe(`const foreign = refuseForeignOrigin(${param});`);
        expect(match[4].trim(), file).toBe("if (foreign) return foreign;");
      }
      // No handler in another notation slips past the pattern above.
      const declared = source.match(/export (?:async )?(?:function|const) (POST|PUT|PATCH|DELETE)\b/g) ?? [];
      const matched = source.match(pattern) ?? [];
      expect(declared.length, file).toBe(matched.length);
    }
    expect(handlers).toBeGreaterThanOrEqual(10);
  });
});
