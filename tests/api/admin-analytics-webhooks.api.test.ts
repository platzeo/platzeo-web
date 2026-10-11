/**
 * The analytics and webhook routes of the admin, against the test server
 * (process zone UTC, like production).
 *
 *  - AC-301 / AC-115: the daily series ends on the restaurant's today and
 *    counts what happened today on today.
 *  - AC-310: the range is bounded, and a range that is refused says why.
 *  - Guest names and addresses need guest access (roles-build).
 *  - AC-305: a webhook target that is not allowed answers with its own code.
 *  - Malformed ids answer 404, bodies that are no JSON 400.
 *  - The signing secret leaves the server on create and on rotate only.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { eq, inArray, sql } from "drizzle-orm";
import { DELETED_GUEST_EMAIL, DELETED_GUEST_FIRST_NAME, WALKIN_GUEST_EMAIL, WALKIN_GUEST_FIRST_NAME } from "@/lib/guest-placeholder";
import { addDaysStr, todayStr } from "@/lib/dates";
import { db, resetDb, schema } from "../helpers/db";
import { request, type CookieJar } from "../helpers/http";
import { buildRolesWorld, enterRestaurant, randomUUID, sessionOf, type RolesWorld } from "../helpers/roles";

type ErrorBody = { code: string; error: string; errors?: Record<string, string>; reason?: string };
type Daily = { date: string } & Record<string, number | string>;

const ROUTES = ["/api/admin/analytics", "/api/admin/analytics/funnel", "/api/admin/analytics/loyalty"] as const;
const today = todayStr();

let world: RolesWorld;
let owner: CookieJar;
let host: CookieJar;
let accountant: CookieJar;

beforeAll(async () => {
  await resetDb();
  world = await buildRolesWorld();
  owner = await sessionOf(world.members.restaurant_owner);
  host = await sessionOf(world.members.host);
  accountant = await sessionOf(world.members.accountant);

  // Something that happened just now, for the two routes that count instants.
  await db.insert(schema.bookingEvents).values({
    restaurantId: world.a1.restaurant.id,
    sessionId: "session-today",
    event: "view",
  });
  await db.insert(schema.loyaltyTransactions).values({ cardId: world.a1.card.id, type: "earn", delta: 1 });
});

describe("the daily series", () => {
  it.each(ROUTES)("%s has one entry for today when today is asked for", async (path) => {
    const res = await request(`${path}?from=${today}&to=${today}`, { jar: owner });
    expect(res.status, res.body).toBe(200);
    const body = res.json<{ range: { from: string; to: string }; daily: Daily[] }>();
    expect(body.range).toEqual({ from: today, to: today });
    expect(body.daily.map((d) => d.date)).toEqual([today]);
  });

  it.each(ROUTES)("%s answers three days with those three days", async (path) => {
    const from = addDaysStr(today, -2);
    const body = (await request(`${path}?from=${from}&to=${today}`, { jar: owner })).json<{ daily: Daily[] }>();
    expect(body.daily.map((d) => d.date)).toEqual([from, addDaysStr(today, -1), today]);
  });

  it.each(ROUTES)("%s ends the default range of 30 days on today", async (path) => {
    const body = (await request(path, { jar: owner })).json<{ range: { from: string; to: string }; daily: Daily[] }>();
    expect(body.range).toEqual({ from: addDaysStr(today, -29), to: today });
    expect(body.daily).toHaveLength(30);
    expect(body.daily.at(-1)!.date).toBe(today);
  });

  it("counts today's reservation, page view and loyalty credit on today", async () => {
    const day = `?from=${today}&to=${today}`;
    const reservations = (await request(`/api/admin/analytics${day}`, { jar: owner })).json<{ daily: Daily[] }>();
    expect(reservations.daily[0]).toMatchObject({ date: today, reservations: 1, covers: 2 });
    const funnel = (await request(`/api/admin/analytics/funnel${day}`, { jar: owner })).json<{ daily: Daily[] }>();
    expect(funnel.daily[0]).toMatchObject({ date: today, sessions: 1 });
    const loyalty = (await request(`/api/admin/analytics/loyalty${day}`, { jar: owner })).json<{ daily: Daily[] }>();
    expect(loyalty.daily[0]).toMatchObject({ date: today, earn: 1 });
  });
});

describe("the bounds of the range", () => {
  const cases: [string, string][] = [
    ["from=2000-01-01&to=2100-01-01", "ANALYTICS_RANGE_TOO_LONG"],
    [`from=${addDaysStr(today, -366)}&to=${today}`, "ANALYTICS_RANGE_TOO_LONG"],
    [`from=${today}&to=${addDaysStr(today, -3)}`, "ANALYTICS_RANGE_REVERSED"],
    ["from=gestern&to=heute", "ANALYTICS_DATE_INVALID"],
    ["from=2026-02-30&to=2026-03-01", "ANALYTICS_DATE_INVALID"],
    [`from=${today}T00:00:00&to=${today}`, "ANALYTICS_DATE_INVALID"],
  ];

  it.each(ROUTES)("%s refuses what is outside them with a code and a German sentence", async (path) => {
    for (const [query, code] of cases) {
      const res = await request(`${path}?${query}`, { jar: owner });
      expect(res.status, `${query} ${res.body}`).toBe(400);
      const body = res.json<ErrorBody>();
      expect(body.code, query).toBe(code);
      expect(body.error, query).toMatch(/Zeitraum/);
    }
  });

  it.each(ROUTES)("%s answers the longest range, 366 days", async (path) => {
    const res = await request(`${path}?from=${addDaysStr(today, -365)}&to=${today}`, { jar: owner });
    expect(res.status, res.body).toBe(200);
    expect(res.json<{ daily: Daily[] }>().daily).toHaveLength(366);
  });
});

describe("guest names in the analytics", () => {
  const guestName = () => world.a1.guest.lastName;

  it("the owner sees the top guests and the card holders with their address", async () => {
    const analytics = (await request("/api/admin/analytics", { jar: owner })).json<{ guestsHidden: boolean; topGuests: { lastName: string }[] }>();
    expect(analytics.guestsHidden).toBe(false);
    expect(analytics.topGuests.map((g) => g.lastName)).toContain(guestName());

    const loyalty = (await request("/api/admin/analytics/loyalty", { jar: owner })).json<{ guestsHidden: boolean; topGuests: { name: string; email: string | null }[] }>();
    expect(loyalty.guestsHidden).toBe(false);
    expect(loyalty.topGuests).toHaveLength(1);
    expect(loyalty.topGuests[0].name).toContain(guestName());
    expect(loyalty.topGuests[0].email).toBe(world.a1.guest.email);
  });

  // AR-12: every walk-in without a name shares one guest row, which led the list.
  it("leaves the shared walk-in row and the deleted-guest row out of the top guests", async () => {
    const restaurantId = world.a1.restaurant.id;
    const nobody = await db
      .insert(schema.guests)
      .values([
        { restaurantId, firstName: WALKIN_GUEST_FIRST_NAME, lastName: "", email: WALKIN_GUEST_EMAIL },
        { restaurantId, firstName: DELETED_GUEST_FIRST_NAME, lastName: "", email: DELETED_GUEST_EMAIL },
      ])
      .returning();
    const today = todayStr();
    for (const g of nobody) {
      await db.insert(schema.reservations).values(
        ["11:00", "12:00", "13:00"].map((time) => ({
          restaurantId, guestId: g.id, date: today, time, partySize: 2, status: "completed" as const, source: "walkin" as const,
        })),
      );
    }
    try {
      const res = await request("/api/admin/analytics", { jar: owner });
      const analytics = res.json<{ topGuests: { firstName: string; lastName: string }[]; totals: { covers: number } }>();
      expect(analytics.topGuests.map((g) => g.firstName)).not.toContain(WALKIN_GUEST_FIRST_NAME);
      expect(analytics.topGuests.map((g) => g.firstName)).not.toContain(DELETED_GUEST_FIRST_NAME);
      expect(analytics.topGuests.map((g) => g.lastName)).toContain(guestName());
      // Their visits still count in the figures.
      expect(analytics.totals.covers).toBeGreaterThanOrEqual(12);
    } finally {
      await db.delete(schema.reservations).where(inArray(schema.reservations.guestId, nobody.map((g) => g.id)));
      await db.delete(schema.guests).where(inArray(schema.guests.id, nobody.map((g) => g.id)));
    }
  });

  it("the host (guests.read, no loyalty.export) sees names but no address", async () => {
    const analytics = (await request("/api/admin/analytics", { jar: host })).json<{ guestsHidden: boolean; topGuests: unknown[] }>();
    expect(analytics.guestsHidden).toBe(false);
    expect(analytics.topGuests).toHaveLength(1);

    const res = await request("/api/admin/analytics/loyalty", { jar: host });
    const loyalty = res.json<{ guestsHidden: boolean; topGuests: { name: string; email: string | null }[] }>();
    expect(loyalty.guestsHidden).toBe(false);
    expect(loyalty.topGuests[0].name).toContain(guestName());
    expect(loyalty.topGuests[0].email).toBeNull();
    expect(res.body).not.toContain(world.a1.guest.email);
  });

  it("the accountant (analytics.read, no guests.read) gets figures only", async () => {
    const res = await request("/api/admin/analytics", { jar: accountant });
    expect(res.status, res.body).toBe(200);
    const analytics = res.json<{ guestsHidden: boolean; topGuests: unknown[]; totals: { covers: number } }>();
    expect(analytics.guestsHidden).toBe(true);
    expect(analytics.topGuests).toEqual([]);
    expect(analytics.totals.covers).toBeGreaterThan(0);
    expect(res.body).not.toContain(guestName());

    const loyaltyRes = await request("/api/admin/analytics/loyalty", { jar: accountant });
    expect(loyaltyRes.status, loyaltyRes.body).toBe(200);
    const loyalty = loyaltyRes.json<{ guestsHidden: boolean; topGuests: unknown[]; cards: { total: number } }>();
    expect(loyalty.guestsHidden).toBe(true);
    expect(loyalty.topGuests).toEqual([]);
    expect(loyalty.cards.total).toBe(1);
    expect(loyaltyRes.body).not.toContain(guestName());
    expect(loyaltyRes.body).not.toContain(world.a1.guest.email);
    expect(loyaltyRes.body).not.toContain(world.a1.card.cardNumber);
  });
});

describe("webhooks: what is refused on save", () => {
  const valid = { name: "Kasse", url: "https://hooks.example.invalid/platzeo", events: ["reservation.created"] };
  const create = (json: unknown) => request("/api/admin/webhooks", { jar: owner, json });

  it.each([
    ["http://127.0.0.1:3999/hook", "WEBHOOK_URL_NOT_PUBLIC"],
    ["http://localhost:3999/x", "WEBHOOK_URL_NOT_PUBLIC"],
    ["http://169.254.169.254/latest/meta-data", "WEBHOOK_URL_NOT_PUBLIC"],
    ["https://10.0.0.5/x", "WEBHOOK_URL_NOT_PUBLIC"],
    ["https://192.168.178.1/x", "WEBHOOK_URL_NOT_PUBLIC"],
    ["https://[::1]/x", "WEBHOOK_URL_NOT_PUBLIC"],
    ["https://intranet/x", "WEBHOOK_URL_NOT_PUBLIC"],
    ["http://hooks.example.invalid/x", "WEBHOOK_URL_NOT_HTTPS"],
    ["ftp://hooks.example.invalid/x", "WEBHOOK_URL_NOT_HTTPS"],
    ["https://user:geheim@hooks.example.invalid/x", "WEBHOOK_URL_HAS_CREDENTIALS"],
    ["kein-url", "WEBHOOK_URL_INVALID"],
  ])("the address %s answers %s", async (url, code) => {
    const res = await create({ ...valid, url });
    expect(res.status, res.body).toBe(400);
    const body = res.json<ErrorBody>();
    expect(body.code).toBe(code);
    // The sentence is at the field too, so the form can show it there.
    expect(body.errors?.url).toBe(body.error);
    expect(body.error).not.toMatch(/Validation failed|must be/);
  });

  it("says what is allowed when the address is inside the own network", async () => {
    const body = (await create({ ...valid, url: "http://127.0.0.1:3999/hook" })).json<ErrorBody>();
    expect(body.error).toBe(
      "Die Adresse muss öffentlich erreichbar sein und mit https:// beginnen. Adressen im eigenen Netz, localhost und IP-Adressen privater Bereiche sind nicht möglich.",
    );
  });

  it("names every wrong field in German", async () => {
    const res = await create({ url: "https://hooks.example.invalid/x", timeoutMs: 5, maxRetries: 99, headers: { "Bad Header": "x" } });
    expect(res.status).toBe(400);
    const body = res.json<ErrorBody>();
    expect(body.code).toBe("VALIDATION_FAILED");
    expect(Object.keys(body.errors ?? {}).sort()).toEqual(["events", "headers", "maxRetries", "name", "timeoutMs"]);
    expect(res.body).not.toMatch(/Invalid input|Too small|Too big|Validation failed/);
  });

  it("a header that would break the request is refused", async () => {
    const res = await create({ ...valid, headers: { "X-Token": "a\r\nX-Injected: 1" } });
    expect(res.status).toBe(400);
    expect(res.json<ErrorBody>().errors?.headers).toContain("Zeilenumbruch");
  });

  it.each([
    ["no JSON", { body: "{nope", headers: { "content-type": "application/json" } }],
    ["a JSON list", { json: [] }],
  ])("a body that is %s answers 400", async (_name, options) => {
    for (const [method, path] of [["POST", "/api/admin/webhooks"], ["PATCH", `/api/admin/webhooks/${world.a1.webhook.id}`]]) {
      const res = await request(path, { method, jar: owner, ...options });
      expect(res.status, `${method} ${res.body}`).toBe(400);
      expect(res.json<ErrorBody>().code, method).toBe("INVALID_JSON");
    }
  });

  it("an update without a change answers 400", async () => {
    const res = await request(`/api/admin/webhooks/${world.a1.webhook.id}`, { method: "PATCH", jar: owner, json: {} });
    expect(res.status, res.body).toBe(400);
    expect(res.json<ErrorBody>().code).toBe("NO_CHANGES");
  });

  it("the same checks apply to an update", async () => {
    const res = await request(`/api/admin/webhooks/${world.a1.webhook.id}`, {
      method: "PATCH",
      jar: owner,
      json: { url: "https://localhost/x" },
    });
    expect(res.status).toBe(400);
    expect(res.json<ErrorBody>().code).toBe("WEBHOOK_URL_NOT_PUBLIC");
  });

  it("an address whose name is not found is saved with a warning, on create and on update (V2M-1)", async () => {
    type Saved = { id: string; url: string; warning?: { code: string; field: string; message: string } };
    // `.test` resolves nowhere (RFC 6761): what a typing mistake in the host looks like.
    const created = await create({ name: "Tippfehler", url: "https://hooks.s2mp-unbekannt.test/platzeo", events: ["guest.updated"] });
    expect(created.status, created.body).toBe(201);
    const body = created.json<Saved>();
    expect(body.warning).toMatchObject({ code: "WEBHOOK_HOST_UNRESOLVED", field: "url" });
    expect(body.warning?.message).toContain("konnte nicht erreicht werden");
    expect(body.warning?.message).toContain("gespeichert");

    const renamed = await request(`/api/admin/webhooks/${body.id}`, { method: "PATCH", jar: owner, json: { name: "Tippfehler 2" } });
    expect(renamed.json<Saved>().warning).toBeUndefined();
    const moved = await request(`/api/admin/webhooks/${body.id}`, {
      method: "PATCH",
      jar: owner,
      json: { url: "https://hooks.s2mp-auch-unbekannt.test/platzeo" },
    });
    expect(moved.status, moved.body).toBe(200);
    expect(moved.json<Saved>().warning?.code).toBe("WEBHOOK_HOST_UNRESOLVED");
    await request(`/api/admin/webhooks/${body.id}`, { method: "DELETE", jar: owner });
  });
});

describe("webhooks: ids", () => {
  const calls = (id: string) =>
    [
      ["GET", `/api/admin/webhooks/${id}`],
      ["PATCH", `/api/admin/webhooks/${id}`],
      ["DELETE", `/api/admin/webhooks/${id}`],
      ["GET", `/api/admin/webhooks/${id}/deliveries`],
      ["POST", `/api/admin/webhooks/${id}/test`],
      ["POST", `/api/admin/webhooks/${id}/rotate-secret`],
    ] as const;

  async function expectNotFound(id: string) {
    for (const [method, path] of calls(id)) {
      const res = await request(path, {
        method,
        jar: owner,
        ...(method === "PATCH" ? { json: { name: "x" } } : method === "POST" ? { json: {} } : {}),
      });
      expect(res.status, `${method} ${path} ${res.body}`).toBe(404);
      const body = res.json<ErrorBody>();
      expect(body.code, path).toBe("NOT_FOUND");
      expect(body.error, path).toMatch(/Webhook/);
    }
  }

  it("an id that is no uuid answers 404, not 500", () => expectNotFound("abc"));
  it("an id nobody has answers 404", () => expectNotFound(randomUUID()));
  it("a webhook of another restaurant answers 404 and is left alone", async () => {
    await expectNotFound(world.b1.webhook.id);
    const foreign = (await db.select().from(schema.webhooks)).find((w) => w.id === world.b1.webhook.id);
    expect(foreign?.secret).toBe(world.b1.webhook.secret);
    expect(foreign?.name).toBe(world.b1.webhook.name);
  });

  it("the delivery log refuses a limit that is no number", async () => {
    const res = await request(`/api/admin/webhooks/${world.a1.webhook.id}/deliveries?limit=viele`, { jar: owner });
    expect(res.status, res.body).toBe(400);
    expect(res.json<ErrorBody>().code).toBe("INVALID_PARAMETER");
    expect((await request(`/api/admin/webhooks/${world.a1.webhook.id}/deliveries?limit=5`, { jar: owner })).status).toBe(200);
  });

  it("the delivery log is read page by page, down to the oldest entry, and can show the failed ones only (V2A-601)", async () => {
    const [hook] = await db
      .insert(schema.webhooks)
      .values({
        restaurantId: world.a1.restaurant.id,
        name: "Viele Zustellungen",
        url: "https://hooks.example.invalid/viele",
        events: ["guest.created"],
        secret: "whsec_" + "a".repeat(48),
      })
      .returning();
    // 23 entries. Postgres keeps microseconds: seven entries share one
    // millisecond and differ only below it, four share the very same instant.
    const base = Date.UTC(2026, 8, 1, 12, 0, 0);
    const stamps: string[] = [];
    for (let i = 0; i < 12; i++) stamps.push(new Date(base + i * 60_000).toISOString());
    for (let i = 0; i < 7; i++) stamps.push(`2026-09-02T08:00:00.123${String(i).padStart(3, "0")}Z`);
    for (let i = 0; i < 4; i++) stamps.push("2026-09-03T08:00:00.500000Z");
    for (const [i, at] of stamps.entries()) {
      await db.execute(sql`
        insert into webhook_deliveries (webhook_id, event, status_code, success, attempt, created_at)
        values (${hook.id}, 'guest.created', ${i % 3 === 0 ? 500 : 200}, ${i % 3 !== 0}, 1, ${at}::timestamptz)
      `);
    }
    type Page = { deliveries: { id: string; success: boolean; createdAt: string }[]; total: number; nextCursor: string | null };
    const walk = async (filter = "") => {
      const ids: string[] = [];
      const pages: Page[] = [];
      let cursor: string | null = null;
      do {
        const res = await request(
          `/api/admin/webhooks/${hook.id}/deliveries?limit=5${filter}${cursor ? `&cursor=${cursor}` : ""}`,
          { jar: owner },
        );
        expect(res.status, res.body).toBe(200);
        const page = res.json<Page>();
        pages.push(page);
        ids.push(...page.deliveries.map((d) => d.id));
        cursor = page.nextCursor;
      } while (cursor && pages.length < 20);
      return { ids, pages };
    };

    const all = await walk();
    expect(all.pages.map((p) => p.deliveries.length)).toEqual([5, 5, 5, 5, 3]);
    expect(all.pages.every((p) => p.total === 23)).toBe(true);
    // Every entry once, none skipped, none twice.
    expect(new Set(all.ids).size).toBe(23);
    const times = all.pages.flatMap((p) => p.deliveries.map((d) => Date.parse(d.createdAt)));
    expect(times).toEqual([...times].sort((a, b) => b - a));

    const failed = await walk("&status=failed");
    expect(failed.ids).toHaveLength(8);
    expect(failed.pages[0].total).toBe(8);
    expect(failed.pages.flatMap((p) => p.deliveries).every((d) => d.success === false)).toBe(true);

    for (const bad of ["cursor=abc", "cursor=bm9wZXxub3Bl", "status=alle"]) {
      const res = await request(`/api/admin/webhooks/${hook.id}/deliveries?${bad}`, { jar: owner });
      expect(res.status, bad).toBe(400);
      expect(res.json<ErrorBody>().code).toBe("INVALID_PARAMETER");
    }
    await db.delete(schema.webhooks).where(eq(schema.webhooks.id, hook.id));
  });
});

describe("webhooks: the secret", () => {
  let id: string;
  let secret: string;

  it("is in the answer to creating the webhook", async () => {
    const res = await request("/api/admin/webhooks", {
      jar: owner,
      json: { name: "Newsletter", url: "https://hooks.example.invalid/newsletter", events: ["guest.created"] },
    });
    expect(res.status, res.body).toBe(201);
    const body = res.json<{ id: string; secret: string }>();
    expect(body.secret).toMatch(/^whsec_[0-9a-f]{48}$/);
    id = body.id;
    secret = body.secret;
  });

  it("is masked in the list, on the single webhook and after an update", async () => {
    const masked = `${secret.slice(0, 8)}${"•".repeat(16)}${secret.slice(-4)}`;
    const list = await request("/api/admin/webhooks", { jar: owner });
    expect(list.body).not.toContain(secret);
    expect(list.json<{ id: string; secret: string }[]>().find((h) => h.id === id)?.secret).toBe(masked);
    // Nor the secret of the webhook that was there before.
    expect(list.body).not.toContain(world.a1.webhook.secret);

    const single = await request(`/api/admin/webhooks/${id}`, { jar: owner });
    expect(single.body).not.toContain(secret);
    expect(single.json<{ secret: string }>().secret).toBe(masked);

    const updated = await request(`/api/admin/webhooks/${id}`, { method: "PATCH", jar: owner, json: { name: "Newsletter-Tool" } });
    expect(updated.status, updated.body).toBe(200);
    expect(updated.body).not.toContain(secret);
    expect(updated.json<{ name: string; secret: string }>()).toMatchObject({ name: "Newsletter-Tool", secret: masked });
  });

  it("is not in the result of a test or in the delivery log", async () => {
    // example.invalid never resolves: the test fails without a request leaving.
    const test = await request(`/api/admin/webhooks/${id}/test`, { jar: owner, json: {} });
    expect(test.status, test.body).toBe(200);
    const result = test.json<{ success: boolean; statusCode: number | null; error: string | null; responseBody?: unknown }>();
    expect(result).toMatchObject({ success: false, statusCode: null, error: "dns_lookup_failed" });
    expect(result.responseBody).toBeUndefined();
    expect(test.body).not.toContain(secret);

    const log = await request(`/api/admin/webhooks/${id}/deliveries`, { jar: owner });
    expect(log.status, log.body).toBe(200);
    const logged = log.json<{
      deliveries: { event: string; error: string; success: boolean; attempt: number; test: boolean }[];
      total: number;
      nextCursor: string | null;
    }>();
    expect(logged).toMatchObject({ total: 1, nextCursor: null });
    const rows = logged.deliveries;
    expect(rows).toHaveLength(1);
    // Marked as a test by its own column, not by text in the reason (MA-15).
    // The sample is of the event this webhook listens to, not of another one.
    expect(rows[0]).toMatchObject({ event: "guest.created", error: "dns_lookup_failed", test: true, success: false, attempt: 1 });
    expect(log.body).not.toContain(secret);

    // The card can say that the last send was a test: it set "zuletzt
    // fehlgeschlagen" but is not counted (V2A-604).
    const listed = (await request("/api/admin/webhooks", { jar: owner })).json<
      { id: string; lastDeliveryTest: boolean; lastError: string | null; failureCount: number }[]
    >();
    expect(listed.find((h) => h.id === id)).toMatchObject({
      lastDeliveryTest: true,
      lastError: "dns_lookup_failed",
      failureCount: 0,
    });

    expect(typeof listed.find((h) => h.id === world.a1.webhook.id)?.lastDeliveryTest).toBe("boolean");
  });

  it("a test refuses an event that does not exist and a body that is no JSON", async () => {
    const unknown = await request(`/api/admin/webhooks/${id}/test`, { jar: owner, json: { event: "gibt.es.nicht" } });
    expect(unknown.status, unknown.body).toBe(400);
    expect(unknown.json<ErrorBody>().code).toBe("WEBHOOK_EVENT_UNKNOWN");
    const broken = await request(`/api/admin/webhooks/${id}/test`, {
      method: "POST",
      jar: owner,
      body: "{nope",
      headers: { "content-type": "application/json" },
    });
    expect(broken.status, broken.body).toBe(400);
    expect(broken.json<ErrorBody>().code).toBe("INVALID_JSON");
  });

  it("rotating answers with a new secret once and the reads mask that one too", async () => {
    const res = await request(`/api/admin/webhooks/${id}/rotate-secret`, { method: "POST", jar: owner, json: {} });
    expect(res.status, res.body).toBe(200);
    const rotated = res.json<{ id: string; secret: string }>();
    expect(rotated.secret).toMatch(/^whsec_[0-9a-f]{48}$/);
    expect(rotated.secret).not.toBe(secret);

    const single = await request(`/api/admin/webhooks/${id}`, { jar: owner });
    expect(single.body).not.toContain(rotated.secret);
    expect(single.body).not.toContain(secret);
    expect(single.json<{ secret: string }>().secret.startsWith(rotated.secret.slice(0, 8))).toBe(true);
  });
});

// S2CH-3: the card said "wird erneut versucht" for good once the webhook
// was paused while its event waited for the next attempt.
describe("webhooks: whether another attempt is ahead", () => {
  type Listed = { id: string; lastDeliveryRetrying: boolean; lastDeliveryStoppedByPause: boolean };

  async function hookWithFailedAttempt(name: string, active: boolean, endedUnsent?: string) {
    const [hook] = await db
      .insert(schema.webhooks)
      .values({
        restaurantId: world.a1.restaurant.id,
        name,
        url: "https://hooks.s3gd.test/x",
        secret: "whsec_s3gd",
        events: ["reservation.created"],
        active,
        lastTriggeredAt: new Date(Date.now() - 120_000),
        lastError: "dns_lookup_failed",
      })
      .returning();
    const deliveryId = randomUUID();
    await db.insert(schema.webhookDeliveries).values({
      webhookId: hook.id,
      event: "reservation.created",
      success: false,
      attempt: 1,
      error: "dns_lookup_failed",
      deliveryId,
      nextAttemptAt: new Date(Date.now() - 60_000),
      createdAt: new Date(Date.now() - 120_000),
    });
    if (endedUnsent) {
      await db.insert(schema.webhookDeliveries).values({
        webhookId: hook.id,
        event: "reservation.created",
        success: false,
        attempt: 2,
        error: `not sent: ${endedUnsent}`,
        deliveryId,
        nextAttemptAt: null,
        createdAt: new Date(Date.now() - 30_000),
      });
    }
    return hook.id;
  }

  it("is said only while the webhook is active and the delivery still open", async () => {
    const waiting = await hookWithFailedAttempt("S3GD wartet", true);
    const pausedBeforeTheAttempt = await hookWithFailedAttempt("S3GD pausiert", false);
    const endedWhilePaused = await hookWithFailedAttempt("S3GD beendet", false, "the webhook is switched off");
    // Switched on again after the delivery was ended: nothing is ahead either.
    const onAgain = await hookWithFailedAttempt("S3GD wieder an", true, "the webhook is switched off");

    const res = await request("/api/admin/webhooks", { jar: owner });
    expect(res.status, res.body).toBe(200);
    const listed = res.json<Listed[]>();
    const state = (id: string) => {
      const hook = listed.find((h) => h.id === id);
      return [hook?.lastDeliveryRetrying, hook?.lastDeliveryStoppedByPause];
    };
    expect(state(waiting)).toEqual([true, false]);
    expect(state(pausedBeforeTheAttempt)).toEqual([false, true]);
    expect(state(endedWhilePaused)).toEqual([false, true]);
    expect(state(onAgain)).toEqual([false, true]);

    await db.delete(schema.webhooks).where(inArray(schema.webhooks.id, [waiting, pausedBeforeTheAttempt, endedWhilePaused, onAgain]));
  });
});

describe("webhooks: who may do what", () => {
  it("a host does not get the list", async () => {
    const res = await request("/api/admin/webhooks", { jar: host });
    expect(res.status).toBe(403);
    expect(res.json<ErrorBody>().code).toBe("FORBIDDEN");
  });

  it("platform support inside a restaurant reads the list and the log but changes nothing", async () => {
    const support = await sessionOf(world.platformSupport);
    expect(await enterRestaurant(support, world.a1.restaurant.id)).toBe(200);

    const list = await request("/api/admin/webhooks", { jar: support });
    expect(list.status, list.body).toBe(200);
    expect(list.body).not.toContain(world.a1.webhook.secret);
    expect((await request(`/api/admin/webhooks/${world.a1.webhook.id}/deliveries`, { jar: support })).status).toBe(200);

    const refused = [
      await request("/api/admin/webhooks", { jar: support, json: { name: "x", url: "https://hooks.example.invalid/x", events: ["guest.created"] } }),
      await request(`/api/admin/webhooks/${world.a1.webhook.id}`, { method: "PATCH", jar: support, json: { active: false } }),
      await request(`/api/admin/webhooks/${world.a1.webhook.id}`, { method: "DELETE", jar: support }),
      await request(`/api/admin/webhooks/${world.a1.webhook.id}/test`, { jar: support, json: {} }),
      await request(`/api/admin/webhooks/${world.a1.webhook.id}/rotate-secret`, { method: "POST", jar: support, json: {} }),
    ];
    for (const res of refused) {
      expect(res.status, res.body).toBe(403);
      expect(res.json<ErrorBody>().code).toBe("FORBIDDEN");
    }
  });
});
