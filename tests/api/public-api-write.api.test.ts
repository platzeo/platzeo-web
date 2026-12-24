/**
 * Reservations, guests and webhooks through the public API: the permission
 * of each call, nothing of another restaurant, one booking per
 * Idempotency-Key, a change on an old revision, a full slot.
 */
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import {
  v1ChangedReservation,
  v1CreatedReservation,
  v1CreatedWebhook,
  v1GuestList,
  v1ReservationList,
  type V1Reservation,
} from "@/lib/api-v1-schemas";
import { V1_ENDPOINTS } from "@/lib/api-v1-openapi";
import { addDaysStr, todayStr } from "@/lib/dates";
import { apiKeyRequest, login } from "../helpers/auth";
import { db, resetDb, schema, sql } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createApiKey, createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type TestResponse } from "../helpers/http";
import { waitForMail } from "../helpers/mailpit";

const ALL = ["api.reservations.read", "api.reservations.write", "api.guests.read", "api.webhooks.manage"];
const R = "/api/v1/reservations";

let home: OwnedRestaurant;
let other: OwnedRestaurant;
let key: string;
let foreignKey: string;
let dayOffset = 2;

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant();
  other = await createOwnedRestaurant();
  key = await createApiKey(home.owner.user.id, home.restaurant.id, ALL);
  foreignKey = await createApiKey(other.owner.user.id, other.restaurant.id, ALL);
});

/** A day no other test here books on. */
const freshDay = () => addDaysStr(todayStr(), dayOffset++);

const booking = (over: Record<string, unknown> = {}) => ({
  date: freshDay(),
  time: "19:00",
  partySize: 2,
  guest: { firstName: "Greta", lastName: "Gast", email: uniqueEmail("api"), phone: "+49 30 1234567" },
  ...over,
});
const send = (method: string, path: string, json?: unknown, headers?: Record<string, string>, as = key) =>
  apiKeyRequest(as, path, { method, json, headers });

async function create(over: Record<string, unknown> = {}, headers?: Record<string, string>) {
  const res = await send("POST", R, booking(over), headers);
  expect(res.status, res.body).toBe(201);
  return v1CreatedReservation.parse(res.json());
}

function refused(res: TestResponse, status: number, code: string) {
  expect(res.status, res.body).toBe(status);
  const body = res.json<{ error: string; code: string; [key: string]: unknown }>();
  expect(body.code).toBe(code);
  return body;
}

describe("permissions", () => {
  it("each call asks for its own, and a key from before opens none of them", async () => {
    const { id } = await create({ notes: "Nussallergie", occasion: "Geburtstag" });
    // What the old form handed out while the API had no such endpoints.
    const old = await createApiKey(home.owner.user.id, home.restaurant.id, [
      "api.restaurants.read",
      "reservations.read",
      "reservations.read_all",
      "reservations.create",
      "reservations.update",
      "reservations.cancel",
      "guests.read",
    ]);
    const calls: [string, string, string][] = [
      ["GET", R, "api.reservations.read"],
      ["GET", `${R}/${id}`, "api.reservations.read"],
      ["POST", R, "api.reservations.write"],
      ["PATCH", `${R}/${id}`, "api.reservations.write"],
      ["POST", `${R}/${id}/cancel`, "api.reservations.write"],
      ["GET", "/api/v1/guests?email=a@b.de", "api.guests.read"],
      ["GET", `/api/v1/guests/${id}`, "api.guests.read"],
      ["GET", "/api/v1/webhooks", "api.webhooks.manage"],
      ["POST", "/api/v1/webhooks", "api.webhooks.manage"],
      ["DELETE", `/api/v1/webhooks/${id}`, "api.webhooks.manage"],
    ];
    for (const [method, path, permission] of calls) {
      const res = await send(method, path, method === "GET" ? undefined : {}, undefined, old);
      expect(refused(res, 403, "FORBIDDEN").permission, `${method} ${path}`).toBe(permission);
    }
    const reader = await createApiKey(home.owner.user.id, home.restaurant.id, ["api.reservations.read"]);
    refused(await send("PATCH", `${R}/${id}`, { partySize: 1 }, undefined, reader), 403, "FORBIDDEN");
    // Without the right to look guests up a reservation names the guest, no more.
    const seen = (await send("GET", `${R}/${id}`, undefined, undefined, reader)).json<V1Reservation>();
    expect(seen).toMatchObject({ notes: null, occasion: null, customFields: [] });
    expect(seen.guest).toEqual({ id: expect.any(String), firstName: "Greta", lastName: "Gast" });
  });

  it("another restaurant's reservation and guest are not there", async () => {
    const mine = await create();
    for (const [method, path] of [
      ["GET", `${R}/${mine.id}`],
      ["PATCH", `${R}/${mine.id}`],
      ["POST", `${R}/${mine.id}/cancel`],
      ["GET", `/api/v1/guests/${mine.guest!.id}`],
    ]) {
      refused(await send(method, path, method === "PATCH" ? { partySize: 1 } : undefined, undefined, foreignKey), 404, "NOT_FOUND");
    }
    const list = await send("GET", `${R}?from=${mine.date}`, undefined, undefined, foreignKey);
    expect(v1ReservationList.parse(list.json()).reservations).toEqual([]);
    const found = await send("GET", `/api/v1/guests?email=${mine.guest!.email}`, undefined, undefined, foreignKey);
    expect(v1GuestList.parse(found.json()).guests).toEqual([]);
    expect((await send("GET", `${R}/${mine.id}`)).json<V1Reservation>().status).toBe("confirmed");
  });
});

