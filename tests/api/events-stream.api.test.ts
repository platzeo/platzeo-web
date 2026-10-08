/**
 * The event stream (GET /api/admin/stream): who may open it, what it
 * delivers, to whom, and how it behaves when a client comes back.
 *
 * Changes are made through the app's own routes; the stream of another
 * client has to hear about them.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr } from "@/lib/dates";
import { MAX_STREAMS_PER_DEVICE } from "@/lib/events/catalogue";
import { db, resetDb, schema } from "../helpers/db";
import { change, openStream, type Stream } from "../helpers/events";
import { createUser } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";
import { buildRolesWorld, pairDevice, sessionOf, type RolesWorld } from "../helpers/roles";

let world: RolesWorld;
let owner: CookieJar;
let host: CookieJar;
let accountant: CookieJar;
let foreignOwner: CookieJar;

const open: Stream[] = [];
async function stream(options: Parameters<typeof openStream>[0]): Promise<Stream> {
  const s = await openStream(options);
  open.push(s);
  return s;
}

beforeAll(async () => {
  await resetDb();
  world = await buildRolesWorld();
  owner = await sessionOf(world.members.restaurant_owner);
  host = await sessionOf(world.members.host);
  accountant = await sessionOf(world.members.accountant);
  foreignOwner = await sessionOf(world.foreignOwner);
  // The fixture has one table; these tests enter many reservations on one day.
  await db.insert(schema.tables).values(
    Array.from({ length: 24 }, (_, i) => ({
      restaurantId: world.a1.restaurant.id,
      name: `Zusatz ${i + 1}`,
      minCapacity: 1,
      maxCapacity: 6,
    })),
  );
}, 120_000);

afterEach(() => {
  for (const s of open.splice(0)) s.close();
});

/** A reservation in A1 on `date`, made by the host through the admin API. */
async function createReservation(date: string, time = "12:00") {
  const res = await request("/api/admin/reservations", {
    jar: host,
    json: {
      guestFirstName: "Stream",
      guestLastName: "Probe",
      guestEmail: `stream-${Date.now()}-${Math.round(Math.random() * 1e6)}@platzeo-test.example`,
      date,
      time,
      partySize: 2,
      source: "phone",
      notifyGuest: false,
    },
  });
  expect(res.status, res.body).toBe(201);
  return res.json<{ id: string }>();
}

describe("opening the stream", () => {
  it("refuses a caller without credentials", async () => {
    const s = await stream({});
    expect(s.status).toBe(401);
  });

  it("refuses an account without a restaurant", async () => {
    const nobody = await createUser({ role: "host" });
    const s = await stream({ jar: await sessionOf(nobody) });
    expect(s.status).toBe(403);
  });

  it("describes itself without Accept: text/event-stream, with the topics of the caller", async () => {
    const asOwner = await stream({ jar: owner, accept: false });
    expect(asOwner.status).toBe(200);
    const all = JSON.parse(asOwner.body) as { topics: string[]; accept: string };
    expect(all.accept).toBe("text/event-stream");
    expect(all.topics).toEqual(expect.arrayContaining(["reservation", "table", "team", "billing"]));

    const viewer = await pairDevice(world.members.viewer.user.id, world.a1.restaurant.id);
    const asViewer = await stream({ bearer: viewer.token, accept: false });
    expect((JSON.parse(asViewer.body) as { topics: string[] }).topics.sort()).toEqual(["reservation", "settings", "table"]);
  });

  it("answers as an unbuffered event stream and says hello at once", async () => {
    const started = Date.now();
    const s = await stream({ jar: owner });
    expect(s.status).toBe(200);
    expect(s.headers["content-type"]).toContain("text/event-stream");
    expect(s.headers["cache-control"]).toContain("no-transform");
    expect(s.headers["x-accel-buffering"]).toBe("no");
    expect(s.headers["content-encoding"]).toBeUndefined();
    const ready = await s.waitFor((e) => e.event === "ready", 3_000);
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(ready.id).toMatch(/^\d+$/);
    expect(ready.json).toMatchObject({ resync: false, heartbeatSeconds: 25 });
  });

  it("works for a browser session and for a staff-app bearer token", async () => {
    const device = await pairDevice(world.members.host.user.id, world.a1.restaurant.id);
    const viaSession = await stream({ jar: owner });
    const viaDevice = await stream({ bearer: device.token });
    await viaSession.waitFor((e) => e.event === "ready");
    await viaDevice.waitFor((e) => e.event === "ready");

    const reservation = await createReservation(todayStr());
    const forSession = await viaSession.waitFor(change("reservation", reservation.id));
    const forDevice = await viaDevice.waitFor(change("reservation", reservation.id));
    expect(forSession.id).toBe(forDevice.id);
  });
});

