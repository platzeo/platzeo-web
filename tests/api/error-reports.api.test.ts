/**
 * Errors reach us: what the running server and the jobs report to the error
 * tracker (a stand-in, tests/helpers/fake-glitchtip.ts), and what our
 * monitoring hears about the cron jobs and the queues.
 *
 * What a report may say is tested in tests/unit/error-report.test.ts.
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { event, stripeId, subscription } from "../fixtures/stripe/events";
import { deliver } from "../helpers/billing";
import { db, resetDb, schema, sql } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { CRON_SECRET } from "../helpers/events";
import { startFakeGlitchtip, type FakeGlitchtip } from "../helpers/fake-glitchtip";
import { createBookableRestaurant, type BookableRestaurant } from "../helpers/fixtures";
import { randomIp, request, tenantRequest } from "../helpers/http";
import { addDaysStr, todayStr } from "@/lib/dates";

const { drainGuestMail } = await import("@/lib/events/mail/guest-drain");

const TOKEN = "9f8e7d6c5b4a39281706";
let tracker: FakeGlitchtip;
let home: BookableRestaurant;

const cron = (path: string) => request(path, { bearer: CRON_SECRET });
const browserError = (body: unknown, options: { ip?: string } = {}) =>
  tenantRequest(home.restaurant.slug, "/api/client-errors", { method: "POST", json: body, ...options });

/** Everything about this table fails while `run` runs, as with a migration that went wrong. */
async function without(table: string, run: () => Promise<void>) {
  await sql`ALTER TABLE ${sql(table)} RENAME TO ${sql(`${table}_away`)}`;
  try {
    await run();
  } finally {
    await sql`ALTER TABLE ${sql(`${table}_away`)} RENAME TO ${sql(table)}`;
  }
}
const withoutRestaurants = (run: () => Promise<void>) => without("restaurants", run);

beforeAll(async () => {
  await resetDb();
  home = await createBookableRestaurant();
  tracker = await startFakeGlitchtip();
  vi.stubEnv("ERROR_REPORT_DSN", tracker.dsn);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await tracker.close();
});
beforeEach(() => {
  tracker.reports.length = 0;
  tracker.raw.length = 0;
});

