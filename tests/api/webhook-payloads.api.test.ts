/**
 * What a webhook receiver really gets (findings MA-07, MA-15, LF-03, VO-01):
 * the body of every event type built from real rows, the order of the events
 * of one action, the test delivery, and that nothing of a deleted guest is
 * sent or kept.
 *
 * As in webhook-outbox.api.test.ts the app's own webhook code runs in this
 * process against `platzeo_test`, with WEBHOOK_ALLOW_LOOPBACK=1, and delivers
 * to a listener on 127.0.0.1: the test server is a production build and
 * refuses loopback targets. Nothing leaves the machine.
 */
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  const slot = process.env.PLATZEO_TEST_SLOT;
  process.env.DATABASE_URL = `postgres://platzeo:platzeo@127.0.0.1:54329/platzeo_test${slot && slot !== "0" ? `_${slot}` : ""}`;
  process.env.WEBHOOK_ALLOW_LOOPBACK = "1";
});

import { addDaysStr, todayStr } from "@/lib/dates";
import { WEBHOOK_EVENTS, WEBHOOK_FIELDS, type WebhookEvent } from "@/lib/webhook-payloads";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { TEST_DATABASE_URL, uniqueEmail } from "../helpers/env";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request } from "../helpers/http";
import { createOrganisation } from "../helpers/roles";

type Hooks = typeof import("@/lib/webhooks");
type Seen = { headers: IncomingHttpHeaders; body: string; json: Record<string, unknown> };

let hooks: Hooks;
let home: OwnedRestaurant;
let listener: Server;
let listenerUrl: string;
let answer = 200;
const seen: Seen[] = [];

async function until<T>(read: () => Promise<T | undefined | null | false>, what: string): Promise<T> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

async function createHook(events: readonly string[] = WEBHOOK_EVENTS, overrides: Partial<typeof schema.webhooks.$inferInsert> = {}) {
  const [hook] = await db
    .insert(schema.webhooks)
    .values({
      restaurantId: home.restaurant.id,
      name: "Testempfänger",
      url: listenerUrl,
      secret: "whsec_0123456789abcdef0123456789abcdef0123456789abcdef",
      events: [...events],
      ...overrides,
    })
    .returning();
  return hook;
}

/** Wait until `count` requests arrived and nothing is being sent any more. */
async function received(count: number): Promise<Seen[]> {
  await until(async () => seen.length >= count, `${count} deliveries`);
  await new Promise((r) => setTimeout(r, 150));
  return [...seen];
}

const INTERNAL = /qrToken|appleSerialNumber|googleObjectId|adminNotes|accountId|noShowCount|reminderSentAt|INTERN|QR-SECRET/;

let guest: typeof schema.guests.$inferSelect;
let reservation: typeof schema.reservations.$inferSelect;
let card: typeof schema.loyaltyCards.$inferSelect;