describe("what an event carries", () => {
  it("a type, an id, the action and the day, and nothing about the guest", async () => {
    const s = await stream({ jar: owner });
    await s.waitFor((e) => e.event === "ready");
    const started = Date.now();
    const reservation = await createReservation(todayStr(), "13:15");
    const event = await s.waitFor(change("reservation", reservation.id), 3_000);
    // "Within about a second" is the promise for two browsers on one restaurant.
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(event.id).toMatch(/^\d+$/);
    expect(Object.keys(event.json ?? {}).sort()).toEqual(["action", "date", "id"]);
    expect(event.json).toMatchObject({ action: "reservation.created", date: todayStr() });
    expect(event.data).not.toMatch(/Probe|Stream|platzeo-test/);

    const patched = await request(`/api/admin/reservations/${reservation.id}`, {
      jar: host,
      method: "PATCH",
      json: { status: "seated" },
    });
    expect(patched.status, patched.body).toBe(200);
    const seated = await s.waitFor((e) => change("reservation", reservation.id)(e) && e.json?.action === "reservation.status");
    expect(Number(seated.id)).toBeGreaterThan(Number(event.id));
    // The table went to "occupied" with it.
    await s.waitFor((e) => e.event === "table");
  });
});

describe("who receives what", () => {
  it("only topics the caller may read", async () => {
    const s = await stream({ jar: accountant });
    await s.waitFor((e) => e.event === "ready");
    const reservation = await createReservation(todayStr(), "14:00");
    await s.expectNone(change("reservation", reservation.id));
    expect(s.events.filter((e) => e.event === "reservation" || e.event === "table")).toEqual([]);
  });

  it("a day-plan device hears about today, not about other days", async () => {
    const service = await pairDevice(world.members.service.user.id, world.a1.restaurant.id);
    const s = await stream({ bearer: service.token });
    await s.waitFor((e) => e.event === "ready");

    const later = await createReservation(addDaysStr(todayStr(), 3));
    const today = await createReservation(todayStr(), "15:30");
    await s.waitFor(change("reservation", today.id));
    expect(s.events.some(change("reservation", later.id))).toBe(false);
  });

  it("a device limited to fewer permissions hears less", async () => {
    const tablesOnly = await pairDevice(world.members.host.user.id, world.a1.restaurant.id, ["tables.read", "settings.read"]);
    const s = await stream({ bearer: tablesOnly.token });
    const ready = await s.waitFor((e) => e.event === "ready");
    expect(((ready.json?.topics as string[]) ?? []).sort()).toEqual(["settings", "table"]);
    const reservation = await createReservation(todayStr(), "16:00");
    await s.expectNone(change("reservation", reservation.id));
  });

  it("nothing of another restaurant, whatever the request asks for", async () => {
    const plain = await stream({ jar: foreignOwner });
    await plain.waitFor((e) => e.event === "ready");
    const reservation = await createReservation(todayStr(), "17:00");
    await plain.expectNone((e) => e.event === "reservation" || e.event === "table");
    expect(plain.events.some(change("reservation", reservation.id))).toBe(false);

    // There is no parameter that selects a restaurant; these are ignored.
    const res = await request(`/api/admin/stream?restaurantId=${world.a1.restaurant.id}&restaurant=${world.a1.restaurant.id}`, {
      jar: foreignOwner,
    });
    expect(res.status).toBe(200);
    expect(res.body).not.toContain(world.a1.restaurant.id);
  });
});

