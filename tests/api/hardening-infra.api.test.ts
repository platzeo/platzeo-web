/**
 * Infrastructure items of the hardening pass, through the test server:
 * the cron secret (api-auth 48), the nightly prune of rate limits and
 * idempotency keys, the routes that moved to the durable limiter, the audit
 * entry of an OAuth revoke, SVG files and caching of uploads (api-auth 31,
 * 52), the sitemap (TT-027).
 */
import { mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { and, eq, like } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WEB_DIR } from "../../scripts/test-env.mjs";
import { db, resetDb, schema } from "../helpers/db";
import { TEST_ORIGIN, uniqueEmail, uniqueId } from "../helpers/env";
import { auditMark, auditSince, CRON_SECRET, secretsIn } from "../helpers/events";
import { request, tenantRequest, type CookieJar } from "../helpers/http";
import { buildRolesWorld, createOAuthToken, pairDevice, sessionOf, type RolesWorld } from "../helpers/roles";

let world: RolesWorld;
let ownerJar: CookieJar;

const UPLOADS = join(WEB_DIR, "public", "uploads");
const madeDirs: string[] = [];
/** A folder under public/uploads that only this run uses. */
function uploadsDir(name = `test-${uniqueId()}`): { dir: string; url: string } {
  const dir = join(UPLOADS, name);
  mkdirSync(dir, { recursive: true });
  madeDirs.push(dir);
  return { dir, url: `/uploads/${name}` };
}

beforeAll(async () => {
  await resetDb();
  world = await buildRolesWorld();
  ownerJar = await sessionOf(world.members.restaurant_owner);
}, 120_000);

afterAll(() => {
  for (const dir of madeDirs) rmSync(dir, { recursive: true, force: true });
});

const cronAuth = { Authorization: `Bearer ${CRON_SECRET}` };
const limitRow = async (key: string) => (await db.select().from(schema.rateLimits).where(eq(schema.rateLimits.key, key)))[0];

describe("cron secret", () => {
  it("is accepted in the Authorization header only", async () => {
    for (const path of ["/api/cron/reminders", "/api/cron/events", "/api/cron/billing"]) {
      expect((await request(path)).status, path).toBe(401);
      expect((await request(`${path}?token=${CRON_SECRET}`)).status, `${path}?token=`).toBe(401);
      expect((await request(path, { headers: { Authorization: "Bearer falsch" } })).status, path).toBe(401);
      expect((await request(path, { headers: { Authorization: `Bearer ${CRON_SECRET}`, "X-Cron-Token": CRON_SECRET } })).status, path).toBe(200);
    }
    // A wrong header is not rescued by a right query parameter.
    expect((await request(`/api/cron/reminders?token=${CRON_SECRET}`, { headers: { Authorization: "Bearer falsch" } })).status).toBe(401);
  });
});