beforeAll(async () => {
  expect(process.env.DATABASE_URL).toBe(TEST_DATABASE_URL);
  await resetDb();
  const org = await createOrganisation("Webhook GmbH");
  home = await createOwnedRestaurant({ orgId: org.id });

  listener = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      seen.push({ headers: req.headers, body, json: JSON.parse(body) as Record<string, unknown> });
      res.writeHead(answer, { "content-type": "text/plain" });
      res.end("ok");
    });
  });
  await new Promise<void>((ok) => listener.listen(0, "127.0.0.1", ok));
  listenerUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}/hook`;

  [guest] = await db
    .insert(schema.guests)
    .values({
      restaurantId: home.restaurant.id,
      firstName: "Wanda",
      lastName: "Webhookgast",
      email: uniqueEmail("wanda"),
      phone: "+49 170 5550101",
      notes: "INTERN: zahlt immer bar",
      marketingConsent: true,
      noShowCount: 2,
    })
    .returning();
  [reservation] = await db
    .insert(schema.reservations)
    .values({
      restaurantId: home.restaurant.id,
      guestId: guest.id,
      tableId: home.tables[1].id,
      combinedTableIds: [home.tables[2].id],
      date: addDaysStr(todayStr(), 3),
      time: "19:30",
      partySize: 4,
      durationMinutes: 120,
      status: "confirmed",
      occasion: "Jubiläum",
      notes: "Bitte am Fenster",
      customFields: [{ id: "f1", label: "Hochstuhl", value: "Ja" }],
      source: "online",
      reminderSentAt: new Date(),
    })
    .returning();
  const [program] = await db
    .insert(schema.loyaltyPrograms)
    .values({ restaurantId: home.restaurant.id, slug: Math.random().toString(36).slice(2, 10), active: true })
    .returning();
  [card] = await db
    .insert(schema.loyaltyCards)
    .values({
      programId: program.id,
      guestId: guest.id,
      cardNumber: `PLZ-${Date.now()}`.slice(0, 24),
      qrToken: `QR-SECRET-${Date.now()}`,
      stampCount: 3,
      appleSerialNumber: "QR-SECRET-apple",
      googleObjectId: "QR-SECRET-google",
      adminNotes: "INTERN",
    })
    .returning();

  // The app keeps its connection pool on globalThis, and every test file of
  // a run shares one process: a pool an earlier file closed must not be
  // picked up here.
  delete (globalThis as { dbClient?: unknown }).dbClient;
  hooks = await import("@/lib/webhooks");
}, 120_000);

afterAll(async () => {
  await new Promise((ok) => listener.close(ok));
  const client = (globalThis as unknown as { dbClient?: { end: (o: { timeout: number }) => Promise<void> } }).dbClient;
  delete (globalThis as { dbClient?: unknown }).dbClient;
  await client?.end({ timeout: 5 });
});

beforeEach(async () => {
  await db.delete(schema.webhooks);
  seen.length = 0;
  answer = 200;
});

function rawFor(event: WebhookEvent): Record<string, unknown> {
  if (event.startsWith("reservation.")) return { reservation };
  if (event.startsWith("guest.")) return { guest };
  if (event.startsWith("event_signup.")) {
    return { signup: { ...guest, notes: null, partySize: 2, status: "confirmed" }, event: { id: "e-1", title: "Weinprobe", description: "INTERN" } };
  }
  if (event.startsWith("resource_booking.")) {
    return { booking: { id: "b-1", partySize: 2, status: "confirmed", guestId: guest.id }, resource: { id: "r-1", name: "Dart" }, guest };
  }
  if (event.startsWith("waitlist.")) {
    return { entry: { ...guest, date: reservation.date, timeFrom: "19:00:00", timeTo: "20:00:00", partySize: 4, status: "offered" }, reservation };
  }
  if (event.startsWith("voucher.")) {
    const voucher = { id: "v-1", code: "INTERN", oldCodes: ["INTERN"], value: 10000, soldBy: "online", validUntil: "2029-12-31", buyerEmail: "INTERN", recipientName: "INTERN", message: "INTERN" };
    return { voucher, balance: 3650, amount: 6350 };
  }
  if (event.startsWith("payment.")) {
    return { payment: { id: "p-1", kind: "card", status: "paid", subjectType: "reservation", subjectId: reservation.id, amount: 4000, paid: 4000, refunded: 0, currency: "eur", stripeCustomerId: "INTERN" }, amount: 4000, guest };
  }
  return { card, delta: 1, reward: { id: "5a4b6c7d-0000-4000-8000-000000000001", title: "Espresso" } };
}

describe("what the receiver gets", () => {
  it("every event type: the documented fields from real rows, version 2, and nothing internal", async () => {
    await createHook();
    for (const event of WEBHOOK_EVENTS) {
      seen.length = 0;
      hooks.dispatchWebhook({ restaurantId: home.restaurant.id, event, data: rawFor(event) });
      // A reservation that is created confirmed sends its status event too.
      const got = await received(event === "reservation.created" ? 2 : 1);
      const delivery = got.find((s) => s.json.event === event)!;
      expect(delivery, event).toBeDefined();
      expect(Object.keys(delivery.json), event).toEqual(["id", "event", "version", "timestamp", "restaurantId", "data"]);
      expect(delivery.json).toMatchObject({ version: 2, restaurantId: home.restaurant.id });
      expect(delivery.headers["x-platzeo-payload-version"]).toBe("2");
      expect(delivery.headers["x-platzeo-test"]).toBeUndefined();
      expect(delivery.body, `${event} leaks an internal field`).not.toMatch(INTERNAL);

      const data = delivery.json.data as Record<string, Record<string, unknown>>;
      if (event.startsWith("reservation.")) {
        expect(Object.keys(data.reservation), event).toEqual(Object.keys(WEBHOOK_FIELDS.reservation));
        expect(data.reservation).toMatchObject({
          id: reservation.id,
          time: "19:30",
          partySize: 4,
          tables: [
            { id: home.tables[1].id, name: "T2" },
            { id: home.tables[2].id, name: "T3" },
          ],
          notes: "Bitte am Fenster",
          customFields: [{ label: "Hochstuhl", value: "Ja" }],
        });
        // The call site passed no guest: the dispatcher read it.
        expect(data.guest, event).toEqual({
          id: guest.id,
          firstName: "Wanda",
          lastName: "Webhookgast",
          email: guest.email,
          phone: "+49 170 5550101",
        });
      } else if (event.startsWith("waitlist.")) {
        expect(Object.keys(data.entry), event).toEqual(Object.keys(WEBHOOK_FIELDS.entry));
        expect(data.reservation).toMatchObject({ id: reservation.id, tables: [{ name: "T2" }, { name: "T3" }] });
      } else if (event.startsWith("guest.")) {
        expect(data.guest).toMatchObject({ id: guest.id, marketingConsent: true });
        expect(Object.keys(data.guest)).toEqual([...Object.keys(WEBHOOK_FIELDS.guest), ...Object.keys(WEBHOOK_FIELDS.guestProfile)]);
      } else if (event.startsWith("event_signup.")) {
        expect(Object.keys(data.signup), event).toEqual(Object.keys(WEBHOOK_FIELDS.signup));
        expect(Object.keys(data.event), event).toEqual(Object.keys(WEBHOOK_FIELDS.event));
        expect(data.guest, event).toEqual({ firstName: "Wanda", lastName: "Webhookgast", email: guest.email, phone: "+49 170 5550101" });
      } else if (event.startsWith("resource_booking.")) {
        expect(Object.keys(data.booking), event).toEqual(Object.keys(WEBHOOK_FIELDS.booking));
        expect(data.resource, event).toEqual({ id: "r-1", name: "Dart" });
        expect(data.guest.id, event).toBe(guest.id);
      } else if (event.startsWith("payment.")) {
        expect(Object.keys(data.payment), event).toEqual(Object.keys(WEBHOOK_FIELDS.payment));
        expect(data).toMatchObject({ amount: 4000, payment: { reservationId: reservation.id }, guest: { id: guest.id } });
      } else if (event.startsWith("voucher.")) {
        expect(Object.keys(data.voucher), event).toEqual(Object.keys(WEBHOOK_FIELDS.voucher));
        expect(data).toMatchObject({ amount: 6350, voucher: { id: "v-1", value: 10000, balance: 3650 } });
      } else {
        expect(Object.keys(data.card), event).toEqual(Object.keys(WEBHOOK_FIELDS.card));
        expect(data.card).toMatchObject({ id: card.id, cardNumber: card.cardNumber, guestId: guest.id, stamps: 3 });
      }
    }
    // The delivery log holds the same bodies: nothing internal there either.
    const logged = await db.select({ body: schema.webhookDeliveries.requestBody }).from(schema.webhookDeliveries);
    expect(logged.length).toBeGreaterThanOrEqual(WEBHOOK_EVENTS.length);
    for (const row of logged) expect(row.body ?? "").not.toMatch(INTERNAL);
  });

  it("the raw format sends the same data without the envelope, with the version in the header", async () => {
    await createHook(["guest.updated"], { payloadTemplate: "raw" });
    hooks.dispatchWebhook({ restaurantId: home.restaurant.id, event: "guest.updated", data: { guest } });
    const [delivery] = await received(1);
    expect(Object.keys(delivery.json)).toEqual(["guest"]);
    expect(delivery.headers["x-platzeo-payload-version"]).toBe("2");
    expect(delivery.body).not.toMatch(INTERNAL);
  });

  it("a status change is one event, and the events of one action arrive in a fixed order", async () => {
    await createHook();
    const seated = { ...reservation, status: "seated" as const };
    // As the admin route dispatches a status change.
    hooks.dispatchWebhook({ restaurantId: home.restaurant.id, event: "reservation.updated", data: { reservation: seated } });
    hooks.dispatchWebhook({ restaurantId: home.restaurant.id, event: "reservation.seated", data: { reservation: seated } });
    expect((await received(1)).map((s) => s.json.event)).toEqual(["reservation.seated"]);

    // As the booking page dispatches a new booking that is confirmed at once,
    // here deliberately in the wrong order.
    seen.length = 0;
    hooks.dispatchWebhook({ restaurantId: home.restaurant.id, event: "reservation.confirmed", data: { reservation, guest } });
    hooks.dispatchWebhook({ restaurantId: home.restaurant.id, event: "reservation.created", data: { reservation, guest } });
    hooks.dispatchWebhook({ restaurantId: home.restaurant.id, event: "guest.created", data: { guest } });
    expect((await received(3)).map((s) => s.json.event)).toEqual([
      "guest.created",
      "reservation.created",
      "reservation.confirmed",
    ]);

    // A change of the time alone stays reservation.updated.
    seen.length = 0;
    hooks.dispatchWebhook({ restaurantId: home.restaurant.id, event: "reservation.updated", data: { reservation } });
    expect((await received(1)).map((s) => s.json.event)).toEqual(["reservation.updated"]);
  });

  it("a webhook gets only the events it listens to, and a status event without having asked for updated", async () => {
    await createHook(["reservation.cancelled"]);
    const cancelled = { ...reservation, status: "cancelled" as const };
    hooks.dispatchWebhook({ restaurantId: home.restaurant.id, event: "reservation.cancelled", data: { reservation: cancelled, source: "guest_self_service" } });
    hooks.dispatchWebhook({ restaurantId: home.restaurant.id, event: "reservation.updated", data: { reservation: cancelled } });
    hooks.dispatchWebhook({ restaurantId: home.restaurant.id, event: "guest.updated", data: { guest } });
    const got = await received(1);
    expect(got.map((s) => s.json.event)).toEqual(["reservation.cancelled"]);
    expect(got[0].json.data).toMatchObject({ cancelledBy: "guest", reservation: { status: "cancelled" } });
  });
});

describe("the test delivery", () => {
  it("is a sample of an event the webhook listens to, marked as a test, and logged as one", async () => {
    const hook = await createHook(["guest.updated", "loyalty.stamp.added"]);
    const result = await hooks.deliverTest(hook);
    expect(result).toMatchObject({ success: true, statusCode: 200, event: "guest.updated", error: null });

    const [delivery] = await received(1);
    expect(delivery.headers["x-platzeo-event"]).toBe("guest.updated");
    expect(delivery.headers["x-platzeo-test"]).toBe("true");
    expect(delivery.json).toMatchObject({ event: "guest.updated", version: 2, test: true });
    const data = delivery.json.data as { guest: Record<string, unknown> };
    expect(Object.keys(data.guest)).toEqual([...Object.keys(WEBHOOK_FIELDS.guest), ...Object.keys(WEBHOOK_FIELDS.guestProfile)]);
    // Made-up data, not a guest of this restaurant.
    expect(delivery.body).not.toContain(guest.id);

    const [row] = await db.select().from(schema.webhookDeliveries).where(eq(schema.webhookDeliveries.webhookId, hook.id));
    expect(row).toMatchObject({ test: true, success: true, error: null, event: "guest.updated", attempt: 1 });
    expect(row.deliveryId).toBe(delivery.json.id);
    expect(delivery.headers["x-platzeo-delivery"]).toBe(row.deliveryId);

    // A named event wins; a failed test says why without "[TEST]" in the text.
    answer = 500;
    const failed = await hooks.deliverTest(hook, "loyalty.stamp.added");
    expect(failed).toMatchObject({ success: false, statusCode: 500, event: "loyalty.stamp.added", error: "HTTP 500" });
    const rows = await db
      .select()
      .from(schema.webhookDeliveries)
      .where(eq(schema.webhookDeliveries.webhookId, hook.id))
      .orderBy(asc(schema.webhookDeliveries.createdAt));
    expect(rows[1]).toMatchObject({ test: true, success: false, error: "HTTP 500" });
    // Never queued, never retried.
    expect(await db.select().from(schema.webhookOutbox).where(eq(schema.webhookOutbox.webhookId, hook.id))).toEqual([]);
    // And never counted: the figures on the card are events (V2M-2).
    const [counted] = await db.select().from(schema.webhooks).where(eq(schema.webhooks.id, hook.id));
    expect(counted).toMatchObject({ successCount: 0, failureCount: 0 });
  });

  it("says so in the body of the raw format too, next to the data (V2M-2)", async () => {
    const hook = await createHook(["guest.updated"], { payloadTemplate: "raw" });
    await hooks.deliverTest(hook);
    const [delivery] = await received(1);
    expect(delivery.headers["x-platzeo-test"]).toBe("true");
    expect(Object.keys(delivery.json)).toEqual(["guest", "test"]);
    expect(delivery.json.test).toBe(true);
  });
});

describe("a guest who is deleted", () => {
  it("is in no delivery that still waits and in no stored body afterwards, and nothing more is sent", async () => {
    // A guest with a reservation, and a receiver that is down: the deliveries wait for a retry.
    const [leaving] = await db
      .insert(schema.guests)
      .values({
        restaurantId: home.restaurant.id,
        firstName: "Greta",
        lastName: "Gehtwieder",
        email: uniqueEmail("greta"),
        phone: "+49 170 5550199",
        notes: "Stammgast",
      })
      .returning();
    const [visit] = await db
      .insert(schema.reservations)
      .values({
        restaurantId: home.restaurant.id,
        guestId: leaving.id,
        date: addDaysStr(todayStr(), -40),
        time: "18:00",
        partySize: 2,
        status: "completed",
        notes: "Allergie: Nüsse",
        source: "phone",
      })
      .returning();
    const hook = await createHook();
    answer = 500;
    hooks.dispatchWebhook({ restaurantId: home.restaurant.id, event: "guest.created", data: { guest: leaving } });
    hooks.dispatchWebhook({ restaurantId: home.restaurant.id, event: "reservation.updated", data: { reservation: visit } });
    await received(2);
    await until(async () => {
      const rows = await db.select().from(schema.webhookOutbox).where(eq(schema.webhookOutbox.webhookId, hook.id));
      return rows.length === 2 && rows.every((r) => r.status === "pending" && r.lastError !== null);
    }, "two deliveries waiting for a retry");
    const names = (text: string | null) => /Gehtwieder|Greta|5550199|Stammgast|Nüsse/.test(text ?? "") || (text ?? "").includes(leaving.email);
    const before = await db.select().from(schema.webhookOutbox).where(eq(schema.webhookOutbox.webhookId, hook.id));
    expect(before.every((r) => names(r.body))).toBe(true);

    // The owner deletes the guest in the admin (the test server, same database).
    const owner = await login(home.owner.email, home.owner.password);
    const deleted = await request(`/api/admin/guests/${leaving.id}`, { method: "DELETE", jar: owner });
    expect(deleted.status, deleted.body).toBe(200);

    expect(await db.select().from(schema.webhookOutbox).where(eq(schema.webhookOutbox.webhookId, hook.id))).toEqual([]);
    const logged = await db.select().from(schema.webhookDeliveries).where(eq(schema.webhookDeliveries.webhookId, hook.id));
    expect(logged.some((r) => names(r.requestBody) || names(r.responseBody))).toBe(false);

    // The retries come due: nothing is left to send.
    seen.length = 0;
    answer = 200;
    const drained = await hooks.drainWebhookOutbox({ now: new Date(Date.now() + 3 * 3600_000) });
    expect(drained.rows).toBe(0);
    await new Promise((r) => setTimeout(r, 200));
    expect(seen).toEqual([]);
    const after = await db.select().from(schema.webhookDeliveries).where(eq(schema.webhookDeliveries.webhookId, hook.id));
    expect(after.some((r) => names(r.requestBody))).toBe(false);
  });
});
