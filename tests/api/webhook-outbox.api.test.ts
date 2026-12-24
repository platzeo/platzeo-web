/**
 * Customer webhooks go through an outbox (lib/webhooks.ts, migration 0052).
 *
 * The test server is a production build and refuses loopback targets, so a
 * delivery to a local listener cannot be shown through it. The first part
 * therefore runs the app's own webhook code in this process, against
 * `platzeo_test`, with WEBHOOK_ALLOW_LOOPBACK=1 (honoured because NODE_ENV is
 * not "production" here). The second part goes through the server: a change
 * queues a delivery, the cron drains, and the target checks refuse the
 * loopback address on every attempt.
 */
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The app's database module connects to DATABASE_URL. Fixed here to the test
// database before anything imports it; checked against the helpers below.
vi.hoisted(() => {
  const slot = process.env.PLATZEO_TEST_SLOT;
  process.env.DATABASE_URL = `postgres://platzeo:platzeo@127.0.0.1:54329/platzeo_test${slot && slot !== "0" ? `_${slot}` : ""}`;
  process.env.WEBHOOK_ALLOW_LOOPBACK = "1";
});

import { todayStr } from "@/lib/dates";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { TEST_DATABASE_URL, uniqueEmail } from "../helpers/env";
import { CRON_SECRET } from "../helpers/events";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request } from "../helpers/http";

type Hooks = typeof import("@/lib/webhooks");
type Webhook = typeof schema.webhooks.$inferSelect;
type Seen = { headers: IncomingHttpHeaders; body: string };

let hooks: Hooks;
let home: OwnedRestaurant;
let listener: Server;
let listenerUrl: string;
let answer = 200;
const seen: Seen[] = [];

const MINUTE = 60_000;
const later = (ms: number) => new Date(Date.now() + ms);

async function until<T>(read: () => Promise<T | undefined | null | false> | T | undefined | null | false, what: string): Promise<T> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

async function createHook(overrides: Partial<typeof schema.webhooks.$inferInsert> = {}): Promise<Webhook> {
  const [hook] = await db
    .insert(schema.webhooks)
    .values({
      restaurantId: home.restaurant.id,
      name: "Testempfänger",
      url: listenerUrl,
      secret: "whsec_0123456789abcdef0123456789abcdef0123456789abcdef",
      events: ["reservation.created"],
      ...overrides,
    })
    .returning();
  return hook;
}

const outboxOf = (hookId: string) =>
  db.select().from(schema.webhookOutbox).where(eq(schema.webhookOutbox.webhookId, hookId)).orderBy(asc(schema.webhookOutbox.createdAt));
const deliveriesOf = (hookId: string) =>
  db
    .select()
    .from(schema.webhookDeliveries)
    .where(eq(schema.webhookDeliveries.webhookId, hookId))
    .orderBy(asc(schema.webhookDeliveries.attempt), asc(schema.webhookDeliveries.createdAt));

/** Dispatch one event and wait until its first attempt is written down. */
async function dispatchAndWait(hook: Webhook, data: Record<string, unknown> = { reservation: { id: "r-1" } }) {
  hooks.dispatchWebhook({ restaurantId: home.restaurant.id, event: "reservation.created", data });
  await until(async () => (await deliveriesOf(hook.id)).length >= 1, "the first attempt");
  // The outbox row is settled right after the delivery row is written.
  return until(async () => {
    const [row] = await outboxOf(hook.id);
    return row && (row.status !== "pending" || row.lastError !== null) ? row : null;
  }, "the outbox row");
}