describe("the reports", () => {
  it("come from a page, a route and a cron job that fail, with the commit and without the address", async () => {
    await withoutRestaurants(async () => {
      const page = await tenantRequest(home.restaurant.slug, `/manage?token=${TOKEN}`);
      expect(page.status).toBe(500);
      expect((await request(`/api/booking/${home.restaurant.slug}?token=${TOKEN}`)).status).toBe(500);
      expect((await cron("/api/cron/reminders")).status).toBe(500);
    });
    const page = await tracker.waitFor((r) => r.tags.route === "/[slug]/manage");
    expect(page).toMatchObject({ tags: { source: "request", method: "GET" }, release: expect.stringMatching(/^[0-9a-f]{40}$/) });
    expect(page.tags.reference).toMatch(/^\d+/);
    await tracker.waitFor((r) => r.tags.route === "/api/booking/[slug]");
    await tracker.waitFor((r) => r.tags.source === "cron" && r.tags.job === "reminders");
    // Each step of the job reports itself, and nothing a second time from the log.
    expect(tracker.reports.filter((r) => r.tags.source !== "cron")).toHaveLength(2);
    for (const secret of [TOKEN, home.restaurant.slug, CRON_SECRET]) expect(tracker.raw.join()).not.toContain(secret);
  });

  it("come from a browser, with the restaurant and the page, within limits", async () => {
    const report = {
      name: "TypeError",
      message: "slots.map is not a function",
      stack: `TypeError: slots.map is not a function\n    at times (http://x/_next/static/chunks/12-ab.js:1:234)\n    at http://x/manage?token=${TOKEN}:5:6`,
      path: "/manage",
      reference: "B12AB34CD",
      role: "manager",
    };
    const ip = randomIp();
    expect((await browserError(report, { ip })).status).toBe(204);
    const received = await tracker.waitFor((r) => r.tags.source === "browser");
    expect(received).toMatchObject({
      platform: "javascript",
      tags: { route: "/[slug]/manage", restaurant_id: home.restaurant.id, role: "manager", reference: "B12AB34CD" },
      exception: { values: [{ type: "TypeError", value: "slots.map is not a function" }] },
    });
    expect(tracker.raw.join()).not.toContain(TOKEN);

    expect((await browserError({ ...report, stack: "x".repeat(20_000) }, { ip })).status).toBe(413);
    let last = 0;
    for (let i = 0; i < 12 && last !== 429; i++) last = (await browserError(report, { ip })).status;
    expect(last).toBe(429);
  });

  it("do not come from answers the app means to give", async () => {
    const answers = [
      await tenantRequest(home.restaurant.slug, "/gibt-es-nicht"),
      await request("/api/cron/reminders"),
      await cron("/api/cron/events?job=nonsense"),
      await request("/api/admin/guests"),
      await tenantRequest(home.restaurant.slug, `/manage?token=${TOKEN}`),
    ];
    expect(answers.map((a) => a.status)).toEqual([404, 401, 400, 401, 200]);
    // Sent after them, so what they had caused would be here by now.
    await browserError({ name: "Error", message: "failed", path: "/", reference: "BFFFFFFFF" });
    await tracker.waitFor((r) => r.tags.reference === "BFFFFFFFF");
    expect(tracker.reports).toHaveLength(1);
  });

  it("come from a Stripe event that failed", async () => {
    // Our price, and an organisation nobody knows.
    const lost = event("customer.subscription.updated", subscription({ plan: "pro", orgId: randomUUID(), customer: stripeId("cus") }));
    expect((await deliver(lost)).body).toEqual({ received: true, failed: true });
    const received = await tracker.waitFor((r) => r.tags.source === "billing");
    expect(received.tags).toMatchObject({ stripe_event: lost.id, stripe_event_type: "customer.subscription.updated" });
    expect(received.exception.values.at(-1)?.type).toBe("PermanentBillingError");
  });

  it("come from a mail nobody took in time, not from a mailbox that refuses it", async () => {
    const email = uniqueEmail("erika");
    const [guest] = await db
      .insert(schema.guests)
      .values({ restaurantId: home.restaurant.id, firstName: "Erika", lastName: "Muster", email, phone: "0151 2345678" })
      .returning();
    const [reservation] = await db
      .insert(schema.reservations)
      .values({ restaurantId: home.restaurant.id, guestId: guest.id, date: addDaysStr(todayStr(), 3), time: "19:00", partySize: 2, status: "confirmed" })
      .returning();
    // A day ahead: the test server, on the real clock, leaves these rows alone.
    const now = new Date(Date.now() + 86_400_000);
    const queue = (reason: string | null, expiresAt: Date) =>
      db.insert(schema.guestMailOutbox).values({
        restaurantId: home.restaurant.id,
        kind: "reservation.confirmed",
        entityId: reservation.id,
        dedupeKey: randomUUID(),
        reason,
        nextAttemptAt: now,
        expiresAt,
      });

    await queue(null, new Date(now.getTime() + 3_600_000));
    const refused = await drainGuestMail({ now, send: async () => ({ ok: false, permanent: true, unreachable: false, error: `no mailbox ${email}` }) });
    expect(refused.failed).toBe(1);
    await queue("away", new Date(now.getTime() - 1000));
    expect((await drainGuestMail({ now })).failed).toBe(1);

    const received = await tracker.waitFor((r) => r.tags.source === "mail");
    expect(received.tags).toEqual({ source: "mail", mail: "reservation.confirmed", restaurant_id: home.restaurant.id });
    expect(tracker.reports).toHaveLength(1);
    expect(tracker.raw.join()).not.toMatch(/erika|muster|2345678/i);
  });
});

