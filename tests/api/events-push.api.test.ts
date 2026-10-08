/**
 * Push notifications, server side: token registration, preferences, and the
 * hooks for new reservation, cancellation and guest arrival.
 *
 * The test server runs with the fake transport (PUSH_TRANSPORT=fake): it
 * sends nothing and the drain records in `push_deliveries` what would have
 * gone to which device. Nothing here talks to Google.
 */
import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, dateStrInTz, dayOfWeekStr, todayStr } from "@/lib/dates";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { deliveriesFor, drainPush, outboxFor, registerToken, sent, type DeliveryRow } from "../helpers/events";
import { createOwnedRestaurant, createUser, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";
import { clearInbox, mailLink, waitForMail } from "../helpers/mailpit";
import { addMember, buildRolesWorld, pairDevice, sessionOf, type RolesWorld } from "../helpers/roles";

type Device = { token: string; deviceId: string };

let world: RolesWorld;
let ownerJar: CookieJar;
let hostJar: CookieJar;

// Devices of restaurant A1.
let tablet: Device; // host
let phone: Device; // the same host, a second device
let servicePhone: Device; // day plan only
let kitchen: Device; // viewer
let books: Device; // accountant: may not read reservations
let narrowed: Device; // host, limited to tables
let foreign: Device; // another restaurant

const pushToken = (label: string) => `test-${label}-${randomBytes(12).toString("hex")}`;

async function pairWithToken(userId: string, restaurantId: string, label: string, permissions: string[] | null = null) {
  const device = await pairDevice(userId, restaurantId, permissions);
  const res = await registerToken(device.token, pushToken(label));
  expect(res.status, res.body).toBe(200);
  return device;
}

beforeAll(async () => {
  await resetDb();
  world = await buildRolesWorld();
  ownerJar = await sessionOf(world.members.restaurant_owner);
  hostJar = await sessionOf(world.members.host);

  const a1 = world.a1.restaurant.id;
  // The fixture has one table; these tests enter many reservations on one day.
  await db.insert(schema.tables).values(
    Array.from({ length: 24 }, (_, i) => ({
      restaurantId: world.a1.restaurant.id,
      name: `Zusatz ${i + 1}`,
      minCapacity: 1,
      maxCapacity: 6,
    })),
  );
  tablet = await pairWithToken(world.members.host.user.id, a1, "tablet");
  phone = await pairWithToken(world.members.host.user.id, a1, "phone");
  servicePhone = await pairWithToken(world.members.service.user.id, a1, "service");
  kitchen = await pairWithToken(world.members.viewer.user.id, a1, "kitchen");
  books = await pairWithToken(world.members.accountant.user.id, a1, "books");
  narrowed = await pairWithToken(world.members.host.user.id, a1, "narrowed", ["tables.read", "settings.read"]);
  foreign = await pairWithToken(world.foreignOwner.user.id, world.b1.restaurant.id, "foreign");
}, 120_000);

function reservationBody(overrides: Record<string, unknown> = {}) {
  return {
    guestFirstName: "Sabine",
    guestLastName: "Probe",
    guestEmail: uniqueEmail("push-guest"),
    date: todayStr(),
    time: "12:00",
    partySize: 4,
    source: "phone",
    notifyGuest: false,
    ...overrides,
  };
}

async function createReservation(
  by: { jar?: CookieJar; bearer?: string },
  overrides: Record<string, unknown> = {},
): Promise<{ id: string }> {
  const res = await request("/api/admin/reservations", { ...by, json: reservationBody(overrides) });
  expect(res.status, res.body).toBe(201);
  return res.json<{ id: string }>();
}

const of = (rows: DeliveryRow[], device: Device) => rows.find((r) => r.deviceId === device.deviceId);

describe("token and preferences of a device", () => {
  it("is for paired devices only", async () => {
    expect((await request("/api/admin/staff-app/push/token")).status).toBe(401);
    expect((await request("/api/admin/staff-app/push/token", { jar: ownerJar })).status).toBe(403);
    expect((await request("/api/admin/staff-app/push/preferences", { jar: ownerJar })).status).toBe(403);
    expect(
      (await request("/api/admin/staff-app/push/token", { jar: ownerJar, method: "PUT", json: { token: pushToken("x") } })).status,
    ).toBe(403);
  });

  it("registers, replaces and deletes the token of the calling device", async () => {
    const device = await pairDevice(world.members.manager.user.id, world.a1.restaurant.id);
    const before = await request("/api/admin/staff-app/push/token", { bearer: device.token });
    expect(before.json()).toMatchObject({ registered: false, canReceive: true, serverConfigured: true });

    expect((await request("/api/admin/staff-app/push/token", { bearer: device.token, method: "PUT", json: {} })).status).toBe(400);
    expect(
      (await request("/api/admin/staff-app/push/token", { bearer: device.token, method: "PUT", json: { token: "short" } })).status,
    ).toBe(400);

    const first = pushToken("first");
    expect((await registerToken(device.token, first)).json()).toMatchObject({ registered: true });
    const second = pushToken("second");
    expect((await registerToken(device.token, second)).status).toBe(200);
    const rows = await db.select().from(schema.staffPushTokens).where(eq(schema.staffPushTokens.deviceId, device.deviceId));
    expect(rows.map((r) => r.token)).toEqual([second]);
    expect(rows[0].restaurantId).toBe(world.a1.restaurant.id);

    // The same app install paired again as another device takes its token along.
    const again = await pairDevice(world.members.manager.user.id, world.a1.restaurant.id);
    expect((await registerToken(again.token, second)).status).toBe(200);
    const holders = await db.select().from(schema.staffPushTokens).where(eq(schema.staffPushTokens.token, second));
    expect(holders.map((r) => r.deviceId)).toEqual([again.deviceId]);

    const gone = await request("/api/admin/staff-app/push/token", { bearer: again.token, method: "DELETE" });
    expect(gone.json()).toEqual({ registered: false });
    expect(await db.select().from(schema.staffPushTokens).where(eq(schema.staffPushTokens.deviceId, again.deviceId))).toEqual([]);
  });

  it("says when a device can never be notified", async () => {
    const res = await request("/api/admin/staff-app/push/token", { bearer: books.token });
    expect(res.json()).toMatchObject({ registered: true, canReceive: false });
  });

  it("keeps preferences per device, with everything on by default", async () => {
    const device = await pairDevice(world.members.manager.user.id, world.a1.restaurant.id);
    const path = "/api/admin/staff-app/push/preferences";
    expect((await request(path, { bearer: device.token })).json()).toEqual({
      preferences: { newReservation: true, cancellation: true, guestArrival: true, quietOutsideOpeningHours: false },
    });
    const changed = await request(path, { bearer: device.token, method: "PATCH", json: { cancellation: false, quietOutsideOpeningHours: true } });
    expect(changed.json()).toEqual({
      preferences: { newReservation: true, cancellation: false, guestArrival: true, quietOutsideOpeningHours: true },
    });
    expect((await request(path, { bearer: device.token, method: "PATCH", json: { somethingElse: true } })).status).toBe(400);
    expect((await request(path, { bearer: device.token, method: "PATCH", json: { cancellation: "no" } })).status).toBe(400);

    // They survive a new token, and they are this device's alone.
    await registerToken(device.token, pushToken("prefs"));
    expect((await request(path, { bearer: device.token })).json()).toMatchObject({ preferences: { cancellation: false } });
    expect((await request(path, { bearer: tablet.token })).json()).toMatchObject({ preferences: { cancellation: true } });

    // Without its token the device is out of the later tests, which would
    // otherwise depend on whether the restaurant is open right now.
    await request("/api/admin/staff-app/push/token", { bearer: device.token, method: "DELETE" });
  });
});

describe("new reservation", () => {
  it("entered by a colleague: every device of the restaurant that may read reservations", async () => {
    const reservation = await createReservation({ jar: hostJar });
    const rows = await deliveriesFor(reservation.id, "reservation.created");

    expect(sent(rows).sort()).toEqual(
      [tablet, phone, servicePhone, kitchen].map((d) => d.deviceId).sort(),
    );
    expect(of(rows, books)).toMatchObject({ status: "skipped", reason: "permission" });
    expect(of(rows, narrowed)).toMatchObject({ status: "skipped", reason: "permission" });
    expect(of(rows, foreign)).toBeUndefined();

    const delivery = of(rows, tablet)!;
    expect(delivery.transport).toBe("fake");
    expect(delivery.title).toBe("Neue Reservierung");
    expect(delivery.body).toBe("S. Probe · heute, 12:00 Uhr · 4 Personen");
    expect(delivery.data).toEqual({
      type: "reservation.created",
      reservationId: reservation.id,
      restaurantId: world.a1.restaurant.id,
      date: todayStr(),
      time: "12:00",
    });
    // A name and a time, nothing else about the guest.
    expect(JSON.stringify(rows)).not.toMatch(/push-guest|platzeo-test\.example|Sabine/);
  });

  it("is sent by the server process itself right after the change, without the cron", async () => {
    const reservation = await createReservation({ jar: hostJar }, { time: "20:00" });
    // No call to the cron route here: the process that took the write hears
    // its own NOTIFY and drains.
    let status = "";
    for (let i = 0; i < 50 && status !== "done"; i++) {
      await new Promise((r) => setTimeout(r, 100));
      status = (await outboxFor(reservation.id))[0]?.status ?? "";
    }
    expect(status).toBe("done");
    const [row] = await outboxFor(reservation.id);
    const rows = await db.select().from(schema.pushDeliveries).where(eq(schema.pushDeliveries.outboxId, row.id));
    expect(of(rows, tablet)).toMatchObject({ status: "sent" });
  });

  it("exactly once per device, however often the outbox is drained", async () => {
    const reservation = await createReservation({ jar: hostJar }, { time: "12:30" });
    const first = await deliveriesFor(reservation.id);
    await drainPush();
    await drainPush();
    const again = await deliveriesFor(reservation.id);
    expect(again.map((r) => [r.deviceId, r.status])).toEqual(first.map((r) => [r.deviceId, r.status]));
    expect((await outboxFor(reservation.id)).map((r) => [r.kind, r.status])).toEqual([["reservation.created", "done"]]);
  });

  it("not the device that entered it, but the other device of the same person", async () => {
    const reservation = await createReservation({ bearer: tablet.token }, { time: "13:00" });
    const rows = await deliveriesFor(reservation.id, "reservation.created");
    expect(of(rows, tablet)).toMatchObject({ status: "skipped", reason: "origin" });
    expect(of(rows, phone)).toMatchObject({ status: "sent" });
    expect((await outboxFor(reservation.id))[0].originDeviceId).toBe(tablet.deviceId);
  });

  it("for another day: not the devices that only see the day plan", async () => {
    const date = addDaysStr(todayStr(), 4);
    const reservation = await createReservation({ jar: hostJar }, { date });
    const rows = await deliveriesFor(reservation.id, "reservation.created");
    expect(of(rows, tablet)).toMatchObject({ status: "sent" });
    expect(of(rows, servicePhone)).toMatchObject({ status: "skipped", reason: "day_plan" });
    expect(of(rows, kitchen)).toMatchObject({ status: "skipped", reason: "day_plan" });
    expect(of(rows, tablet)!.body).toContain("12:00 Uhr");
    expect(of(rows, tablet)!.body).not.toContain("heute");
  });

  it("a walk-in entered as seated is an arrival, not a new reservation", async () => {
    const reservation = await createReservation(
      { jar: hostJar },
      { source: "walkin", status: "seated", time: "13:30", guestFirstName: "Walk-in", guestLastName: "Gast" },
    );
    const outbox = await outboxFor(reservation.id);
    expect(outbox.map((r) => r.kind)).toEqual(["reservation.arrived"]);
  });
});

describe("cancellation and arrival", () => {
  it("staff cancel: notified, except devices that switched cancellations off", async () => {
    const quiet = await pairWithToken(world.members.manager.user.id, world.a1.restaurant.id, "no-cancel");
    await request("/api/admin/staff-app/push/preferences", { bearer: quiet.token, method: "PATCH", json: { cancellation: false } });

    const reservation = await createReservation({ jar: hostJar }, { time: "14:00" });
    await deliveriesFor(reservation.id, "reservation.created");
    const cancelled = await request(`/api/admin/reservations/${reservation.id}`, {
      jar: hostJar,
      method: "PATCH",
      json: { status: "cancelled" },
    });
    expect(cancelled.status, cancelled.body).toBe(200);

    const rows = await deliveriesFor(reservation.id, "reservation.cancelled");
    expect(of(rows, tablet)).toMatchObject({ status: "sent", title: "Reservierung storniert" });
    expect(of(rows, quiet)).toMatchObject({ status: "skipped", reason: "preference" });
    expect(of(rows, tablet)!.data).toMatchObject({ type: "reservation.cancelled", reservationId: reservation.id });
  });

  it("arrival is the change to seated; the device that seated the guest is left out", async () => {
    const noArrivals = await pairWithToken(world.members.manager.user.id, world.a1.restaurant.id, "no-arrival");
    await request("/api/admin/staff-app/push/preferences", { bearer: noArrivals.token, method: "PATCH", json: { guestArrival: false } });

    const reservation = await createReservation({ jar: hostJar }, { time: "14:30" });
    const seated = await request(`/api/admin/reservations/${reservation.id}`, {
      bearer: servicePhone.token,
      method: "PATCH",
      json: { status: "seated" },
    });
    expect(seated.status, seated.body).toBe(200);

    const rows = await deliveriesFor(reservation.id, "reservation.arrived");
    expect(of(rows, servicePhone)).toMatchObject({ status: "skipped", reason: "origin" });
    expect(of(rows, kitchen)).toMatchObject({ status: "sent", title: "Gast ist da" });
    expect(of(rows, kitchen)!.body).toBe("S. Probe · 14:30 Uhr · 4 Personen");
    expect(of(rows, noArrivals)).toMatchObject({ status: "skipped", reason: "preference" });

    // Completing the visit notifies nobody.
    await request(`/api/admin/reservations/${reservation.id}`, { jar: hostJar, method: "PATCH", json: { status: "completed" } });
    await drainPush();
    expect((await outboxFor(reservation.id)).map((r) => r.kind).sort()).toEqual(["reservation.arrived", "reservation.created"]);
  });
});

describe("guests acting online", () => {
  let home: OwnedRestaurant;
  let door: Device;
  const date = addDaysStr(todayStr(), 2);

  beforeAll(async () => {
    home = await createOwnedRestaurant();
    door = await pairWithToken(home.owner.user.id, home.restaurant.id, "door");
  });

  it("an online booking notifies the restaurant, and so does the guest's own cancellation", async () => {
    const booked = await request(`/api/booking/${home.restaurant.slug}/reserve`, {
      json: { date, time: "18:00", partySize: 2, firstName: "Jonas", lastName: "Becker", email: uniqueEmail("online") },
    });
    expect(booked.status, booked.body).toBe(201);
    const reservationId = booked.json<{ id: string }>().id;

    const created = await deliveriesFor(reservationId, "reservation.created");
    expect(of(created, door)).toMatchObject({ status: "sent", title: "Neue Reservierung" });
    expect(of(created, door)!.body).toContain("J. Becker");
    expect((await outboxFor(reservationId))[0].originDeviceId).toBeNull();

    // The manage link of the confirmation mail carries a token that is
    // stored hashed; a second one is added here to act as the guest.
    const manage = randomBytes(24).toString("base64url");
    await db.insert(schema.reservationManageTokens).values({
      reservationId,
      token: createHash("sha256").update(manage).digest("hex"),
    });
    const cancelled = await request(`/api/booking/${home.restaurant.slug}/manage`, { json: { token: manage, action: "cancel" } });
    expect(cancelled.status, cancelled.body).toBe(200);
    const rows = await deliveriesFor(reservationId, "reservation.cancelled");
    expect(of(rows, door)).toMatchObject({ status: "sent", title: "Reservierung storniert" });
  });

  it("a booking that waits for its e-mail confirmation notifies nobody until it is confirmed", async () => {
    const strict = await createOwnedRestaurant({ requireEmailVerification: true });
    const bell = await pairWithToken(strict.owner.user.id, strict.restaurant.id, "bell");
    await clearInbox();
    const email = uniqueEmail("verify");
    const booked = await request(`/api/booking/${strict.restaurant.slug}/reserve`, {
      json: { date, time: "19:00", partySize: 2, firstName: "Vera", lastName: "Wartend", email },
    });
    expect(booked.status, booked.body).toBe(201);
    expect(booked.json<{ verificationRequired?: boolean }>().verificationRequired).toBe(true);
    const reservationId = booked.json<{ id: string }>().id;

    await drainPush();
    expect(await outboxFor(reservationId)).toEqual([]);

    const mail = await waitForMail({ to: email });
    const link = new URL(mailLink(mail, /verify\?token=/));
    // Opening the link changes nothing (mail scanners do that too) ...
    const verifyPath = `/api/booking/${strict.restaurant.slug}/verify`;
    const token = link.searchParams.get("token")!;
    const looked = await request(`${verifyPath}?token=${encodeURIComponent(token)}`);
    expect(looked.json()).toMatchObject({ valid: true, status: "awaiting_confirmation" });
    await drainPush();
    expect(await outboxFor(reservationId)).toEqual([]);
    // ... the click on the page confirms.
    const verified = await request(verifyPath, { json: { token } });
    expect(verified.status, verified.body).toBe(200);
    expect(verified.json()).toMatchObject({ valid: true, status: "confirmed" });

    const rows = await deliveriesFor(reservationId, "reservation.created");
    expect(of(rows, bell)).toMatchObject({ status: "sent", title: "Neue Reservierung" });
    expect(of(rows, bell)!.body).toContain("V. Wartend");
  });
});

describe("quiet outside opening hours", () => {
  it("holds notifications back while the restaurant is closed, for devices that ask for it", async () => {
    const closedNow = await createOwnedRestaurant();
    // One shift, three weekdays from now: the restaurant is closed today.
    const weekday = (dayOfWeekStr(dateStrInTz(new Date())) + 6) % 7;
    await db.delete(schema.shifts).where(eq(schema.shifts.restaurantId, closedNow.restaurant.id));
    await db.insert(schema.shifts).values({
      restaurantId: closedNow.restaurant.id,
      dayOfWeek: (weekday + 3) % 7,
      name: "Abend",
      startTime: "18:00",
      endTime: "22:00",
    });
    const calm = await pairWithToken(closedNow.owner.user.id, closedNow.restaurant.id, "calm");
    const always = await pairWithToken(closedNow.owner.user.id, closedNow.restaurant.id, "always");
    await request("/api/admin/staff-app/push/preferences", {
      bearer: calm.token,
      method: "PATCH",
      json: { quietOutsideOpeningHours: true },
    });

    const jar = await sessionOf(closedNow.owner);
    const res = await request("/api/admin/reservations", {
      jar,
      json: reservationBody({ date: addDaysStr(todayStr(), 3), time: "19:00" }),
    });
    expect(res.status, res.body).toBe(201);
    const rows = await deliveriesFor(res.json<{ id: string }>().id, "reservation.created");
    expect(of(rows, calm)).toMatchObject({ status: "skipped", reason: "quiet_hours" });
    expect(of(rows, always)).toMatchObject({ status: "sent" });
  });
});

describe("tokens that stop working", () => {
  it("removes a token the push service calls dead, and keeps one after an outage", async () => {
    const dead = await pairDevice(world.members.manager.user.id, world.a1.restaurant.id);
    const down = await pairDevice(world.members.manager.user.id, world.a1.restaurant.id);
    const deadToken = `fake-invalid-${randomBytes(12).toString("hex")}`;
    const downToken = `fake-down-${randomBytes(12).toString("hex")}`;
    expect((await registerToken(dead.token, deadToken)).status).toBe(200);
    expect((await registerToken(down.token, downToken)).status).toBe(200);

    const reservation = await createReservation({ jar: hostJar }, { time: "15:00" });
    // One drain is enough to see the first attempt.
    await drainPush();
    let rows: DeliveryRow[] = [];
    for (let i = 0; i < 40; i++) {
      const [row] = await outboxFor(reservation.id);
      rows = row ? await db.select().from(schema.pushDeliveries).where(eq(schema.pushDeliveries.outboxId, row.id)) : [];
      if (of(rows, dead) && of(rows, down)) break;
      await new Promise((r) => setTimeout(r, 100));
    }

    expect(of(rows, dead)).toMatchObject({ status: "invalid_token", error: "UNREGISTERED" });
    expect(await db.select().from(schema.staffPushTokens).where(eq(schema.staffPushTokens.deviceId, dead.deviceId))).toEqual([]);

    expect(of(rows, down)).toMatchObject({ status: "failed", error: "UNAVAILABLE" });
    expect(await db.select().from(schema.staffPushTokens).where(eq(schema.staffPushTokens.deviceId, down.deviceId))).toHaveLength(1);
    // The outbox row stays for a later attempt; nobody else gets a second copy.
    const [outbox] = await outboxFor(reservation.id);
    expect(outbox.status).toBe("pending");
    expect(outbox.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    expect(of(rows, tablet)).toMatchObject({ status: "sent" });
    expect(rows.filter((r) => r.deviceId === tablet.deviceId)).toHaveLength(1);

    // Tidy up so later tests do not wait for the retry.
    await db.delete(schema.staffPushTokens).where(eq(schema.staffPushTokens.deviceId, down.deviceId));
  });

  it("forgets the token when a device is locked", async () => {
    const device = await pairWithToken(world.members.manager.user.id, world.a1.restaurant.id, "to-lock");
    const locked = await request(`/api/admin/staff-app/devices/${device.deviceId}`, {
      jar: ownerJar,
      method: "PATCH",
      json: { locked: true, reason: "verloren" },
    });
    expect(locked.status, locked.body).toBe(200);
    expect(await db.select().from(schema.staffPushTokens).where(eq(schema.staffPushTokens.deviceId, device.deviceId))).toEqual([]);
  });

  it("forgets the token with the device, and when its person leaves the team", async () => {
    const removed = await pairWithToken(world.members.manager.user.id, world.a1.restaurant.id, "to-remove");
    const res = await request(`/api/admin/staff-app/devices/${removed.deviceId}`, { jar: ownerJar, method: "DELETE" });
    expect(res.status, res.body).toBe(200);
    expect(await db.select().from(schema.staffPushTokens).where(eq(schema.staffPushTokens.deviceId, removed.deviceId))).toEqual([]);

    const leaver = await createUser({ role: "host", orgId: world.orgA.id });
    await addMember(leaver.user.id, world.a1.restaurant.id, "host");
    const theirs = await pairWithToken(leaver.user.id, world.a1.restaurant.id, "leaver");
    const gone = await request(`/api/admin/team/${leaver.user.id}`, { jar: ownerJar, method: "DELETE" });
    expect(gone.status, gone.body).toBe(200);
    expect(await db.select().from(schema.staffPushTokens).where(eq(schema.staffPushTokens.deviceId, theirs.deviceId))).toEqual([]);

    // And without a token nothing would be sent to it anyway: a device whose
    // person has no membership is not a recipient.
    const reservation = await createReservation({ jar: hostJar }, { time: "15:30" });
    const rows = await deliveriesFor(reservation.id, "reservation.created");
    expect(rows.some((r) => r.deviceId === theirs.deviceId)).toBe(false);
  });

  it("does not notify a device whose sessions were ended", async () => {
    const device = await pairWithToken(world.members.manager.user.id, world.a1.restaurant.id, "signed-out");
    await db.update(schema.oauthTokens).set({ revokedAt: new Date() }).where(eq(schema.oauthTokens.deviceId, device.deviceId));
    const reservation = await createReservation({ jar: hostJar }, { time: "16:00" });
    const rows = await deliveriesFor(reservation.id, "reservation.created");
    expect(of(rows, device)).toMatchObject({ status: "skipped", reason: "signed_out" });
  });
});