describe("creating", () => {
  it("books like the booking page: table, mail, quota and an entry that names the key", async () => {
    const made = await create({ occasion: "Geburtstag", notes: "Fensterplatz" });
    expect(made).toMatchObject({
      status: "confirmed",
      source: "api",
      occasion: "Geburtstag",
      notes: "Fensterplatz",
      tables: [{ name: "T1" }],
      verificationRequired: false,
    });
    await waitForMail({ to: made.guest!.email! });
    const [entry] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, made.id), eq(schema.auditLog.action, "reservation.created")));
    expect(entry).toMatchObject({ actorKind: "api_key", actorName: "API-Schlüssel „Test key“" });
  });

  it("the same Idempotency-Key books once and gives the same reservation back", async () => {
    const body = booking();
    const headers = { "Idempotency-Key": "bestellung-1" };
    const first = v1CreatedReservation.parse((await send("POST", R, body, headers)).json());
    // The booking page would take this one as a second booking: the first is over.
    await send("POST", `${R}/${first.id}/cancel`, { notifyGuest: false });
    const again = await send("POST", R, body, headers);
    expect(again.status).toBe(201);
    expect(again.headers["idempotency-replayed"]).toBe("true");
    expect(again.json<V1Reservation>()).toMatchObject({ id: first.id, status: "cancelled" });

    refused(await send("POST", R, { ...body, partySize: 1 }, headers), 409, "IDEMPOTENCY_KEY_REUSED");

    // Two at the same moment: one books, the other is told to wait or gets it.
    const twin = booking();
    const both = await Promise.all([1, 2].map(() => send("POST", R, twin, { "Idempotency-Key": "bestellung-2" })));
    for (const res of both) expect([201, 409], res.body).toContain(res.status);
    const list = v1ReservationList.parse((await send("GET", `${R}?from=${twin.date}&to=${twin.date}`)).json());
    expect(list.reservations).toHaveLength(1);
  });

  it("the Idempotency-Key is noted in the transaction of the booking, so a crash cannot come between", async () => {
    // The database writes down in which transaction each of the two happens.
    await sql.unsafe(`
      CREATE TABLE test_steps (step text, transaction bigint);
      CREATE FUNCTION test_step() RETURNS trigger LANGUAGE plpgsql AS
        'BEGIN INSERT INTO test_steps VALUES (TG_TABLE_NAME, txid_current()); RETURN NULL; END';
      CREATE TRIGGER test_step AFTER INSERT ON reservations FOR EACH ROW EXECUTE FUNCTION test_step();
      CREATE TRIGGER test_step AFTER UPDATE ON api_idempotency_keys FOR EACH ROW EXECUTE FUNCTION test_step();`);
    try {
      await create({}, { "Idempotency-Key": "ein-schritt" });
      const steps = await sql<{ step: string; transaction: string }[]>`SELECT * FROM test_steps ORDER BY step`;
      expect(steps.map((s) => s.step)).toEqual(["api_idempotency_keys", "reservations"]);
      expect(steps[0].transaction).toBe(steps[1].transaction);
    } finally {
      await sql.unsafe("DROP FUNCTION test_step() CASCADE; DROP TABLE test_steps");
    }
  });

  it("a full slot and a closed hour are refused, and the key can be used again", async () => {
    const date = freshDay();
    const headers = { "Idempotency-Key": "voll" };
    for (const partySize of [2, 4, 6]) await create({ date, partySize });
    refused(await send("POST", R, booking({ date }), headers), 409, "NO_TABLES_AVAILABLE");
    refused(await send("POST", R, booking({ time: "04:00" }), headers), 400, "OUTSIDE_OPENING_HOURS");
    expect(refused(await send("POST", R, booking({ partySize: 7 })), 400, "PARTY_SIZE_TOO_LARGE").max).toBe(6);
    await create({}, headers);
  });

  it("wrong fields are named one by one", async () => {
    const res = await send("POST", R, { date: "2026-02-31", time: "19:00", partySize: 2, tableId: "x", guest: { firstName: "A", lastName: "B", email: "nein" } });
    expect(Object.keys(refused(res, 400, "VALIDATION_FAILED").errors as object).sort()).toEqual(["date", "guest.email", "tableId"]);
  });
});