describe("coming back", () => {
  it("tells a client with Last-Event-ID whether it missed something", async () => {
    // A restaurant nobody else writes to during this test.
    const quiet = world.a2;
    const quietOwner = await createUser({ role: "restaurant_owner", restaurantId: quiet.restaurant.id, orgId: world.orgA.id });
    const jar = await sessionOf(quietOwner);

    const first = await stream({ jar });
    const ready = await first.waitFor((e) => e.event === "ready");
    expect(ready.json?.resync).toBe(false);
    const seen = first.lastEventId();
    first.close();

    // Nothing happened in between: nothing to refetch.
    const again = await stream({ jar, lastEventId: seen });
    expect((await again.waitFor((e) => e.event === "ready")).json?.resync).toBe(false);
    again.close();

    // Something happens while the client is away.
    const patched = await request(`/api/admin/reservations/${quiet.reservation.id}`, {
      jar,
      method: "PATCH",
      json: { status: "seated" },
    });
    expect(patched.status, patched.body).toBe(200);

    const back = await stream({ jar, lastEventId: seen });
    const backReady = await back.waitFor((e) => e.event === "ready");
    expect(backReady.json?.resync).toBe(true);
    expect(Number(backReady.id)).toBeGreaterThan(Number(seen));

    // The same through the query parameter, for clients that cannot set the header.
    const viaQuery = await stream({ jar, query: `lastEventId=${seen}` });
    expect((await viaQuery.waitFor((e) => e.event === "ready")).json?.resync).toBe(true);
  });

  it("caps the open streams of one device and frees a slot when a client goes away", async () => {
    const device = await pairDevice(world.members.host.user.id, world.a1.restaurant.id);
    const held: Stream[] = [];
    for (let i = 0; i < MAX_STREAMS_PER_DEVICE; i++) {
      const s = await stream({ bearer: device.token });
      expect(s.status).toBe(200);
      await s.waitFor((e) => e.event === "ready");
      held.push(s);
    }
    const tooMany = await stream({ bearer: device.token });
    expect(tooMany.status).toBe(429);
    expect(JSON.parse(tooMany.body)).toMatchObject({ code: "TOO_MANY_STREAMS", limit: MAX_STREAMS_PER_DEVICE });
    expect(tooMany.headers["retry-after"]).toBe("60");

    held[0].close();
    // The server notices the closed connection and gives the slot back.
    let reopened: Stream | null = null;
    for (let attempt = 0; attempt < 20 && !reopened; attempt++) {
      await new Promise((r) => setTimeout(r, 150));
      const s = await stream({ bearer: device.token });
      if (s.status === 200) reopened = s;
    }
    expect(reopened, "no slot was freed after a client closed its stream").not.toBeNull();
  });

  it("ends the stream of a device that is locked, and does not let it back in", async () => {
    const device = await pairDevice(world.members.host.user.id, world.a1.restaurant.id);
    const s = await stream({ bearer: device.token });
    await s.waitFor((e) => e.event === "ready");

    const locked = await request(`/api/admin/staff-app/devices/${device.deviceId}`, {
      jar: owner,
      method: "PATCH",
      json: { locked: true, reason: "Test" },
    });
    expect(locked.status, locked.body).toBe(200);

    const bye = await s.waitFor((e) => e.event === "bye");
    expect(bye.json).toEqual({ reason: "access-changed" });
    await s.waitClosed();

    const retry = await stream({ bearer: device.token });
    expect([401, 403]).toContain(retry.status);
  });

  it("sends a heartbeat", async () => {
    const s = await stream({ jar: owner });
    await s.waitFor((e) => e.event === "ready");
    const ping = await s.waitFor((e) => e.event === "ping", 28_000);
    // A ping has no id: it must not move the client's Last-Event-ID.
    expect(ping.id).toBeNull();
  }, 35_000);
});