describe("nightly prune", () => {
  it("deletes rate-limit windows that ended and idempotency keys older than a day", async () => {
    const hour = 3_600_000;
    await db.insert(schema.rateLimits).values([
      { key: "prune-test:old", count: 3, resetAt: new Date(Date.now() - 2 * hour) },
      // Ended, but less than an hour ago: kept.
      { key: "prune-test:recent", count: 3, resetAt: new Date(Date.now() - 10 * 60_000) },
      { key: "prune-test:running", count: 3, resetAt: new Date(Date.now() + hour) },
    ]);
    const cardId = world.a1.card.id;
    await db.insert(schema.loyaltyIdempotencyKeys).values([
      { cardId, key: "prune-test-old", createdAt: new Date(Date.now() - 25 * hour) },
      { cardId, key: "prune-test-new", createdAt: new Date(Date.now() - hour) },
    ]);

    const res = await request("/api/cron/events?job=prune", { headers: cronAuth });
    expect(res.status, res.body).toBe(200);
    const report = res.json<Record<string, number>>();
    expect(report).toMatchObject({ job: "prune", rateLimits: 1, idempotencyKeys: 1 });
    // The event pipeline's own counts are still in the answer.
    expect(report).toHaveProperty("auditGuest");
    expect(report).toHaveProperty("push");

    const left = await db.select({ key: schema.rateLimits.key }).from(schema.rateLimits).where(like(schema.rateLimits.key, "prune-test:%"));
    expect(left.map((r) => r.key).sort()).toEqual(["prune-test:recent", "prune-test:running"]);
    const keys = await db.select({ key: schema.loyaltyIdempotencyKeys.key }).from(schema.loyaltyIdempotencyKeys).where(eq(schema.loyaltyIdempotencyKeys.cardId, cardId));
    expect(keys.map((k) => k.key)).toEqual(["prune-test-new"]);

    // Nothing left to do the second time.
    expect((await request("/api/cron/events?job=prune", { headers: cronAuth })).json()).toMatchObject({ rateLimits: 0, idempotencyKeys: 0 });
  });

  it("the minute job reports both outboxes", async () => {
    const res = await request("/api/cron/events", { headers: cronAuth });
    expect(res.status, res.body).toBe(200);
    expect(res.json()).toMatchObject({ job: "push", rows: 0, webhooks: { rows: 0, delivered: 0, retried: 0, failed: 0, cancelled: 0 } });
  });
});

describe("limits that are counted in the database", () => {
  it("signup: per address, five an hour, with a row in rate_limits", async () => {
    const ip = "198.51.100.23";
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await request("/api/signup", { json: {}, ip })).status);
    expect(statuses).toEqual([400, 400, 400, 400, 400, 429]);
    expect(await limitRow(`signup:ip:${ip}`)).toMatchObject({ count: 6 });
    // Another address is not affected.
    expect((await request("/api/signup", { json: {}, ip: "198.51.100.24" })).status).toBe(400);
  });

  it("team invitations and re-sent invitations", async () => {
    const owner = world.members.restaurant_owner.user;
    const email = uniqueEmail("invited");
    const invited = await request("/api/admin/team", {
      jar: ownerJar,
      json: { firstName: "Ina", lastName: "Eingeladen", email, role: "host" },
    });
    expect(invited.status, invited.body).toBeLessThan(300);
    expect(await limitRow(`team-invite:${owner.id}`)).toMatchObject({ count: 1 });

    // An invitation, not an account: sending it again is counted per invitation.
    const invitationId = invited.json<{ invitationId: string }>().invitationId;
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      statuses.push(
        (await request(`/api/admin/team/invitations/${invitationId}/resend`, { method: "POST", jar: ownerJar })).status,
      );
    }
    expect(statuses).toEqual([200, 200, 200, 429]);
    expect(await limitRow(`team-reinvite:${invitationId}`)).toMatchObject({ count: 4 });
  });

  it("changing the own password and the own login address", async () => {
    const user = world.members.manager;
    const jar = await sessionOf(user);
    const wrong = await request("/api/platform/settings/password", {
      jar,
      json: { currentPassword: "nicht-das-passwort", newPassword: "Ein-neues-Passwort-2026", confirmPassword: "Ein-neues-Passwort-2026" },
    });
    expect(wrong.status, wrong.body).toBe(400);
    expect(await limitRow(`account-password:${user.user.id}`)).toMatchObject({ count: 1 });

    const noPassword = await request("/api/platform/settings", { method: "PUT", jar, json: { email: uniqueEmail("neu") } });
    expect(noPassword.status, noPassword.body).toBe(400);
    expect(await limitRow(`account-email:${user.user.id}`)).toMatchObject({ count: 1 });
  });
});