describe("changing", () => {
  it("moves a visit to a free table and tells the guest", async () => {
    const date = freshDay();
    await create({ date, time: "19:00" });
    // The only table for two is taken at seven, so this one gets the next larger.
    const late = await create({ date, time: "20:30" });
    expect(late.tables[0].name).toBe("T1");
    const res = await send("PATCH", `${R}/${late.id}`, { time: "19:00", revision: late.revision });
    expect(res.status, res.body).toBe(200);
    expect(v1ChangedReservation.parse(res.json())).toMatchObject({ time: "19:00", tables: [{ name: "T2" }], guestNotified: "changed" });
  });

  it("a change on an old revision is refused and shows what is there now", async () => {
    const made = await create();
    expect((await send("PATCH", `${R}/${made.id}`, { time: "18:00", revision: made.revision })).status).toBe(200);
    const stale = refused(await send("PATCH", `${R}/${made.id}`, { time: "20:00", revision: made.revision }), 409, "RESERVATION_CHANGED");
    expect(stale).toMatchObject({ changed: ["time"], reservation: { time: "18:00" } });
  });

  it("no table free then: nothing changes", async () => {
    const date = freshDay();
    for (const partySize of [2, 4, 6]) await create({ date, partySize });
    const elsewhere = await create();
    refused(await send("PATCH", `${R}/${elsewhere.id}`, { date }), 409, "NO_FREE_TABLE");
    expect((await send("GET", `${R}/${elsewhere.id}`)).json<V1Reservation>().date).toBe(elsewhere.date);
  });

  it("confirms and enlarges only what gets a table, as an online booking would", async () => {
    const waiting = async (partySize: number) => {
      const made = await create({ partySize: 2 });
      // A request the restaurant has not answered, taken without a table.
      await db
        .update(schema.reservations)
        .set({ status: "pending", tableId: null, partySize })
        .where(eq(schema.reservations.id, made.id));
      return made.id;
    };
    const huge = await waiting(200);
    refused(await send("PATCH", `${R}/${huge}`, { status: "confirmed" }), 409, "NO_FREE_TABLE");
    const small = await waiting(2);
    refused(await send("PATCH", `${R}/${small}`, { partySize: 200 }), 409, "NO_FREE_TABLE");
    const now = await db.select().from(schema.reservations).where(inArray(schema.reservations.id, [huge, small]));
    expect(now.map((r) => [r.status, r.partySize]).sort()).toEqual([["pending", 2], ["pending", 200]]);

    const confirmed = await send("PATCH", `${R}/${small}`, { status: "confirmed" });
    expect(confirmed.json(), confirmed.body).toMatchObject({ status: "confirmed", tables: [{ name: "T1" }] });
  });

  it("cancels, with or without a mail, and a cancelled visit does not get seated", async () => {
    const made = await create();
    await waitForMail({ to: made.guest!.email! });
    const res = await send("POST", `${R}/${made.id}/cancel`, { notifyGuest: false });
    expect(v1ChangedReservation.parse(res.json())).toMatchObject({ status: "cancelled", guestNotified: null });
    refused(await send("PATCH", `${R}/${made.id}`, { status: "seated" }), 409, "INVALID_STATUS_CHANGE");
    const told = await create();
    expect((await send("POST", `${R}/${told.id}/cancel`)).json()).toMatchObject({ guestNotified: "cancelled" });
    refused(await send("PATCH", `${R}/${told.id}`, { status: "cancelled" }), 400, "VALIDATION_FAILED");
    refused(await send("PATCH", `${R}/${told.id}`, { revision: 1 }), 400, "NO_CHANGES");
  });
});