describe("GET /api/health/jobs", () => {
  const health = async () => {
    const res = await cron("/api/health/jobs");
    return { status: res.status, problems: res.json<{ problems: string[] }>().problems };
  };
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);
  const allWell = async () => {
    await db.delete(schema.cronHeartbeats);
    await db
      .insert(schema.cronHeartbeats)
      .values(["push", "reminders", "billing-hourly", "billing-nightly", "prune"].map((job) => ({ job })));
  };
  beforeEach(allWell);

  it("is only for whoever has the secret", async () => {
    expect((await request("/api/health/jobs")).status).toBe(401);
    expect((await request("/api/health/jobs", { bearer: "wrong" })).status).toBe(401);
    // The monitoring's secret reads the state and starts no job.
    expect((await request("/api/health/jobs", { bearer: "test-only-monitor-secret" })).status).toBe(200);
    expect((await request("/api/cron/reminders", { bearer: "test-only-monitor-secret" })).status).toBe(401);
  });

  it("a step that fails stops no other one, and the run counts as failed", async () => {
    const outcome = async (job: "prune" | "reminders") =>
      (await db.select().from(schema.cronHeartbeats).where(eq(schema.cronHeartbeats.job, job)))[0].outcome;
    await without("audit_log", async () => {
      const night = (await cron("/api/cron/events?job=prune")).json<Record<string, unknown>>();
      expect(night).toMatchObject({ auditGuest: null, realtime: expect.any(Number), rateLimits: expect.anything() });
    });
    expect(await outcome("prune")).toBe("failed");

    const restaurantId = home.restaurant.id;
    const [guest] = await db
      .insert(schema.guests)
      .values({ restaurantId, firstName: "Greta", lastName: "Morgen", email: uniqueEmail("morgen"), phone: "" })
      .returning();
    await db.insert(schema.reservations).values({
      restaurantId, guestId: guest.id, date: addDaysStr(todayStr(), 1), time: "00:00", durationMinutes: 90, partySize: 2,
      status: "confirmed", source: "online", createdAt: new Date(Date.now() - 5 * 86_400_000),
    });
    await without("booking_verifications", async () => {
      expect((await cron("/api/cron/reminders")).json()).toMatchObject({ expiredCancelled: null, reminders: 1 });
    });
    expect(await outcome("reminders")).toBe("failed");
    await cron("/api/cron/reminders");
    expect(await outcome("reminders")).toBe("ok");
  });

  it("turns 503 for a late job, and back when it ran", async () => {
    expect(await health()).toEqual({ status: 200, problems: [] });
    await db.update(schema.cronHeartbeats).set({ okAt: minutesAgo(48 * 60) });
    expect(await health()).toEqual({
      status: 503,
      problems: ["job push late", "job reminders late", "job billing-hourly late", "job billing-nightly late", "job prune late"],
    });
    for (const path of ["events?job=push", "reminders", "billing", "billing?job=nightly", "events?job=prune"]) {
      expect((await cron(`/api/cron/${path}`)).status, path).toBe(200);
    }
    expect(await health()).toEqual({ status: 200, problems: [] });
  });

  it("counts a run that failed as none", async () => {
    await db.update(schema.cronHeartbeats).set({ okAt: minutesAgo(60) });
    await withoutRestaurants(async () => {
      expect((await cron("/api/cron/reminders")).status).toBe(500);
    });
    const rows = await db.select().from(schema.cronHeartbeats);
    const reminders = rows.find((r) => r.job === "reminders");
    expect(reminders).toMatchObject({ outcome: "failed" });
    expect(Date.now() - reminders!.finishedAt!.getTime()).toBeLessThan(60_000);
    expect((await health()).problems).toContain("job reminders late");
  });

  it("names a queue that is stuck and one that grows", async () => {
    await db.insert(schema.pushOutbox).values({
      restaurantId: home.restaurant.id,
      kind: "reservation.created",
      payload: {},
      nextAttemptAt: minutesAgo(11),
    });
    await db.insert(schema.restaurantMailOutbox).values(
      Array.from({ length: 100 }, () => ({
        restaurantId: home.restaurant.id,
        kind: "reservation.confirmed",
        dedupeKey: randomUUID(),
        nextAttemptAt: minutesAgo(3),
      })),
    );
    expect(await health()).toEqual({ status: 503, problems: ["queue push stuck", "queue restaurantMail grows"] });
    expect((await cron("/api/cron/events?job=push")).status).toBe(200);
    expect(await health()).toEqual({ status: 200, problems: [] });
  });
});
