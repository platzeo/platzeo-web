/**
 * The guest account API takes changes from its own pages only (V2G-306),
 * and the account pages live on the root host only.
 */
import { createHash, randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, resetDb, schema } from "../helpers/db";
import { TEST_HOST, TEST_ORIGIN, tenantHost, tenantOrigin, uniqueEmail } from "../helpers/env";
import { CookieJar, request } from "../helpers/http";
import { createBookableRestaurant } from "../helpers/fixtures";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

let slug: string;
let jar: CookieJar;
let accountId: string;

const patch = (headers: Record<string, string>, host?: string) =>
  request("/api/my/account", {
    method: "PATCH",
    jar,
    host,
    headers,
    json: { firstName: "Olga", lastName: "Origin" },
  });

const firstName = async () =>
  (await db.select().from(schema.guestAccounts).where(eq(schema.guestAccounts.id, accountId)))[0].firstName;

beforeAll(async () => {
  await resetDb();
  ({ slug } = (await createBookableRestaurant({ name: "Herkunft" })).restaurant);
  const [account] = await db
    .insert(schema.guestAccounts)
    .values({ email: uniqueEmail("origin"), firstName: "Gast", lastName: "Origin", emailVerifiedAt: new Date() })
    .returning();
  accountId = account.id;
  const value = randomBytes(48).toString("base64url");
  await db.insert(schema.guestSessions).values({
    accountId,
    token: sha256(value),
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  jar = new CookieJar();
  jar.set("platzeo_guest_session", value);
}, 120_000);

describe("changes to a guest account from another origin", () => {
  it.each<[string, Record<string, string>]>([
    ["another site", { origin: "http://evil.example" }],
    ["a restaurant's host", { origin: "http://hafenkueche.localhost:3200" }],
    ["Origin: null", { origin: "null" }],
    ["a cross-site request that names our origin", { origin: TEST_ORIGIN, "sec-fetch-site": "cross-site" }],
    ["a same-site request from a restaurant's host", { origin: TEST_ORIGIN, "sec-fetch-site": "same-site" }],
  ])("are refused: %s", async (_name, headers) => {
    const res = await patch(headers);
    expect(res.status).toBe(403);
    expect(res.json()).toEqual({ error: "forbidden_origin" });
    expect(await firstName()).toBe("Gast");
  });

  it("are refused on a restaurant's host, whatever the origin says", async () => {
    const origin = tenantOrigin(slug);
    const cases: Record<string, string>[] = [{}, { origin }, { origin, "sec-fetch-site": "same-origin" }];
    for (const headers of cases) {
      expect((await patch(headers, tenantHost(slug))).status).toBe(403);
    }
    expect(await firstName()).toBe("Gast");
  });

  it("every route that changes something refuses, before it reads the body or counts", async () => {
    const routes: [string, string][] = [
      ["PATCH", "/api/my/account"],
      ["POST", "/api/my/account/password"],
      ["POST", "/api/my/account/delete"],
      ["POST", "/api/my/auth/login"],
      ["POST", "/api/my/auth/logout"],
      ["POST", "/api/my/auth/signup"],
      ["POST", "/api/my/auth/magic-link"],
      ["POST", "/api/my/auth/magic-consume"],
      ["POST", "/api/my/auth/forgot-password"],
      ["POST", "/api/my/auth/reset-password"],
    ];
    for (const [method, path] of routes) {
      const res = await request(path, { method, jar, headers: { origin: "http://evil.example" }, body: "{" });
      expect(res.status, path).toBe(403);
    }
    // The session survived the foreign logout.
    expect((await request("/api/my/account/export", { jar })).status).toBe(200);
  });

  it("pass from the account's own pages and from a client that is no browser", async () => {
    expect((await patch({})).status).toBe(200);
    expect(await firstName()).toBe("Olga");
    expect((await patch({ origin: TEST_ORIGIN })).status).toBe(200);
    expect((await patch({ origin: TEST_ORIGIN, "sec-fetch-site": "same-origin" })).status).toBe(200);
    // A page that asks for no referrer: the browser sends Origin: null.
    expect((await patch({ origin: "null", "sec-fetch-site": "same-origin" })).status).toBe(200);
  });
});

describe("/my on a restaurant's host", () => {
  it.each(["/my", "/my/login", "/my/settings", "/my/reset-password?token=abcdefghijklmnopqrstuvwxyz"])(
    "%s goes to the root host",
    async (path) => {
      // A local server cannot redirect to its own root host with a Location
      // header (see leaveForRootHost in proxy.ts): the answer is a page that
      // forwards, and it must not be the account page itself.
      const res = await request(path, { host: tenantHost(slug) });
      expect(res.status).toBe(200);
      expect(res.location).toBeNull();
      const target = `http://${TEST_HOST}${path}`.replace(/&/g, "&#38;");
      expect(res.body).toContain(`<meta http-equiv="refresh" content="0;url=${target}">`);
      expect(res.body).toContain(`<a href="${target}">`);
      expect(res.body).not.toContain("<form");
      expect(res.body.length).toBeLessThan(600);
    },
  );

  it("an address with characters that mean something in HTML is written out safely", async () => {
    const res = await request('/my/login?next=%22%3E%3Cscript%3E&x=\'1\'', { host: tenantHost(slug) });
    expect(res.status).toBe(200);
    expect(res.body).not.toContain("<script");
    expect(res.body).not.toMatch(/url=[^"]*'/);
  });

  it("production names go to www", async () => {
    const res = await request("/my/login?next=%2Fmy", { host: "alte-muehle.platzeo.de" });
    expect(res.status).toBe(307);
    expect(res.location).toBe("https://www.platzeo.de/my/login?next=%2Fmy");
  });

  it("a host below nothing of ours has no /my", async () => {
    expect((await request("/my/login", { host: "alte-muehle.example.com" })).status).toBe(404);
  });

  it("paths that only start like /my are not taken along", async () => {
    expect((await request("/myself", { host: tenantHost(slug) })).status).toBe(404);
  });

  it("the root host still serves it", async () => {
    expect((await request("/my/login")).status).toBe(200);
  });
});
