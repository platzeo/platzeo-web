/**
 * MX-07: proxy.ts answers a method a route does not have with a 405 that
 * names the methods it has. The list (lib/route-methods.ts) is generated
 * from the route files; this test reads the files on its own and fails when
 * a route or a method is missing from the list, or listed without a file.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ROUTE_METHODS, ROUTE_REFUSED } from "@/lib/route-methods";
import { allowedMethods, answeredByRoute, routeFor } from "@/lib/route-allow";

const APP_DIR = join(__dirname, "..", "..", "app");
const HTTP = ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"];

/** Methods a route file exports only to refuse them ("// route-methods: refuses GET, DELETE"). */
function refusedMethods(source: string): Set<string> {
  const line = source.match(/\/\/\s*route-methods:\s*refuses\s+([A-Z, ]+)/);
  return new Set(line ? line[1].split(/[\s,]+/).filter(Boolean) : []);
}

/** Route files and their exported methods, found without the generator. */
function routesOnDisk(refusedOut = new Map<string, string[]>()): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const walk = (dir: string, url: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.startsWith("_")) continue;
        walk(full, /^\(.*\)$/.test(entry.name) ? url : `${url}/${entry.name}`);
        continue;
      }
      if (!/^route\.[jt]sx?$|^route\.mjs$/.test(entry.name)) continue;
      const source = readFileSync(full, "utf8");
      const refused = refusedMethods(source);
      if (refused.size > 0) refusedOut.set(url, HTTP.filter((m) => refused.has(m)));
      const methods = HTTP.filter((m) =>
        new RegExp(
          `export\\s+(?:async\\s+)?function\\s+${m}\\b|export\\s+(?:const|let|var)\\s+${m}\\b|export\\s+(?:const|let|var)\\s*\\{[^}]*\\b${m}\\b[^}]*\\}|export\\s*\\{[^}]*\\b${m}\\b[^}]*\\}`,
        ).test(source),
      );
      out.set(url, methods);
    }
  };
  walk(APP_DIR, "");
  return out;
}

describe("the method list of the routes", () => {
  it("has every route file with exactly the methods it exports", () => {
    const disk = routesOnDisk();
    const wrong: string[] = [];
    for (const [path, methods] of disk) {
      const listed = ROUTE_METHODS[path];
      if (!listed) wrong.push(`${path}: missing (run node scripts/route-methods.mjs)`);
      else if ([...listed].sort().join() !== [...methods].sort().join()) {
        wrong.push(`${path}: listed ${listed.join(",")} but the file exports ${methods.join(",")}`);
      }
    }
    for (const path of Object.keys(ROUTE_METHODS)) {
      if (!disk.has(path)) wrong.push(`${path}: listed, but there is no route file`);
    }
    expect(wrong).toEqual([]);
    expect(disk.size).toBeGreaterThan(100);
  });

  it("knows a few routes the way they are", () => {
    expect(ROUTE_METHODS["/api/admin/tables"]).toEqual(["GET", "POST"]);
    expect(ROUTE_METHODS["/api/billing/status"]).toEqual(["GET"]);
    expect(ROUTE_METHODS["/api/auth/[...nextauth]"]).toEqual(["GET", "POST"]);
    expect(ROUTE_METHODS["/api/mcp"]).toEqual(["GET", "OPTIONS", "POST", "DELETE"]);
  });

  it("lists the methods a route only refuses, as the route files mark them", () => {
    const refused = new Map<string, string[]>();
    routesOnDisk(refused);
    expect(Object.fromEntries(refused)).toEqual(ROUTE_REFUSED);
    // GET and DELETE on /api/mcp answer 405 in the route itself, with CORS
    // headers: the proxy lets them through and leaves them out of Allow
    // for other methods (S3CB-1, S3CE-01).
    expect(allowedMethods("/api/mcp")).toEqual(["OPTIONS", "POST"]);
    expect(answeredByRoute("/api/mcp", "GET")).toBe(true);
    expect(answeredByRoute("/api/mcp", "DELETE")).toBe(true);
    expect(answeredByRoute("/api/mcp", "PUT")).toBe(false);
    expect(answeredByRoute("/api/admin/tables", "HEAD")).toBe(true);
  });
});

describe("finding the route of an address", () => {
  it("prefers a folder name over a parameter, and a parameter over a catch-all", () => {
    expect(routeFor("/api/admin/tables/availability")).toBe("/api/admin/tables/availability");
    expect(routeFor("/api/admin/tables/1234")).toBe("/api/admin/tables/[id]");
    expect(routeFor("/api/admin/loyalty/program")).toBe("/api/admin/loyalty/program");
    expect(routeFor("/api/alte-muehle/loyalty/program")).toBe("/api/[slug]/loyalty/program");
    expect(routeFor("/api/auth/accept-invite")).toBe("/api/auth/accept-invite");
    expect(routeFor("/api/auth/session")).toBe("/api/auth/[...nextauth]");
    expect(routeFor("/api/auth/callback/credentials")).toBe("/api/auth/[...nextauth]");
    expect(routeFor("/api/booking/alte-muehle/")).toBe("/api/booking/[slug]");
  });

  it("finds nothing for an address no route answers", () => {
    expect(routeFor("/api/gibt-es-nicht")).toBeNull();
    expect(routeFor("/api/admin/tables/1/2/3")).toBeNull();
    expect(routeFor("/api/auth")).toBeNull();
    // The old Apple Wallet addresses are rewritten after the proxy.
    expect(routeFor("/api/loyalty/apple-webservice/v1/v1/log")).toBeNull();
    expect(routeFor("/preise")).toBeNull();
  });

  it("allows HEAD with GET and OPTIONS everywhere, sorted as Next sorts them", () => {
    expect(allowedMethods("/api/admin/tables")).toEqual(["GET", "HEAD", "OPTIONS", "POST"]);
    expect(allowedMethods("/api/billing/status")).toEqual(["GET", "HEAD", "OPTIONS"]);
    expect(allowedMethods("/api/booking/x/reserve")).toEqual(["OPTIONS", "POST"]);
    expect(allowedMethods("/nirgends")).toBeNull();
  });
});