describe("reading", () => {
  it("pages through a period and through what changed, without a gap or a double", async () => {
    const from = freshDay();
    const made = [];
    for (const time of ["12:00", "14:00", "16:00", "18:00", "20:00"]) made.push(await create({ date: from, time }));

    const collect = async (query: string) => {
      const ids: string[] = [];
      for (let cursor: string | null = null, page = 0; page < 10; page++) {
        const res = await send("GET", `${R}?${query}&limit=2${cursor ? `&cursor=${cursor}` : ""}`);
        const body = v1ReservationList.parse(res.json());
        ids.push(...body.reservations.map((r) => r.id));
        cursor = body.nextCursor;
        if (!cursor) break;
      }
      return ids;
    };
    expect(await collect(`from=${from}&to=${from}`)).toEqual(made.map((r) => r.id));

    // Changed in another order than they take place: the list follows the change.
    const since = new Date().toISOString();
    const order = [made[3], made[0], made[2]];
    for (const { id } of order) await send("PATCH", `${R}/${id}`, { notes: "neu" });
    expect(await collect(`updatedSince=${since}`)).toEqual(order.map((r) => r.id));
    expect(await collect(`updatedSince=${since}&status=cancelled`)).toEqual([]);

    for (const query of ["from=2026-02-31", "status=foo", "updatedSince=2026-04-20T10:00", "limit=0", "cursor=abc", "from=2026-05-02&to=2026-05-01"]) {
      refused(await send("GET", `${R}?${query}`), 400, "INVALID_PARAMETER");
    }
  });

  it("finds a guest by address and by number in any notation", async () => {
    const email = uniqueEmail("findbar");
    await create({ guest: { firstName: "Finja", lastName: "Findbar", email, phone: "0176 / 123 45 99" } });
    for (const query of [`email=${email.toUpperCase()}`, "phone=%2B49%20176%201234599", "phone=01761234599"]) {
      const { guests } = v1GuestList.parse((await send("GET", `/api/v1/guests?${query}`)).json());
      expect(guests.map((g) => g.lastName), query).toEqual(["Findbar"]);
    }
    expect(v1GuestList.parse((await send("GET", "/api/v1/guests?phone=1234599")).json()).guests).toEqual([]);
    refused(await send("GET", "/api/v1/guests"), 400, "MISSING_PARAMETER");
  });
});

it("the older endpoints answer as the OpenAPI file says", async () => {
  const wide = await createApiKey(home.owner.user.id, home.restaurant.id);
  for (const { path, answer } of V1_ENDPOINTS.filter((e) => e.path.startsWith("/restaurant"))) {
    const res = await send("GET", `/api/v1${path.replace("{slug}", home.restaurant.slug)}`, undefined, undefined, wide);
    expect(answer.safeParse(res.json()).error?.issues ?? [], path).toEqual([]);
  }
});

