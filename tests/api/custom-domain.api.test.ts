import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CustomDomainAnswer } from "@/lib/custom-domain/view";
import { login } from "../helpers/auth";
import { certificates, giveOwnDomain, inDays, ownDomain, ownHost, ownUrl } from "../helpers/custom-domain";
import { db, resetDb, schema } from "../helpers/db";
import { TEST_ORIGIN, tenantOrigin } from "../helpers/env";
import { auditOf } from "../helpers/events";
import { OUR_V4, OUR_V6, startFakeDns, type FakeDns } from "../helpers/fake-dns";
import { createOwnedRestaurant, createPlatformAdmin, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";
import { waitForMail } from "../helpers/mailpit";

// A restaurant's own name for its booking page: the proof by DNS, whose name
// it is, and what a foreign host can reach. The DNS answers come from
// tests/helpers/fake-dns.ts.

const API = "/api/admin/custom-domain";
const OURS = { a: [OUR_V4], aaaa: [OUR_V6] };
const bareDomain = () => `${ownDomain().split(".")[0]}.test`;
type Refusal = { code: string; error: string };

let dns: FakeDns;
let mine: OwnedRestaurant;
let other: OwnedRestaurant;
let jar: CookieJar;
let otherJar: CookieJar;

beforeAll(async () => {
  await resetDb();
  dns = await startFakeDns();
  // No address of its own: mails go to the owner.
  mine = await createOwnedRestaurant({ name: "Alte Mühle", email: "" });
  other = await createOwnedRestaurant({ name: "Gasthaus Linde" });
  [jar, otherJar] = await Promise.all([mine, other].map(({ owner }) => login(owner.email, owner.password)));
});
afterAll(() => dns?.close());

/** The CNAME the settings ask for. */
async function makeEntry(name: string, as = jar) {
  dns.set(name, { cname: (await answerOf(as))!.records[0].value });
}
const enter = (name: string, as = jar) => request(API, { method: "PUT", jar: as, json: { name } });
const answerOf = async (as = jar) => (await request(API, { jar: as })).json<CustomDomainAnswer>().domain;
async function check(as = jar) {
  const res = await request(`${API}/check`, { method: "POST", jar: as });
  expect(res.status, res.body).toBe(200);
  return res.json<CustomDomainAnswer>().domain;
}
const remove = (as = jar) => request(API, { method: "DELETE", jar: as });
const runCron = () => request("/api/cron/events", { bearer: "test-only-cron-secret" });

describe("from the name to the booking page", () => {
  it("waits for DNS, then for the certificate, and only then answers", async () => {
    const name = ownDomain();
    const entered = await enter(`https://${name.toUpperCase()}/`);
    expect(entered.status, entered.body).toBe(200);
    expect(entered.json<CustomDomainAnswer>().domain).toMatchObject({
      name,
      state: "waiting",
      problem: null,
      records: [{ type: "CNAME", name, value: expect.stringMatching(/^[a-z0-9]{10}\.kunden\.platzeo\.de$/) }],
    });
    // The server cannot switch on what does not point to us.
    expect((await certificates()).json<{ domains: { name: string }[] }>().domains.map((d) => d.name)).not.toContain(name);
    expect((await certificates({ name, ok: true, expiresAt: inDays(90) })).json()).toMatchObject({ state: "waiting" });

    dns.set(name, { cname: "alte-muehle.hoster.example" });
    dns.set("alte-muehle.hoster.example", { a: ["203.0.113.5"] });
    expect(await check()).toMatchObject({ state: "waiting", problem: "elsewhere", detail: "alte-muehle.hoster.example" });

    // Found by itself, without a press.
    await makeEntry(name);
    await db.update(schema.customDomains).set({ nextCheckAt: new Date() }).where(eq(schema.customDomains.name, name));
    expect((await runCron()).json<{ domains: { changed: number } }>().domains.changed).toBe(1);
    expect(await answerOf()).toMatchObject({ state: "certificate", problem: null });
    expect((await request("/", { host: ownHost(name) })).status).toBe(404);
    expect((await certificates()).json<{ domains: unknown[] }>().domains).toContainEqual({ name, names: [name], state: "certificate", expiresAt: null, retryAt: null });

    await certificates({ name, ok: false, error: "CAA record for eigene.test prevents issuance" });
    expect(await answerOf()).toMatchObject({ state: "certificate", problem: "caa" });
    expect((await certificates({ name, ok: true, expiresAt: inDays(-1) })).status).toBe(400);
    expect((await certificates({ name, ok: true, expiresAt: inDays(90) })).json()).toEqual({ name, state: "active", retryAt: null });
    expect(await answerOf()).toMatchObject({ state: "active", problem: null });

    // The same page under both addresses, the own one is canonical.
    for (const host of [ownHost(name), new URL(tenantOrigin(mine.restaurant.slug)).host]) {
      const page = await request("/", { host });
      expect(page.status, host).toBe(200);
      expect(page.body, host).toContain("Alte Mühle");
      expect(page.body, host).toContain(`<link rel="canonical" href="${ownUrl(name, "")}"`);
    }
    // Its promise of https covers no other name of the restaurant.
    const own = await request("/embed", { host: ownHost(name) });
    expect(own.status).toBe(200);
    expect(own.headers["strict-transport-security"]).toBe("max-age=86400");
    expect((await request("/login")).headers["strict-transport-security"]).toContain("includeSubDomains");
    await remove();
  });

  it("asks for A and AAAA entries for a bare domain and takes www along", async () => {
    const name = bareDomain();
    const domain = (await enter(name)).json<CustomDomainAnswer>().domain;
    expect(domain).toMatchObject({
      state: "waiting",
      records: [
        { type: "A", name, value: OUR_V4 },
        { type: "AAAA", name, value: OUR_V6 },
      ],
    });
    dns.set(name, { a: [OUR_V4], aaaa: ["2001:db8::99"] });
    expect(await check()).toMatchObject({ state: "waiting", problem: "mixed", detail: "2001:db8::99" });
    dns.set(name, OURS);
    dns.set(`www.${name}`, OURS);
    expect(await check()).toMatchObject({ state: "certificate" });
    expect((await certificates()).json<{ domains: unknown[] }>().domains).toContainEqual({
      name,
      names: [name, `www.${name}`],
      state: "certificate",
      expiresAt: null,
      retryAt: null,
    });
    await remove();
  });

  it("opens the certificate route with its own secret only", async () => {
    for (const secret of ["test-only-monitor-secret", "test-only-cron-secret", "falsch"]) {
      expect((await certificates(undefined, secret)).status, secret).toBe(401);
      expect((await certificates({ name: "x.de", ok: true, expiresAt: inDays(90) }, secret)).status, secret).toBe(401);
    }
    expect((await certificates({ name: "gibt-es-nicht.test", ok: true, expiresAt: inDays(90) })).status).toBe(404);
  });
});

describe("whose name it is", () => {
  it("gives a name to one restaurant, with and without www", async () => {
    const name = bareDomain();
    expect((await enter(name)).status).toBe(200);
    for (const wanted of [name, `www.${name}`]) {
      const refused = await enter(wanted, otherJar);
      expect(refused.status, wanted).toBe(409);
      expect(refused.json<Refusal>().code).toBe("DOMAIN_TAKEN");
    }
    expect((await enter("linde.platzeo.de")).json<Refusal>().code).toBe("DOMAIN_RESERVED");
    await remove();
  });

  it("keeps a name that was given up from others while its DNS entry still points to us", async () => {
    const name = await giveOwnDomain(mine.restaurant.id);
    await makeEntry(name);
    expect((await remove()).json<CustomDomainAnswer>().domain).toBeNull();
    // Links in old mails lead on to the restaurant.
    const old = await request("/manage?token=abc", { host: ownHost(name) });
    expect(old.status).toBe(307);
    expect(old.location).toBe(`${tenantOrigin(mine.restaurant.slug)}/manage?token=abc`);

    expect((await enter(name, otherJar)).status).toBe(409);
    dns.set(name, { broken: true });
    expect((await enter(name, otherJar)).status).toBe(409);
    dns.set(name, null);
    expect((await enter(name, otherJar)).status).toBe(200);
    expect((await request("/", { host: ownHost(name) })).status).toBe(404);
    await remove(otherJar);
  });

  it("gives a name to nobody else while its www still leads to us", async () => {
    const name = await giveOwnDomain(mine.restaurant.id, bareDomain());
    dns.set(name, { a: ["203.0.113.5"] });
    dns.set(`www.${name}`, OURS);
    await remove();
    for (const wanted of [`www.${name}`, name]) expect((await enter(wanted, otherJar)).status, wanted).toBe(409);
    // Nor does the check let go of it.
    await db
      .update(schema.customDomains)
      .set({ nextCheckAt: new Date(), lostAt: new Date(Date.now() - 25 * 3_600_000) })
      .where(eq(schema.customDomains.name, name));
    await runCron();
    expect((await enter(`www.${name}`, otherJar)).status).toBe(409);
    dns.set(`www.${name}`, null);
    expect((await enter(`www.${name}`, otherJar)).status).toBe(200);
    await remove(otherJar);
  });

  it("counts an entry only for the restaurant it was made for", async () => {
    // Below a domain, the CNAME says for whom.
    const name = ownDomain();
    await enter(name);
    await makeEntry(name);
    const target = (await answerOf())!.records[0].value;
    // Removed while it was waiting, with the entry already made: it stays theirs.
    await remove();
    expect((await enter(name, otherJar)).status).toBe(409);
    const second = ownDomain();
    dns.set(second, { cname: target });
    const taken = (await enter(second, otherJar)).json<CustomDomainAnswer>().domain;
    expect(taken).toMatchObject({ state: "waiting", problem: "elsewhere", detail: target });
    expect(taken!.records[0].value).not.toBe(target);

    // A bare domain that points to us before anybody entered it: a TXT entry says it.
    const bare = bareDomain();
    dns.set(bare, OURS);
    const asked = (await enter(bare, otherJar)).json<CustomDomainAnswer>().domain!;
    expect(asked).toMatchObject({ state: "waiting", problem: "txt" });
    const txt = asked.records.find((record) => record.type === "TXT")!;
    expect(txt.name).toBe(`_platzeo.${bare}`);
    dns.set(txt.name, { txt: "something-else" });
    expect(await check(otherJar)).toMatchObject({ state: "waiting", problem: "txt" });
    dns.set(txt.name, { txt: txt.value });
    expect(await check(otherJar)).toMatchObject({ state: "certificate", problem: null });
    await remove(otherJar);
  });

  it("can be taken from an archived restaurant by the platform", async () => {
    const old = await createOwnedRestaurant({ name: "Alt" });
    const oldJar = await login(old.owner.email, old.owner.password);
    const name = await giveOwnDomain(old.restaurant.id);
    await db.update(schema.restaurants).set({ status: "archived" }).where(eq(schema.restaurants.id, old.restaurant.id));
    expect((await remove(oldJar)).status).toBe(403);
    const admin = await createPlatformAdmin();
    const res = await request(`/api/platform/restaurants/${old.restaurant.id}/custom-domain`, {
      method: "DELETE",
      jar: await login(admin.email, admin.password),
    });
    expect(res.status, res.body).toBe(200);
    expect((await enter(name)).status).toBe(200);
    await remove();
    const [logged] = await auditOf(old.restaurant.id, "settings.domain.updated");
    expect(logged).toMatchObject({ action: "settings.domain.updated", actorUserId: admin.user.id });
  });

  it("sends a wallet button from before a new slug on", async () => {
    const moved = await createOwnedRestaurant({ name: "Neu" });
    const name = await giveOwnDomain(moved.restaurant.id);
    await db.insert(schema.restaurantSlugRedirects).values({
      oldSlug: `alt-${moved.restaurant.slug}`,
      restaurantId: moved.restaurant.id,
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    const card = "00000000-0000-4000-8000-000000000001/apple.pkpass";
    const get = (slug: string) => request(`/api/${slug}/loyalty/cards/${card}`, { host: ownHost(name) });
    const res = await get(`alt-${moved.restaurant.slug}`);
    expect([res.status, res.location]).toEqual([307, ownUrl(name, `/api/${moved.restaurant.slug}/loyalty/cards/${card}`)]);
    expect((await get(mine.restaurant.slug)).json<Refusal>().code).toBe("NOT_FOUND");
  });

  it("goes back to waiting after a day elsewhere and tells the owner", async () => {
    const name = await giveOwnDomain(mine.restaurant.id);
    const dueSince = (lostAt?: Date) =>
      db.update(schema.customDomains).set({ nextCheckAt: new Date(), ...(lostAt ? { lostAt } : {}) }).where(eq(schema.customDomains.name, name));
    await dueSince();
    await runCron();
    const lost = await answerOf();
    expect(lost).toMatchObject({ state: "active" });
    expect(lost?.trouble?.kind).toBe("lost");
    // Still served, but new links go to the platzeo address.
    const page = await request("/", { host: ownHost(name) });
    expect(page.status).toBe(200);
    expect(page.body).toContain(`<link rel="canonical" href="${tenantOrigin(mine.restaurant.slug)}"`);

    await dueSince(new Date(Date.now() - 25 * 3_600_000));
    await runCron();
    expect(await answerOf()).toMatchObject({ state: "waiting" });
    expect((await request("/", { host: ownHost(name) })).status).toBe(404);
    const mail = await waitForMail({ to: mine.owner.email, subject: name });
    expect(mail.html).toContain("/admin/booking-page?tab=domain");
    await remove();
  });
});

describe("what a foreign host reaches", () => {
  let name: string;
  beforeAll(async () => {
    name = await giveOwnDomain(mine.restaurant.id);
  });

  it.each([
    "/admin/dashboard",
    "/platform",
    "/login?callbackUrl=/admin",
    "/signup",
    "/forgot-password",
    "/invite/team",
    "/api/auth/csrf",
    "/api/auth/session",
    "/api/admin/me",
    "/api/platform/users",
    "/api/my/account",
    "/api/oauth/authorize",
    "/.well-known/oauth-authorization-server",
    "/api/mcp",
    "/api/sso/authorize",
    "/api/v1/restaurants",
    "/api/cron/events",
    "/api/billing/status",
    "/api/custom-domains/certificates",
  ])("not %s, also with a valid session", async (path) => {
    for (const host of [ownHost(name), `${mine.restaurant.slug}.evil.example`]) {
      for (const method of ["GET", "POST"]) {
        // No jar: it would keep what the answer sets.
        const res = await request(path, { host, method, headers: { cookie: jar.header() }, bearer: "test-only-cron-secret" });
        expect(res.status, `${method} ${host}`).toBe(404);
        expect(res.setCookies, `${method} ${host}`).toEqual([]);
      }
    }
  });

  it("only its own guests, and sets no cookie for them", async () => {
    const { slug } = mine.restaurant;
    const get = (path: string, host = ownHost(name)) => request(path, { host });
    for (const path of ["/", "/embed", "/manage?token=x", "/robots.txt", `/api/booking/${slug}`]) {
      const res = await get(path);
      expect(res.status, path).toBe(200);
      expect(res.setCookies, path).toEqual([]);
    }
    expect((await get(`/api/booking/${other.restaurant.slug}`)).status).toBe(404);
    expect((await get(`/${other.restaurant.slug}`)).status).toBe(404);
    // The first label is no slug under a host that is not ours.
    expect((await get("/", `${slug}.evil.example`)).status).toBe(404);
    // The guest account has one address. On a local server the answer is a page that forwards.
    expect((await get("/my/login")).body).toContain(`url=${TEST_ORIGIN}/my/login`);
  });

  it("is never where a login leads", async () => {
    const res = await request(`/login?callbackUrl=${encodeURIComponent(ownUrl(name))}`, { jar });
    expect(res.status).toBe(307);
    expect(new URL(res.location!, TEST_ORIGIN).href).toBe(`${TEST_ORIGIN}/admin/dashboard`);
  });
});
