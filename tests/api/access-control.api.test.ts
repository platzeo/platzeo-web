import { beforeAll, describe, expect, it } from "vitest";
import { buildIsCurrent } from "../../scripts/test-server.mjs";
import { login } from "../helpers/auth";
import { resetDb } from "../helpers/db";
import { createOwnedRestaurant, createUser, type OwnedRestaurant, type TestUser } from "../helpers/fixtures";
import { request, type CookieJar, type TestResponse } from "../helpers/http";
import { apiRoutes, routeCalls } from "../helpers/routes";

// Every route file below app/api/admin and app/api/platform is found on disk,
// so a route added later is covered without touching this file.
const adminCalls = routeCalls(apiRoutes("app/api/admin"));
const platformCalls = routeCalls(apiRoutes("app/api/platform"));

/**
 * Routes that are deliberately reachable without a staff session, with the
 * answer they give to an empty request. Anything not listed must answer 401.
 */
const PUBLIC_BY_DESIGN: Record<string, number[]> = {
  // The staff app trades a one-time login token for a session here.
  "POST /api/admin/staff-app/exchange": [400],
};

// With --no-build the server may run a build that is older than the route
// files on disk. A route that is missing from such a build is skipped, not
// failed; with a current build a 404 here is a failure like any other.
const staleBuild = !buildIsCurrent();

function body(method: string) {
  return method === "GET" || method === "DELETE" ? {} : { json: {} };
}

function expectNoData(res: TestResponse, label: string) {
  // An error object at most; never a list or a record.
  if (res.body.trim().startsWith("[")) {
    throw new Error(`${label} answered ${res.status} with a list: ${res.body.slice(0, 200)}`);
  }
}

describe("without a session", () => {
  it("finds the admin and platform routes", () => {
    expect(adminCalls.length).toBeGreaterThan(80);
    expect(platformCalls.length).toBeGreaterThan(25);
  });

  it.for([...adminCalls, ...platformCalls])("$label answers 401", async ({ label, method, path }, ctx) => {
    const res = await request(path, { method, ...body(method) });
    if (staleBuild && res.status === 404) ctx.skip();
    expectNoData(res, label);
    expect(res.status).toBeOneOf(PUBLIC_BY_DESIGN[label] ?? [401]);
  });

  it.each([
    ["a made-up staff token", { bearer: "plz_staff_not-a-real-token" }],
    ["a made-up API key", { apiKey: "plz_live_not-a-real-key" }],
    ["a made-up session cookie", { headers: { cookie: "authjs.session-token=forged; __Secure-authjs.session-token=forged" } }],
  ])("%s does not get into the admin API", async (_name, credentials) => {
    for (const path of ["/api/admin/dashboard", "/api/admin/reservations", "/api/admin/guests", "/api/platform/restaurants"]) {
      const res = await request(path, credentials);
      expect(res.status, path).toBe(401);
    }
  });

  it("redirects the admin, platform and guest areas to their login pages", async () => {
    for (const path of ["/admin", "/admin/dashboard", "/platform"]) {
      const res = await request(path);
      expect(res.status, path).toBe(307);
      expect(res.location, path).toMatch(/\/login$/);
    }
    // Any other admin address is kept for after the login (N-01).
    for (const [path, kept] of [
      ["/admin/reservations", "%2Fadmin%2Freservations"],
      ["/admin/reservations?date=2026-10-13", "%2Fadmin%2Freservations%3Fdate%3D2026-10-13"],
      ["/admin/settings/tables", "%2Fadmin%2Fsettings%2Ftables"],
      // V2A-205: a link into the platform area is kept as well.
      ["/platform/restaurants", "%2Fplatform%2Frestaurants"],
      ["/platform/billing?org=abc", "%2Fplatform%2Fbilling%3Forg%3Dabc"],
    ]) {
      const res = await request(path);
      expect(res.status, path).toBe(307);
      expect(String(res.location).endsWith("/login?callbackUrl=" + kept), path + " -> " + res.location).toBe(true);
    }
    const my = await request("/my");
    expect(my.status).toBe(307);
    expect(my.location).toContain("/my/login?next=%2Fmy");
  });
});

describe("with a restaurant account", () => {
  let home: OwnedRestaurant;
  let ownerJar: CookieJar;
  let orphan: TestUser;
  let orphanJar: CookieJar;

  beforeAll(async () => {
    await resetDb();
    home = await createOwnedRestaurant();
    ownerJar = await login(home.owner.email, home.owner.password);
    orphan = await createUser({ role: "host" });
    orphanJar = await login(orphan.email, orphan.password);
  });

  it("the owner reaches the admin API of the own restaurant", async () => {
    const res = await request("/api/admin/restaurant", { jar: ownerJar });
    expect(res.status).toBe(200);
    expect(res.json<{ slug: string }>().slug).toBe(home.restaurant.slug);
  });

  // What every staff account may read below /api/platform: its own profile
  // and its own two-factor login.
  const OWN_ACCOUNT = "GET /api/platform/settings";
  const OWN_TWO_FACTOR = "GET /api/platform/settings/two-factor";

  it.for(platformCalls.filter((c) => c.method === "GET" && c.label !== OWN_ACCOUNT && c.label !== OWN_TWO_FACTOR))(
    "$label answers 403 to a restaurant owner",
    async ({ label, path }, ctx) => {
      const res = await request(path, { jar: ownerJar });
      if (staleBuild && res.status === 404) ctx.skip();
      expectNoData(res, label);
      expect(res.status).toBe(403);
    },
  );

  it(`${OWN_ACCOUNT} returns the caller's own account and nothing else`, async () => {
    const res = await request("/api/platform/settings", { jar: ownerJar });
    expect(res.status).toBe(200);
    const account = res.json<Record<string, unknown>>();
    expect(account.id).toBe(home.owner.user.id);
    expect(account.email).toBe(home.owner.email);
    expect(account).not.toHaveProperty("passwordHash");
  });

  // The proxy no longer decides this by the role in the session token, which
  // is up to five minutes old (ORG-016); the layout asks the database.
  it("the platform area sends a restaurant owner back to the admin", async () => {
    const res = await request("/platform/restaurants", { jar: ownerJar });
    expect(res.status).toBe(307);
    expect(res.location).toMatch(/\/admin\/dashboard$/);
  });

  // V2A-205: a login link with a target, opened while signed in.
  it("a login link opened while signed in leads to its target, if that is the admin or the platform area", async () => {
    for (const [target, location] of [
      ["/admin/reservations?date=2031-05-06", /\/admin\/reservations\?date=2031-05-06$/],
      ["/platform/restaurants", /\/platform\/restaurants$/],
    ] as const) {
      const res = await request(`/login?callbackUrl=${encodeURIComponent(target)}`, { jar: ownerJar });
      expect(res.status, target).toBe(307);
      expect(res.location, target).toMatch(location);
    }
    // Anything else gets the start page, as before.
    for (const target of ["https://evil.example/admin", "//evil.example/admin", "/\tevil.example", "/login", "/my", ""]) {
      const res = await request(`/login?callbackUrl=${encodeURIComponent(target)}`, { jar: ownerJar });
      expect(res.status, target).toBe(307);
      expect(res.location, target).toMatch(/\/admin\/dashboard$/);
    }
  });

  it("an account without a restaurant gets 403 from the admin API", async () => {
    for (const path of ["/api/admin/dashboard", "/api/admin/reservations", "/api/admin/tables", "/api/admin/restaurant"]) {
      const res = await request(path, { jar: orphanJar });
      expectNoData(res, path);
      expect(res.status, path).toBe(403);
    }
  });
});