describe("OAuth revoke", () => {
  it("writes one audit entry for the grant, without the token, and none for a repeat or an unknown token", async () => {
    const person = world.members.restaurant_owner.user;
    const restaurantId = world.a1.restaurant.id;
    const token = await createOAuthToken(person.id, restaurantId, "reservations:read");
    // A second grant of the same person and client: it must survive.
    await createOAuthToken(person.id, restaurantId, "reservations:read");
    const mark = await auditMark();

    expect((await request("/api/oauth/revoke", { method: "POST", bearer: token })).status).toBe(200);
    const entries = (await auditSince(mark)).filter((e) => e.action === "oauth.revoked");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      restaurantId,
      organisationId: world.orgA.id,
      area: "integrations",
      actorKind: "system",
      actorName: "System",
      actorUserId: null,
      entityType: "oauth_client",
      entityId: "test-client",
      entityLabel: "Test Client",
      summary: "Anwendung hat ihre Verbindung selbst getrennt: Test Client",
    });
    expect(entries[0].meta).toEqual({ grantedBy: `${person.firstName} ${person.lastName}`.trim() });
    expect(secretsIn(entries, [token])).toEqual([]);

    // Again, as a form field: still 200, nothing new. The other grant lives.
    expect((await request("/api/oauth/revoke", { form: { token } })).status).toBe(200);
    expect((await request("/api/oauth/revoke", { method: "POST", bearer: "plz_at_gibt-es-nicht" })).status).toBe(200);
    expect((await auditSince(mark)).filter((e) => e.action === "oauth.revoked")).toHaveLength(1);
    const grants = await db
      .select({ accessToken: schema.oauthTokens.accessToken, revokedAt: schema.oauthTokens.revokedAt })
      .from(schema.oauthTokens)
      .where(and(eq(schema.oauthTokens.userId, person.id), eq(schema.oauthTokens.clientId, "test-client")));
    expect(grants).toHaveLength(2);
    expect(grants.filter((g) => g.revokedAt === null)).toHaveLength(1);

    // The owner finds it in the restaurant's log.
    const log = await request("/api/admin/audit?area=integrations", { jar: ownerJar });
    expect(log.status).toBe(200);
    expect(log.body).toContain("Anwendung hat ihre Verbindung selbst getrennt: Test Client");
  });

  it("a staff-app session that ends here is not an application grant: no entry", async () => {
    const device = await pairDevice(world.members.host.user.id, world.a1.restaurant.id);
    const mark = await auditMark();
    expect((await request("/api/oauth/revoke", { method: "POST", bearer: device.token })).status).toBe(200);
    expect((await auditSince(mark)).filter((e) => e.action === "oauth.revoked")).toEqual([]);
    const [session] = await db.select({ revokedAt: schema.oauthTokens.revokedAt }).from(schema.oauthTokens).where(eq(schema.oauthTokens.deviceId, device.deviceId));
    expect(session.revokedAt).not.toBeNull();
  });
});