beforeAll(async () => {
  expect(process.env.DATABASE_URL).toBe(TEST_DATABASE_URL);
  await resetDb();
  home = await createOwnedRestaurant();

  listener = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      seen.push({ headers: req.headers, body: Buffer.concat(chunks).toString("utf8") });
      res.writeHead(answer, { "content-type": "text/plain" });
      res.end("ok");
    });
  });
  await new Promise<void>((ok) => listener.listen(0, "127.0.0.1", ok));
  listenerUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}/hook`;

  hooks = await import("@/lib/webhooks");
}, 120_000);

afterAll(async () => {
  await new Promise((ok) => listener.close(ok));
  // The pool of the app's database module, opened by the import above.
  const client = (globalThis as unknown as { dbClient?: { end: (o: { timeout: number }) => Promise<void> } }).dbClient;
  // Forgotten as well: the next file of the run would pick up the closed pool.
  delete (globalThis as { dbClient?: unknown }).dbClient;
  await client?.end({ timeout: 5 });
});

beforeEach(async () => {
  // Every test starts without webhooks; deliveries and outbox rows go with them.
  await db.delete(schema.webhooks);
  seen.length = 0;
  answer = 200;
});

describe("in this process, to a local listener", () => {
  it("sends the first attempt at once and settles the delivery on a 2xx", async () => {
    const hook = await createHook();
    const row = await dispatchAndWait(hook);

    expect(seen).toHaveLength(1);
    expect(row).toMatchObject({ status: "delivered", attempts: 1, body: null, lastError: null });
    expect(seen[0].headers["x-platzeo-delivery"]).toBe(row.id);
    expect(seen[0].headers["x-platzeo-attempt"]).toBe("1");
    expect(JSON.parse(seen[0].body)).toMatchObject({ id: row.id, event: "reservation.created", restaurantId: home.restaurant.id });

    const [delivery] = await deliveriesOf(hook.id);
    expect(delivery).toMatchObject({ success: true, statusCode: 200, attempt: 1, deliveryId: row.id, nextAttemptAt: null });
    expect((await hooks.drainWebhookOutbox({ now: later(48 * 60 * MINUTE) })).rows).toBe(0);
    expect(seen).toHaveLength(1);
  });

  it("keeps a failed delivery and retries it with the same id and the same body", async () => {
    answer = 500;
    const hook = await createHook();
    const row = await dispatchAndWait(hook);

    expect(row).toMatchObject({ status: "pending", attempts: 1, lastError: "HTTP 500" });
    expect(row.body).toBe(seen[0].body);
    // Due in a minute.
    const wait = row.nextAttemptAt.getTime() - Date.now();
    expect(wait).toBeGreaterThan(50_000);
    expect(wait).toBeLessThanOrEqual(60_000);

    // Not due yet: nothing is sent.
    expect((await hooks.drainWebhookOutbox()).rows).toBe(0);
    expect(seen).toHaveLength(1);

    const report = await hooks.drainWebhookOutbox({ now: later(MINUTE + 1000) });
    expect(report).toMatchObject({ rows: 1, retried: 1 });
    expect(seen).toHaveLength(2);
    expect(seen[1].headers["x-platzeo-delivery"]).toBe(row.id);
    expect(seen[1].headers["x-platzeo-attempt"]).toBe("2");
    expect(seen[1].body).toBe(seen[0].body);

    // Each attempt is signed with its own timestamp over the same body.
    for (const attempt of seen) {
      const [, t, v1] = /^t=(\d+),v1=([0-9a-f]+)$/.exec(String(attempt.headers["x-platzeo-signature"])) ?? [];
      expect(attempt.headers["x-platzeo-timestamp"]).toBe(t);
      expect(hooks.verifySignature(hook.secret, Number(t), attempt.body, v1)).toBe(true);
    }

    const log = await deliveriesOf(hook.id);
    expect(log.map((d) => [d.attempt, d.deliveryId, d.error])).toEqual([
      [1, row.id, "HTTP 500"],
      [2, row.id, "HTTP 500"],
    ]);
    expect(log[0].nextAttemptAt).not.toBeNull();
  });

  it("retries from the row alone: a new process knows nothing else", async () => {
    answer = 500;
    const hook = await createHook();
    const row = await dispatchAndWait(hook);

    // A fresh copy of the module is what a restarted server has.
    vi.resetModules();
    const restarted: Hooks = await import("@/lib/webhooks");
    expect(restarted).not.toBe(hooks);

    answer = 200;
    expect(await restarted.drainWebhookOutbox({ now: later(MINUTE + 1000) })).toMatchObject({ rows: 1, delivered: 1 });
    expect(seen).toHaveLength(2);
    expect(seen[1].headers["x-platzeo-delivery"]).toBe(row.id);
    expect((await outboxOf(hook.id))[0]).toMatchObject({ status: "delivered", attempts: 2, body: null });
  });

  it("a delivery of the log is sent again by hand with the same id, before and after the retries end", async () => {
    answer = 500;
    const hook = await createHook({ maxRetries: 1 });
    const row = await dispatchAndWait(hook);
    const logged = async () => (await deliveriesOf(hook.id))[0];

    // A retry is still due: this one takes its place, and it was the last.
    expect(await hooks.resendDelivery(hook, await logged())).toMatchObject({ success: false, statusCode: 500 });
    expect((await outboxOf(hook.id))[0]).toMatchObject({ status: "failed", attempts: 2 });
    const counters = async () => {
      const [h] = await db.select().from(schema.webhooks).where(eq(schema.webhooks.id, hook.id));
      return [h.successCount, h.failureCount];
    };
    expect(await counters()).toEqual([0, 1]);

    // Given up: it still goes out, starts no retries and moves the count.
    expect(await hooks.resendDelivery(hook, await logged())).toMatchObject({ success: false });
    expect(await counters()).toEqual([0, 1]);
    answer = 200;
    expect(await hooks.resendDelivery(hook, await logged())).toMatchObject({ success: true, statusCode: 200 });
    expect(await counters()).toEqual([1, 0]);
    expect((await hooks.drainWebhookOutbox({ now: later(48 * 60 * MINUTE) })).rows).toBe(0);
    expect(seen.map((s) => [s.headers["x-platzeo-delivery"], s.headers["x-platzeo-attempt"], s.body])).toEqual(
      ["1", "2", "3", "4"].map((attempt) => [row.id, attempt, seen[0].body]),
    );
  });

  it("a delivery is not sent by hand while an attempt is running", async () => {
    answer = 500;
    const hook = await createHook();
    await dispatchAndWait(hook);
    const [logged] = await deliveriesOf(hook.id);
    // The retry has been claimed by somebody and has no outcome yet.
    await db
      .update(schema.webhookOutbox)
      .set({ attempts: 2, nextAttemptAt: later(2 * MINUTE) })
      .where(eq(schema.webhookOutbox.webhookId, hook.id));
    expect(await hooks.resendDelivery(hook, logged)).toBe("running");
    expect(seen).toHaveLength(1);
    // Its lease ran out: whoever had it is gone.
    await db.update(schema.webhookOutbox).set({ nextAttemptAt: later(-1000) }).where(eq(schema.webhookOutbox.webhookId, hook.id));
    expect(await hooks.resendDelivery(hook, logged)).toMatchObject({ statusCode: 500 });
  });

  it("no webhook fills a batch while others wait", async () => {
    const [busy, other] = [await createHook({ name: "viel" }), await createHook({ name: "wenig", url: `${listenerUrl}?wenig` })];
    const row = (hook: Webhook, i: number) => ({ webhookId: hook.id, event: "guest.created", body: `{"n":"${hook.name}"}`, nextAttemptAt: later(-MINUTE + i) });
    await db.insert(schema.webhookOutbox).values([...Array.from({ length: 12 }, (_, i) => row(busy, i)), row(other, 1000)]);
    expect(await hooks.drainWebhookOutbox()).toMatchObject({ rows: 13, delivered: 13 });
    // The first ten are one batch. The other one was due last.
    expect(seen.slice(0, 10).filter((s) => s.body.includes("wenig"))).toHaveLength(1);
  });

  it("gives up after the webhook's number of retries and says so in the log", async () => {
    answer = 500;
    const hook = await createHook({ maxRetries: 2 });
    await dispatchAndWait(hook);

    // 1 min after the first attempt, 5 min after the second.
    expect(await hooks.drainWebhookOutbox({ now: later(2 * MINUTE) })).toMatchObject({ rows: 1, retried: 1 });
    const [waiting] = await outboxOf(hook.id);
    expect(waiting.nextAttemptAt.getTime() - Date.now()).toBeGreaterThan(6 * MINUTE);
    expect((await hooks.drainWebhookOutbox({ now: later(5 * MINUTE) })).rows).toBe(0);
    expect(await hooks.drainWebhookOutbox({ now: later(8 * MINUTE) })).toMatchObject({ rows: 1, failed: 1 });

    expect(seen).toHaveLength(3);
    expect(new Set(seen.map((s) => s.headers["x-platzeo-delivery"])).size).toBe(1);
    const [row] = await outboxOf(hook.id);
    expect(row).toMatchObject({ status: "failed", attempts: 3, body: null, lastError: "HTTP 500" });
    const log = await deliveriesOf(hook.id);
    expect(log.map((d) => d.error)).toEqual(["HTTP 500", "HTTP 500", "HTTP 500; gave up after 3 attempts"]);
    expect(log[2].nextAttemptAt).toBeNull();

    // Over: no drain ever sends it again.
    expect((await hooks.drainWebhookOutbox({ now: later(30 * 24 * 60 * MINUTE) })).rows).toBe(0);
    expect(seen).toHaveLength(3);
    expect((await db.select().from(schema.webhooks).where(eq(schema.webhooks.id, hook.id)))[0]).toMatchObject({
      // One event that did not arrive, however many attempts it took (V2M-2).
      failureCount: 1,
      successCount: 0,
      lastError: "HTTP 500",
    });
  });

  it("counts an event once, by how it ended, not its attempts (V2M-2)", async () => {
    const counters = async (id: string) => {
      const [row] = await db.select().from(schema.webhooks).where(eq(schema.webhooks.id, id));
      return { ok: row.successCount, failed: row.failureCount };
    };
    answer = 500;
    const hook = await createHook({ maxRetries: 3 });
    await dispatchAndWait(hook);
    // Waiting for its retry: nothing is counted yet.
    expect(await counters(hook.id)).toEqual({ ok: 0, failed: 0 });
    expect(await hooks.drainWebhookOutbox({ now: later(2 * MINUTE) })).toMatchObject({ retried: 1 });
    expect(await counters(hook.id)).toEqual({ ok: 0, failed: 0 });
    answer = 200;
    expect(await hooks.drainWebhookOutbox({ now: later(8 * MINUTE) })).toMatchObject({ delivered: 1 });
    // Three attempts, one event, delivered.
    expect(await deliveriesOf(hook.id)).toHaveLength(3);
    expect(await counters(hook.id)).toEqual({ ok: 1, failed: 0 });
  });

  it("makes one attempt when retries are switched off", async () => {
    answer = 503;
    const hook = await createHook({ retryEnabled: false });
    const row = await dispatchAndWait(hook);

    expect(row).toMatchObject({ status: "failed", attempts: 1 });
    expect((await deliveriesOf(hook.id)).map((d) => d.error)).toEqual(["HTTP 503; no retry (retries are switched off)"]);
    expect((await hooks.drainWebhookOutbox({ now: later(60 * MINUTE) })).rows).toBe(0);
    expect(seen).toHaveLength(1);
  });

  it("never makes more than eleven attempts, whatever the row says", async () => {
    answer = 500;
    const hook = await createHook({ maxRetries: 200 });
    await dispatchAndWait(hook);
    await db.update(schema.webhookOutbox).set({ attempts: 10, nextAttemptAt: new Date() }).where(eq(schema.webhookOutbox.webhookId, hook.id));

    expect(await hooks.drainWebhookOutbox({ now: later(1000) })).toMatchObject({ rows: 1, failed: 1 });
    expect((await deliveriesOf(hook.id)).at(-1)?.error).toBe("HTTP 500; gave up after 11 attempts");
  });

  it("sends an attempt once when two drains run at the same time", async () => {
    answer = 500;
    const hook = await createHook();
    await dispatchAndWait(hook);

    const now = later(MINUTE + 1000);
    const reports = await Promise.all([hooks.drainWebhookOutbox({ now }), hooks.drainWebhookOutbox({ now }), hooks.drainWebhookOutbox({ now })]);
    expect(reports.reduce((sum, r) => sum + r.rows, 0)).toBe(1);
    expect(seen).toHaveLength(2);
  });

  it("makes an attempt again when the process that held it died", async () => {
    const hook = await createHook();
    // What dispatch leaves behind while the first request is under way.
    const [row] = await db
      .insert(schema.webhookOutbox)
      .values({
        webhookId: hook.id,
        event: "reservation.created",
        body: JSON.stringify({ id: "set-below", event: "reservation.created" }),
        attempts: 1,
        nextAttemptAt: later(2 * MINUTE),
      })
      .returning();

    // The lease still holds.
    expect((await hooks.drainWebhookOutbox({ now: later(MINUTE) })).rows).toBe(0);
    expect(seen).toHaveLength(0);

    expect(await hooks.drainWebhookOutbox({ now: later(2 * MINUTE + 1000) })).toMatchObject({ rows: 1, delivered: 1 });
    expect(seen).toHaveLength(1);
    expect(seen[0].headers["x-platzeo-delivery"]).toBe(row.id);
    expect(seen[0].headers["x-platzeo-attempt"]).toBe("2");
  });

  it("checks the target again on every attempt", async () => {
    answer = 500;
    const hook = await createHook();
    await dispatchAndWait(hook);

    // The address is private by now: nothing is sent, the attempt is logged.
    await db.update(schema.webhooks).set({ url: "https://10.0.0.5/hook" }).where(eq(schema.webhooks.id, hook.id));
    expect(await hooks.drainWebhookOutbox({ now: later(2 * MINUTE) })).toMatchObject({ rows: 1, retried: 1 });
    expect(seen).toHaveLength(1);
    expect((await deliveriesOf(hook.id))[1]).toMatchObject({ attempt: 2, statusCode: null, error: "private_ip" });

    // Back at the listener, but in a production environment the development
    // allowance for loopback does not exist.
    await db.update(schema.webhooks).set({ url: listenerUrl }).where(eq(schema.webhooks.id, hook.id));
    vi.stubEnv("NODE_ENV", "production");
    try {
      expect(await hooks.drainWebhookOutbox({ now: later(10 * MINUTE) })).toMatchObject({ rows: 1, retried: 1 });
    } finally {
      vi.unstubAllEnvs();
    }
    expect(seen).toHaveLength(1);
    expect((await deliveriesOf(hook.id))[2]).toMatchObject({ attempt: 3, statusCode: null, error: "private_ip" });

    // The corrected URL applies to what is still waiting.
    answer = 200;
    expect(await hooks.drainWebhookOutbox({ now: later(60 * MINUTE) })).toMatchObject({ rows: 1, delivered: 1 });
    expect(seen).toHaveLength(2);
    expect(seen[1].headers["x-platzeo-attempt"]).toBe("4");
  });

  it("does not follow a redirect on a retry", async () => {
    answer = 302;
    const hook = await createHook();
    const row = await dispatchAndWait(hook);
    expect(row).toMatchObject({ status: "pending", lastError: "HTTP 302" });
    await hooks.drainWebhookOutbox({ now: later(2 * MINUTE) });
    expect(seen).toHaveLength(2);
    expect((await deliveriesOf(hook.id)).map((d) => d.statusCode)).toEqual([302, 302]);
  });

  it("ends a waiting delivery unsent when the webhook was switched off", async () => {
    answer = 500;
    const hook = await createHook();
    await dispatchAndWait(hook);
    await db.update(schema.webhooks).set({ active: false }).where(eq(schema.webhooks.id, hook.id));

    expect(await hooks.drainWebhookOutbox({ now: later(2 * MINUTE) })).toMatchObject({ rows: 1, cancelled: 1 });
    expect(seen).toHaveLength(1);
    expect((await outboxOf(hook.id))[0]).toMatchObject({ status: "cancelled", body: null });
    expect((await deliveriesOf(hook.id)).at(-1)).toMatchObject({
      success: false,
      statusCode: null,
      error: "not sent: the webhook is switched off",
      nextAttemptAt: null,
    });
  });

  it("gives up a delivery that is older than two days without sending it", async () => {
    answer = 500;
    const hook = await createHook({ maxRetries: 10 });
    await dispatchAndWait(hook);

    expect(await hooks.drainWebhookOutbox({ now: later(49 * 60 * MINUTE) })).toMatchObject({ rows: 1, failed: 1 });
    expect(seen).toHaveLength(1);
    expect((await outboxOf(hook.id))[0].status).toBe("failed");
    expect((await deliveriesOf(hook.id)).at(-1)?.error).toBe("not sent: gave up, the event is older than 48 hours");
  });

  it("follows the schedule 1 min, 5 min, 30 min, 2 h, then 6 h", () => {
    expect([1, 2, 3, 4, 5, 6, 10].map((n) => hooks.webhookRetryDelayMs(n) / MINUTE)).toEqual([1, 5, 30, 120, 360, 360, 360]);
  });

  it("prunes settled outbox rows after 7 days and the delivery log after 30", async () => {
    const hook = await createHook();
    const day = 86_400_000;
    const ago = (days: number) => new Date(Date.now() - days * day);
    await db.insert(schema.webhookOutbox).values([
      { webhookId: hook.id, event: "reservation.created", status: "delivered", createdAt: ago(8) },
      { webhookId: hook.id, event: "reservation.created", status: "failed", createdAt: ago(6) },
      // Still waiting: never pruned.
      { webhookId: hook.id, event: "reservation.created", status: "pending", body: "{}", createdAt: ago(8), nextAttemptAt: later(day) },
    ]);
    await db.insert(schema.webhookDeliveries).values([
      { webhookId: hook.id, event: "reservation.created", createdAt: ago(31) },
      { webhookId: hook.id, event: "reservation.created", createdAt: ago(29) },
    ]);

    expect(await hooks.pruneWebhooks()).toEqual({ webhookOutbox: 1, webhookDeliveries: 1 });
    expect((await outboxOf(hook.id)).map((r) => r.status).sort()).toEqual(["failed", "pending"]);
    expect(await deliveriesOf(hook.id)).toHaveLength(1);
    expect(await hooks.pruneWebhooks()).toEqual({ webhookOutbox: 0, webhookDeliveries: 0 });
  });
});

describe("through the server (production build)", () => {
  const cron = (job: string) => request(`/api/cron/events?job=${job}`, { headers: { Authorization: `Bearer ${CRON_SECRET}` } });

  it("queues a delivery for a change and refuses the loopback target on every attempt", async () => {
    const hook = await createHook();
    const jar = await login(home.owner.email, home.owner.password);
    const created = await request("/api/admin/reservations", {
      method: "POST",
      jar,
      json: {
        guestFirstName: "Wanda",
        guestLastName: "Webhook",
        guestEmail: uniqueEmail("webhook-guest"),
        date: todayStr(),
        time: "18:00",
        partySize: 2,
        source: "phone",
        notifyGuest: false,
      },
    });
    expect(created.status, created.body).toBe(201);

    // The first attempt was made by the server right away: refused, no request.
    const first = await until(async () => (await deliveriesOf(hook.id))[0], "the server's first attempt");
    expect(first).toMatchObject({ attempt: 1, success: false, statusCode: null, error: "private_ip" });
    const row = await until(async () => {
      const [r] = await outboxOf(hook.id);
      return r?.lastError ? r : null;
    }, "the outbox row");
    expect(row).toMatchObject({ status: "pending", attempts: 1, lastError: "private_ip" });
    expect(first.deliveryId).toBe(row.id);
    expect(JSON.parse(row.body ?? "{}")).toMatchObject({ id: row.id, event: "reservation.created" });

    // The cron is the net: once the retry is due it makes the next attempt.
    expect((await cron("push")).json<{ webhooks: { rows: number } }>().webhooks.rows).toBe(0);
    await db.update(schema.webhookOutbox).set({ nextAttemptAt: new Date(Date.now() - 1000) }).where(eq(schema.webhookOutbox.id, row.id));
    const drained = await cron("push");
    expect(drained.status, drained.body).toBe(200);
    expect(drained.json<{ webhooks: Record<string, number> }>().webhooks).toMatchObject({ rows: 1, retried: 1 });

    const log = await deliveriesOf(hook.id);
    expect(log.map((d) => [d.attempt, d.deliveryId, d.error])).toEqual([
      [1, row.id, "private_ip"],
      [2, row.id, "private_ip"],
    ]);
    expect(seen).toHaveLength(0);
  });

  it("prunes the outbox and the delivery log in the nightly job", async () => {
    const hook = await createHook();
    const old = new Date(Date.now() - 40 * 86_400_000);
    await db.insert(schema.webhookOutbox).values({ webhookId: hook.id, event: "reservation.created", status: "failed", createdAt: old });
    await db.insert(schema.webhookDeliveries).values({ webhookId: hook.id, event: "reservation.created", createdAt: old });

    const res = await cron("prune");
    expect(res.status, res.body).toBe(200);
    expect(res.json<Record<string, number>>()).toMatchObject({ webhookOutbox: 1, webhookDeliveries: 1 });
    expect(await outboxOf(hook.id)).toHaveLength(0);
    expect(await deliveriesOf(hook.id)).toHaveLength(0);
  });
});
