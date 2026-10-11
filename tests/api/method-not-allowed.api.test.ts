/**
 * MX-07: a method a route does not have was an empty 405 without Allow
 * everywhere outside /api/v1. Now it is the JSON answer of /api/v1 with an
 * Allow header that names the methods of the route, taken from the route
 * files (lib/route-methods.ts).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { ROUTE_METHODS } from "@/lib/route-methods";
import { allowedMethods } from "@/lib/route-allow";
import { resetDb } from "../helpers/db";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, tenantRequest } from "../helpers/http";

let home: OwnedRestaurant;

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant();
});

/** An address for a route pattern: `[slug]` is the restaurant, other parameters an id nobody has. */
function addressOf(pattern: string, slug: string): string {
  return pattern
    .split("/")
    .map((part) =>
      part === "[slug]" ? slug : part.startsWith("[...") ? "x" : part.startsWith("[") ? "00000000-0000-4000-8000-000000000000" : part,
    )
    .join("/");
}

describe("a method the route does not have", () => {
  it("is a 405 with Allow and the JSON of /api/v1 on the routes of the finding", async () => {
    const cases: [string, string, string][] = [
      ["PUT", "/api/admin/tables", "GET, HEAD, OPTIONS, POST"],
      ["PUT", `/api/booking/${home.restaurant.slug}`, "GET, HEAD, OPTIONS"],
      ["PUT", "/api/billing/status", "GET, HEAD, OPTIONS"],
      ["PUT", "/api/auth/session", "GET, HEAD, OPTIONS, POST"],
      ["DELETE", "/api/booking/x/reserve", "OPTIONS, POST"],
      ["POST", "/admin/open", "GET, HEAD, OPTIONS"],
    ];
    for (const [method, path, allow] of cases) {
      const res = await request(path, { method, body: "{}", headers: { "content-type": "application/json" } });
      expect([res.status, res.headers.allow], `${method} ${path}`).toEqual([405, allow]);
      expect(res.json(), `${method} ${path}`).toEqual({ error: "Diese Methode wird hier nicht unterstützt.", code: "METHOD_NOT_ALLOWED" });
    }
    // The same on a restaurant's own host for the API.
    const tenant = await tenantRequest(home.restaurant.slug, "/api/billing/status", { method: "DELETE" });
    expect([tenant.status, tenant.headers.allow]).toEqual([405, "GET, HEAD, OPTIONS"]);
    // /api/v1 keeps its own answer.
    const v1 = await request("/api/v1/restaurants", { method: "DELETE" });
    expect([v1.status, v1.headers.allow]).toEqual([405, "GET, HEAD"]);
  });

  it("names on every route what Next itself answers to OPTIONS, and never refuses a method the route has", async () => {
    const wrong: string[] = [];
    for (const [pattern, methods] of Object.entries(ROUTE_METHODS)) {
      if (pattern.startsWith("/api/v1/")) continue;
      const path = addressOf(pattern, home.restaurant.slug);
      const allow = allowedMethods(path)!.join(", ");
      const missing = ["PUT", "PATCH", "DELETE", "POST"].find((m) => !methods.includes(m));
      if (missing) {
        const res = await request(path, { method: missing, body: "{}", headers: { "content-type": "application/json" } });
        if (res.status !== 405 || res.headers.allow !== allow) {
          wrong.push(`${missing} ${path}: ${res.status} Allow ${res.headers.allow ?? "-"} (expected ${allow})`);
        }
      }
      // A route without its own OPTIONS gets Next's, built from the file
      // (outside /api the sign-in of the admin answers first).
      if (!methods.includes("OPTIONS") && path.startsWith("/api/")) {
        const options = await request(path, { method: "OPTIONS" });
        if (options.headers.allow !== allow) wrong.push(`OPTIONS ${path}: Next says ${options.headers.allow}, the list ${allow}`);
      }
      for (const method of methods.filter((m) => m !== "GET" && m !== "OPTIONS")) {
        const res = await request(path, { method, body: "{}", headers: { "content-type": "application/json" } });
        if (res.status === 405 && res.body.includes("METHOD_NOT_ALLOWED")) wrong.push(`${method} ${path}: refused by the proxy`);
      }
    }
    expect(wrong).toEqual([]);
  });
});