describe("uploads", () => {
  const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>document.title="ran"</script><circle r="5"/></svg>`;
  const SVG_POLICY = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
  const picture = (color: string) => sharp({ create: { width: 12, height: 12, channels: 3, background: color } });

  it("an old SVG file is a download that can run nothing, on every host", async () => {
    const { dir, url } = uploadsDir();
    writeFileSync(join(dir, "logo.svg"), SVG);

    const responses = [
      await request(`${url}/logo.svg`),
      await tenantRequest(world.a1.restaurant.slug, `${url}/logo.svg`),
    ];
    for (const res of responses) {
      expect(res.status).toBe(200);
      expect(res.body).toBe(SVG);
      expect(res.headers["content-type"]).toBe("image/svg+xml");
      expect(res.headers["content-disposition"]).toBe("attachment");
      // One policy, not the site's general one next to it.
      expect(res.headers["content-security-policy"]).toBe(SVG_POLICY);
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
    }

    // The rule is on the path, so it also covers what Next serves from
    // public/ without the route (files that were there when it started).
    const missing = await request(`${url}/gibt-es-nicht.svg`);
    expect(missing.status).toBe(404);
    expect(missing.headers["content-security-policy"]).toBe(SVG_POLICY);
    expect(missing.headers["content-disposition"]).toBe("attachment");
    const upper = await request(`${url}/gibt-es-nicht.SVG`);
    expect(upper.headers["content-security-policy"]).toBe(SVG_POLICY);

    // A name written with percent-escapes does not match the SVG rule, but
    // nothing below /uploads is ever a page that may run something (VG-04).
    for (const name of ["logo%2Esvg", "logo.sv%67", "logo%2ESVG"]) {
      const encoded = await request(`${url}/${name}`);
      expect(encoded.headers["content-security-policy"], name).toBe(SVG_POLICY);
      expect(encoded.headers["x-content-type-options"], name).toBe("nosniff");
    }

    // Other images are shown, not downloaded, under the same policy.
    writeFileSync(join(dir, "logo.webp"), await picture("#aa0000").webp().toBuffer());
    const webp = await request(`${url}/logo.webp`);
    expect(webp.status).toBe(200);
    expect(webp.headers["content-disposition"]).toBeUndefined();
    expect(webp.headers["content-security-policy"]).toBe(SVG_POLICY);
  });

  it("still refuses other file types and paths outside the folder", async () => {
    const { dir, url } = uploadsDir();
    writeFileSync(join(dir, "seite.html"), "<p>nein</p>");
    expect((await request(`${url}/seite.html`)).status).toBe(404);
    expect((await request(`${url}/..%2f..%2f..%2fpackage.json`)).status).toBeGreaterThanOrEqual(400);
    expect((await request(`${url}/%2e%2e/%2e%2e/%2e%2e/package.json`)).status).toBeGreaterThanOrEqual(400);
    expect((await request(`${url}`)).status).toBe(404);
  });

  it("an image is revalidated on every use and a replaced one comes through", async () => {
    const { dir, url } = uploadsDir();
    const file = join(dir, "logo.webp");
    const first = await picture("#aa0000").webp().toBuffer();
    writeFileSync(file, first);

    const res = await request(`${url}/logo.webp`);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("image/webp");
    expect(res.buffer.equals(first)).toBe(true);
    const cache = String(res.headers["cache-control"]);
    expect(cache).not.toContain("immutable");
    expect(cache).toMatch(/max-age=0\b/);
    const etag = String(res.headers.etag);
    const modified = String(res.headers["last-modified"]);
    expect(etag).toMatch(/^W\/"[0-9a-f]+-[0-9a-f]+"$/);
    expect(Number.isNaN(Date.parse(modified))).toBe(false);

    // Nothing changed: 304 without a body, by either validator.
    const validators: Record<string, string>[] = [{ "If-None-Match": etag }, { "If-Modified-Since": modified }, { "If-None-Match": `"abc", ${etag}` }];
    for (const headers of validators) {
      const again = await request(`${url}/logo.webp`, { headers });
      expect(again.status, JSON.stringify(headers)).toBe(304);
      expect(again.buffer.length).toBe(0);
      expect(again.headers.etag).toBe(etag);
    }
    // Another ETag wins over a date that would say "not modified".
    expect((await request(`${url}/logo.webp`, { headers: { "If-None-Match": '"anders"', "If-Modified-Since": modified } })).status).toBe(200);

    // The restaurant uploads another picture under the same name.
    const second = await picture("#0000aa").resize(20, 20).webp().toBuffer();
    writeFileSync(file, second);
    const later = new Date(Date.now() + 5000);
    utimesSync(file, later, later);
    const fresh = await request(`${url}/logo.webp`, { headers: { "If-None-Match": etag, "If-Modified-Since": modified } });
    expect(fresh.status).toBe(200);
    expect(fresh.buffer.equals(second)).toBe(true);
    expect(fresh.headers.etag).not.toBe(etag);
  });

  it("an upload stores an address with a version, and a new upload a new address", async () => {
    const restaurantId = world.a1.restaurant.id;
    madeDirs.push(join(UPLOADS, restaurantId));

    const upload = async (color: string) => {
      const png = await picture(color).png().toBuffer();
      const boundary = `----test${uniqueId()}`;
      const part = (name: string, value: string) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
      const body = Buffer.concat([
        Buffer.from(part("type", "logo")),
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="logo.png"\r\nContent-Type: image/png\r\n\r\n`),
        png,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      const res = await request("/api/admin/upload", {
        method: "POST",
        jar: ownerJar,
        body,
        headers: { "Content-Type": `multipart/form-data; boundary=${boundary}`, Origin: TEST_ORIGIN },
      });
      expect(res.status, res.body).toBe(200);
      return res.json<{ url: string }>().url;
    };

    const first = await upload("#aa0000");
    expect(first).toMatch(new RegExp(`^/uploads/${restaurantId}/logo\\.webp\\?v=[0-9a-z]+$`));
    const [stored] = await db.select({ logoUrl: schema.restaurants.logoUrl }).from(schema.restaurants).where(eq(schema.restaurants.id, restaurantId));
    expect(stored.logoUrl).toBe(first);

    const shown = await request(first);
    expect(shown.status).toBe(200);
    expect(shown.headers["content-type"]).toBe("image/webp");

    await new Promise((r) => setTimeout(r, 20));
    const second = await upload("#0000aa");
    expect(second).not.toBe(first);
    expect(second.split("?")[0]).toBe(first.split("?")[0]);
    // The booking page hands the new address to the browser.
    const page = await tenantRequest(world.a1.restaurant.slug, "/");
    expect(page.status).toBe(200);
    expect(page.body).toContain(second.replace("&", "&amp;"));
    expect(page.body).not.toContain(first);
  });
});