describe("webhooks of a key", () => {
  const W = "/api/v1/webhooks";
  const hook = { name: "Zapier", url: "https://example.com/hook", events: ["reservation.created"] };

  const keyWith = (...scopes: string[]) => createApiKey(home.owner.user.id, home.restaurant.id, scopes);

  it("tell a key no more than it may read", async () => {
    const only = await keyWith("api.webhooks.manage");
    for (const [event, permission] of [
      ["reservation.created", "api.reservations.read"],
      ["guest.created", "api.guests.read"],
      ["event_signup.created", "api.guests.read"],
      ["resource_booking.created", "api.guests.read"],
      ["loyalty.card.created", "api.guests.read"],
    ]) {
      const res = await send("POST", W, { ...hook, events: [event] }, undefined, only);
      expect(refused(res, 403, "FORBIDDEN").permission, event).toBe(permission);
    }

    const reader = await keyWith("api.webhooks.manage", "api.reservations.read");
    const { id } = v1CreatedWebhook.parse((await send("POST", W, hook, undefined, reader)).json());
    // One from before the check: the right is asked again with every event.
    const old = v1CreatedWebhook.parse((await send("POST", W, hook, undefined, await keyWith(...ALL))).json());
    const [row] = await db.select().from(schema.webhooks).where(eq(schema.webhooks.id, old.id));
    await db.update(schema.apiKeys).set({ scopes: ["api.webhooks.manage"] }).where(eq(schema.apiKeys.id, row.apiKeyId!));

    const made = await create({ notes: "Nussallergie", occasion: "Geburtstag" });
    const queued = (hookId: string) => db.select().from(schema.webhookDeliveries).where(eq(schema.webhookDeliveries.webhookId, hookId));
    await expect.poll(() => queued(id), { timeout: 15_000 }).toHaveLength(1);
    const body = (await queued(id))[0].requestBody!;
    expect(body).toContain("Greta");
    for (const secret of [made.guest!.email!, "1234567", "Nussallergie", "Geburtstag"]) expect(body).not.toContain(secret);
    expect(await queued(old.id)).toHaveLength(0);
  });

  it("get nothing sent by hand either once the key is revoked", async () => {
    const jar = await login(home.owner.email, home.owner.password);
    const { id } = v1CreatedWebhook.parse((await send("POST", W, hook, undefined, await keyWith(...ALL))).json());
    const [logged] = await db
      .insert(schema.webhookDeliveries)
      .values({ webhookId: id, event: "guest.created", attempt: 4, requestBody: "{}", deliveryId: randomUUID() })
      .returning();
    const [row] = await db.select().from(schema.webhooks).where(eq(schema.webhooks.id, id));
    await db.update(schema.apiKeys).set({ revokedAt: new Date() }).where(eq(schema.apiKeys.id, row.apiKeyId!));
    const res = await request(`/api/admin/webhooks/${id}/deliveries/${logged.id}/resend`, { jar, method: "POST" });
    refused(res, 409, "WEBHOOK_KEY_ENDED");
  });

  it("a key that may change reservations may read them, however it was asked for", async () => {
    const jar = await login(home.owner.email, home.owner.password);
    const res = await request("/api/admin/api-keys", { jar, method: "POST", json: { name: "Kasse", scopes: ["api.reservations.write"] } });
    expect(res.json(), res.body).toMatchObject({ scopes: ["api.reservations.read", "api.reservations.write"] });
  });

  it("are its own, stay away from our network and end with the key", async () => {
    const res = await send("POST", W, hook);
    expect(res.status, res.body).toBe(201);
    const { id, secret } = v1CreatedWebhook.parse(res.json());
    expect(secret).toMatch(/^whsec_/);
    for (const url of ["http://example.com/x", "https://127.0.0.1/x", "https://localhost/x", "https://10.0.0.1/x"]) {
      expect((await send("POST", W, { ...hook, url })).status, url).toBe(400);
    }

    const second = await createApiKey(home.owner.user.id, home.restaurant.id, ALL);
    expect((await send("GET", W, undefined, undefined, second)).json()).toEqual({ webhooks: [] });
    refused(await send("DELETE", `${W}/${id}`, undefined, undefined, second), 404, "NOT_FOUND");

    // Revoked: the webhook is still in the list of the restaurant, but nothing goes out.
    const queued = () => db.select().from(schema.webhookOutbox).where(eq(schema.webhookOutbox.webhookId, id));
    const [row] = await db.select().from(schema.webhooks).where(eq(schema.webhooks.id, id));
    await db.update(schema.apiKeys).set({ revokedAt: new Date() }).where(eq(schema.apiKeys.id, row.apiKeyId!));
    key = second;
    const listener = v1CreatedWebhook.parse((await send("POST", W, hook)).json());
    await create();
    await expect
      .poll(() => db.select().from(schema.webhookOutbox).where(eq(schema.webhookOutbox.webhookId, listener.id)), { timeout: 10_000 })
      .toHaveLength(1);
    expect(await queued()).toHaveLength(0);
    expect((await send("DELETE", `${W}/${listener.id}`)).json()).toEqual({ deleted: true });
  });
});