describe("sitemap", () => {
  it("lists the root pages and published help articles, each of which answers", async () => {
    const [category] = await db.insert(schema.docCategories).values({ slug: `kat-${uniqueId()}`, title: "Erste Schritte" }).returning();
    const [hidden] = await db.insert(schema.docCategories).values({ slug: `intern-${uniqueId()}`, title: "Intern", published: false }).returning();
    await db.insert(schema.docArticles).values([
      { categoryId: category.id, slug: "sitemap-artikel", title: "Ein Artikel", body: "Text" },
      { categoryId: category.id, slug: "sitemap-entwurf", title: "Ein Entwurf", body: "Text", published: false },
      { categoryId: hidden.id, slug: "sitemap-intern", title: "Intern", body: "Text" },
    ]);

    const res = await request("/sitemap.xml");
    expect(res.status).toBe(200);
    expect(String(res.headers["content-type"])).toContain("xml");
    const urls = [...res.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);

    const { SITEMAP_PAGES, ROBOTS_DISALLOW } = await import("@/lib/seo");
    expect(urls).toEqual([...SITEMAP_PAGES.map((p) => `${TEST_ORIGIN}${p}`), `${TEST_ORIGIN}/dokumentation/sitemap-artikel`]);

    for (const url of urls) {
      const path = new URL(url).pathname;
      expect(ROBOTS_DISALLOW.some((prefix: string) => path === prefix || path.startsWith(`${prefix}/`)), path).toBe(false);
      expect((await request(path)).status, path).toBe(200);
    }
    expect(res.body).not.toContain(world.a1.restaurant.slug);
  });

  it("is named in robots.txt of the root site only, and a restaurant's host has none", async () => {
    const root = await request("/robots.txt");
    expect(root.status).toBe(200);
    expect(root.body).toContain(`Sitemap: ${TEST_ORIGIN}/sitemap.xml`);
    expect(root.body).toContain("Disallow: /admin");

    const slug = world.a1.restaurant.slug;
    const tenant = await tenantRequest(slug, "/robots.txt");
    expect(tenant.status).toBe(200);
    expect(tenant.body).toContain("Disallow: /manage");
    expect(tenant.body).not.toContain("Sitemap:");
    expect((await tenantRequest(slug, "/sitemap.xml")).status).toBe(404);
  });
});
