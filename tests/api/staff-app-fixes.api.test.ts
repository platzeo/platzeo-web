/**
 * What the staff app relies on from the server, as far as the machine audit
 * found it wrong (findings MA-17 to MA-21, VA-04, VA-07, VO-04): the reason
 * a session ended, push endpoints for a device with a small permission set,
 * the stream's resync flag and its end at logout, dates that are no dates,
 * who may manage whose device, and `notifyGuest: false`.
 */
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr } from "@/lib/dates";
import { tryLogin } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { openStream, type Stream } from "../helpers/events";
import { createUser } from "../helpers/fixtures";
import { request, type CookieJar, type TestResponse } from "../helpers/http";
import { expectNoMail, waitForMail } from "../helpers/mailpit";
import { addMember, buildRolesWorld, pairDevice, sessionOf, type RolesWorld } from "../helpers/roles";

let world: RolesWorld;
let owner: CookieJar;
let manager: CookieJar;

const open: Stream[] = [];
async function stream(options: Parameters<typeof openStream>[0]): Promise<Stream> {
  const s = await openStream(options);
  open.push(s);
  return s;
}
afterEach(() => {
  for (const s of open.splice(0)) s.close();
});

beforeAll(async () => {
  await resetDb();
  world = await buildRolesWorld();
  owner = await sessionOf(world.members.restaurant_owner);
  manager = await sessionOf(world.members.manager);
}, 120_000);

const session = (token: string) => request("/api/admin/staff-app/session", { bearer: token });
const body = <T = Record<string, unknown>>(res: TestResponse) => res.json<T>();

describe("why a session ended", () => {
  it("a locked device is told that it is locked, also after the lock ended its sessions", async () => {
    const device = await pairDevice(world.members.host.user.id, world.a1.restaurant.id);
    expect((await session(device.token)).status).toBe(200);
    const locked = await request(`/api/admin/staff-app/devices/${device.deviceId}`, {
      method: "PATCH",
      jar: owner,
      json: { locked: true, reason: "verloren" },
    });
    expect(locked.status, locked.body).toBe(200);
    for (let i = 0; i < 2; i++) {
      const res = await session(device.token);
      expect(res.status).toBe(403);
      expect(body(res)).toMatchObject({ code: "DEVICE_LOCKED", locked: true });
      expect(res.headers["cache-control"]).toContain("no-store");
    }
  });

  it("signed out, removed from the team, expired and unknown are four different answers", async () => {
    // Signed out in the app.
    const signedOut = await pairDevice(world.members.host.user.id, world.a1.restaurant.id);
    expect((await request("/api/admin/staff-app/session", { method: "DELETE", bearer: signedOut.token })).status).toBe(200);
    let res = await session(signedOut.token);
    expect(res.status).toBe(401);
    expect(body(res)).toMatchObject({ code: "UNAUTHENTICATED", reason: "signed_out" });
    expect(body<{ error: string }>(res).error).toContain("abgemeldet");

    // Signed out by the restaurant.
    const kicked = await pairDevice(world.members.host.user.id, world.a1.restaurant.id);
    expect((await request(`/api/admin/staff-app/devices/${kicked.deviceId}/sessions`, { method: "DELETE", jar: owner })).status).toBe(200);
    expect(body(await session(kicked.token))).toMatchObject({ code: "UNAUTHENTICATED", reason: "signed_out" });

    // The person left the team.
    const leaving = await createUser({ role: "viewer", orgId: world.orgA.id });
    await addMember(leaving.user.id, world.a1.restaurant.id, "service");
    const orphan = await pairDevice(leaving.user.id, world.a1.restaurant.id);
    // Through the product: the owner removes the person on the team page.
    // That deletes the device and its session rows with the membership, and
    // the tablet still hears the true reason (MA-19).
    const removal = await request(`/api/admin/team/${leaving.user.id}`, { method: "DELETE", jar: owner });
    expect(removal.status, removal.body).toBe(200);
    expect(await db.select().from(schema.staffDevices).where(eq(schema.staffDevices.id, orphan.deviceId))).toEqual([]);
    expect(await db.select().from(schema.oauthTokens).where(eq(schema.oauthTokens.deviceId, orphan.deviceId))).toEqual([]);
    res = await session(orphan.token);
    expect(res.status).toBe(401);
    expect(body(res)).toMatchObject({ code: "UNAUTHENTICATED", reason: "removed_from_team" });
    expect(body<{ error: string }>(res).error).toContain("keinem Teammitglied");
    // The token opens nothing else.
    expect((await request("/api/admin/reservations?date=2026-10-08", { bearer: orphan.token })).status).toBe(401);
    // A membership that went another way, with the device row still there.
    const second = await createUser({ role: "viewer", orgId: world.orgA.id });
    await addMember(second.user.id, world.a1.restaurant.id, "service");
    const kept = await pairDevice(second.user.id, world.a1.restaurant.id);
    await db.delete(schema.userRestaurants).where(eq(schema.userRestaurants.userId, second.user.id));
    expect(body(await session(kept.token))).toMatchObject({ code: "UNAUTHENTICATED", reason: "removed_from_team" });

    // The account itself was deleted by the platform: device and session
    // rows go by cascade, and the tablet hears the same reason.
    const deleted = await createUser({ role: "viewer", orgId: world.orgA.id });
    await addMember(deleted.user.id, world.a1.restaurant.id, "service");
    const gone = await pairDevice(deleted.user.id, world.a1.restaurant.id);
    const deletion = await request(`/api/platform/users/${deleted.user.id}`, {
      method: "DELETE",
      jar: await sessionOf(world.platformAdmin),
    });
    expect(deletion.status, deletion.body).toBe(200);
    expect(await db.select().from(schema.staffDevices).where(eq(schema.staffDevices.id, gone.deviceId))).toEqual([]);
    res = await session(gone.token);
    expect(res.status).toBe(401);
    expect(body(res)).toMatchObject({ code: "UNAUTHENTICATED", reason: "removed_from_team" });

    // Ran out of time.
    const old = await pairDevice(world.members.host.user.id, world.a1.restaurant.id);
    await db.update(schema.oauthTokens).set({ expiresAt: new Date(Date.now() - 60_000) }).where(eq(schema.oauthTokens.deviceId, old.deviceId));
    res = await session(old.token);
    expect(body(res)).toMatchObject({ code: "UNAUTHENTICATED", reason: "expired" });
    expect(body<{ error: string }>(res).error).toContain("abgelaufen");

    // The device was removed, or the token was never ours.
    const removed = await pairDevice(world.members.host.user.id, world.a1.restaurant.id);
    expect((await request(`/api/admin/staff-app/devices/${removed.deviceId}`, { method: "DELETE", jar: owner })).status).toBe(200);
    expect(body(await session(removed.token))).toMatchObject({ code: "UNAUTHENTICATED", reason: "unknown" });
    expect(body(await session("plz_staff_gibt-es-nicht"))).toMatchObject({ code: "UNAUTHENTICATED", reason: "unknown" });
    expect(body(await request("/api/admin/staff-app/session"))).toMatchObject({ code: "UNAUTHENTICATED", reason: "unknown" });
  });
});

describe("push endpoints", () => {
  it("a device cut down to the day plan registers, reads and deletes its token", async () => {
    const small = await pairDevice(world.members.host.user.id, world.a1.restaurant.id, ["reservations.read", "tables.read"]);
    const token = `fcm-${"x".repeat(40)}`;
    const put = await request("/api/admin/staff-app/push/token", { method: "PUT", bearer: small.token, json: { token } });
    expect(put.status, put.body).toBe(200);
    expect(body(put)).toMatchObject({ registered: true, canReceive: true });
    expect(body(await request("/api/admin/staff-app/push/token", { bearer: small.token }))).toMatchObject({ registered: true });
    const prefs = await request("/api/admin/staff-app/push/preferences", { bearer: small.token });
    expect(prefs.status, prefs.body).toBe(200);
    expect((await request("/api/admin/staff-app/push/preferences", { method: "PATCH", bearer: small.token, json: { cancellation: false } })).status).toBe(200);
    expect((await request("/api/admin/staff-app/push/token", { method: "DELETE", bearer: small.token })).status).toBe(200);

    // A device that may not read reservations registers too, and is told that nothing will come.
    const tables = await pairDevice(world.members.host.user.id, world.a1.restaurant.id, ["tables.read"]);
    const other = await request("/api/admin/staff-app/push/token", { method: "PUT", bearer: tables.token, json: { token: `fcm-${"y".repeat(40)}` } });
    expect(body(other)).toMatchObject({ registered: true, canReceive: false });

    // Still nothing for a person in a browser, and nothing without a session.
    expect((await request("/api/admin/staff-app/push/token", { jar: owner })).status).toBe(403);
    expect((await request("/api/admin/staff-app/push/token")).status).toBe(401);
  });
});

describe("event stream", () => {
  it("an id that cannot be the server's makes the client reload and is not echoed", async () => {
    const first = await stream({ jar: owner });
    const ready = await first.waitFor((e) => e.event === "ready");
    expect(ready.json?.resync).toBe(false);
    const head = Number(ready.id);

    const future = await stream({ jar: owner, lastEventId: 999_999_999 });
    const futureReady = await future.waitFor((e) => e.event === "ready");
    expect(futureReady.json?.resync).toBe(true);
    expect(Number(futureReady.id)).toBeLessThan(999_999_999);
    expect(Number(futureReady.id)).toBeGreaterThanOrEqual(head);

    for (const junk of ["abc", "-5", "1e3", "12 34"]) {
      const s = await stream({ jar: owner, lastEventId: junk });
      const r = await s.waitFor((e) => e.event === "ready");
      expect(r.json?.resync, junk).toBe(true);
      expect(Number(r.id), junk).toBeGreaterThanOrEqual(head);
      s.close();
    }
    // No id at all is a first connection: nothing to catch up on.
    const fresh = await stream({ jar: owner });
    expect((await fresh.waitFor((e) => e.event === "ready")).json?.resync).toBe(false);
  });

  it("only what happened in the own restaurant sets resync", async () => {
    const jar = await sessionOf(world.foreignOwner);
    const first = await stream({ jar });
    const seen = (await first.waitFor((e) => e.event === "ready")).id;
    first.close();
    // Something happens in another restaurant, more than the look-back of 15 seconds is not waited for:
    // the row is written with a time in the past.
    const [row] = await db
      .insert(schema.realtimeEvents)
      .values({ restaurantId: world.a1.restaurant.id, topic: "reservation", action: "reservation.created", permission: "reservations.read" })
      .returning();
    await db.update(schema.realtimeEvents).set({ createdAt: new Date(Date.now() - 60_000) }).where(eq(schema.realtimeEvents.id, row.id));
    const back = await stream({ jar, lastEventId: seen });
    expect((await back.waitFor((e) => e.event === "ready")).json?.resync).toBe(false);
  });

  it("ends when the person logs out in the browser", async () => {
    const person = await createUser({ role: "viewer", orgId: world.orgA.id });
    await addMember(person.user.id, world.a1.restaurant.id, "host");
    const login = await tryLogin(person.email, person.password);
    expect(login.ok).toBe(true);
    const jar = login.jar;
    const s = await stream({ jar });
    await s.waitFor((e) => e.event === "ready");

    const csrf = await request("/api/auth/csrf", { jar });
    const out = await request("/api/auth/signout", {
      method: "POST",
      jar,
      form: { csrfToken: csrf.json<{ csrfToken: string }>().csrfToken, callbackUrl: "http://localhost:3200/login" },
      headers: { origin: "http://localhost:3200" },
    });
    expect(out.status).toBeLessThan(400);
    const bye = await s.waitFor((e) => e.event === "bye");
    expect(bye.json).toMatchObject({ reason: "access-changed" });
    await s.waitClosed();
  });
});

describe("dates that are no dates", () => {
  it("answer 400 with the parameter, for a session and for a device", async () => {
    const device = await pairDevice(world.members.host.user.id, world.a1.restaurant.id);
    for (const credentials of [{ jar: owner }, { bearer: device.token }]) {
      for (const date of ["all", "2026-13-45", "2026-02-30", "heute", "20261008", "2026-10-08'"]) {
        const list = await request(`/api/admin/reservations?date=${encodeURIComponent(date)}`, credentials);
        expect(list.status, `reservations ${date}`).toBe(400);
        expect(body(list)).toMatchObject({ code: "INVALID_PARAMETER", parameter: "date" });
        const tables = await request(`/api/admin/tables/availability?date=${encodeURIComponent(date)}&time=18:00&partySize=2`, credentials);
        expect(tables.status, `availability ${date}`).toBe(400);
        expect(body(tables)).toMatchObject({ code: "INVALID_PARAMETER", parameter: "date" });
      }
      const today = todayStr();
      for (const [query, parameter] of [
        ["time=abends", "time"],
        ["time=25:00", "time"],
        ["time=18:00&partySize=viele", "partySize"],
        ["time=18:00&exclude=keine-id", "exclude"],
      ]) {
        const res = await request(`/api/admin/tables/availability?date=${today}&${query}`, credentials);
        expect(res.status, query).toBe(400);
        expect(body(res)).toMatchObject({ code: "INVALID_PARAMETER", parameter });
      }
      expect((await request(`/api/admin/reservations?date=${today}`, credentials)).status).toBe(200);
      expect((await request(`/api/admin/tables/availability?date=${today}&time=18:00&partySize=2`, credentials)).status).toBe(200);
      expect((await request(`/api/admin/tables/availability?date=${today}&time=18:00:00`, credentials)).status).toBe(200);
    }
  });
});

describe("managing a device", () => {
  it("a manager cannot lock, sign out, cut down, rename or remove an owner's device; the owner can do it to the manager's", async () => {
    const ownersTablet = await pairDevice(world.members.restaurant_owner.user.id, world.a1.restaurant.id);
    const path = `/api/admin/staff-app/devices/${ownersTablet.deviceId}`;
    const attempts: [string, Promise<TestResponse>][] = [
      ["permissions", request(path, { method: "PATCH", jar: manager, json: { permissions: ["reservations.read"] } })],
      ["lock", request(path, { method: "PATCH", jar: manager, json: { locked: true } })],
      ["rename", request(path, { method: "PATCH", jar: manager, json: { name: "Meins" } })],
      ["sign out", request(`${path}/sessions`, { method: "DELETE", jar: manager })],
      ["remove", request(path, { method: "DELETE", jar: manager })],
    ];
    for (const [what, attempt] of attempts) {
      const res = await attempt;
      expect(res.status, what).toBe(403);
      expect(body(res).code, what).toBe("CANNOT_MANAGE_MEMBER");
    }
    // Nothing happened to it.
    expect((await session(ownersTablet.token)).status).toBe(200);
    const [row] = await db.select().from(schema.staffDevices).where(eq(schema.staffDevices.id, ownersTablet.deviceId));
    expect(row).toMatchObject({ name: "Testgerät", lockedAt: null, permissions: null });

    // The other way round, and a manager on a host's device and on their own.
    const managersPhone = await pairDevice(world.members.manager.user.id, world.a1.restaurant.id);
    expect((await request(`/api/admin/staff-app/devices/${managersPhone.deviceId}`, { method: "PATCH", jar: owner, json: { locked: true } })).status).toBe(200);
    expect((await request(`/api/admin/staff-app/devices/${managersPhone.deviceId}`, { method: "PATCH", jar: manager, json: { locked: false } })).status).toBe(200);
    const hostsPhone = await pairDevice(world.members.host.user.id, world.a1.restaurant.id);
    expect((await request(`/api/admin/staff-app/devices/${hostsPhone.deviceId}/sessions`, { method: "DELETE", jar: manager })).status).toBe(200);
    expect((await request(`/api/admin/staff-app/devices/${hostsPhone.deviceId}`, { method: "DELETE", jar: manager })).status).toBe(200);
  });

  it("a device cannot be renamed to nothing", async () => {
    const device = await pairDevice(world.members.host.user.id, world.a1.restaurant.id);
    const path = `/api/admin/staff-app/devices/${device.deviceId}`;
    // Nothing, blanks, too long, not text, and names that show nothing:
    // zero-width space, joiner and word joiner, byte-order mark, soft
    // hyphen, direction mark, Hangul filler (V2M-D7).
    const invisible = ["​", "‍⁠", "﻿", "­", " ​ ​", "‎", "ㅤ"];
    for (const name of ["", "   ", "x".repeat(101), 5, ...invisible]) {
      const res = await request(path, { method: "PATCH", jar: owner, json: { name } });
      expect(res.status, JSON.stringify(name)).toBe(400);
      expect(body<{ errors: Record<string, string> }>(res).errors.name).toContain("Namen");
    }
    // A joiner inside a real name, an emoji and another script are names.
    for (const name of ["Tab​let", "\u{1F4F1}", "厨房"]) {
      const res = await request(path, { method: "PATCH", jar: owner, json: { name } });
      expect(res.status, JSON.stringify(name)).toBe(200);
    }
    const ok = await request(path, { method: "PATCH", jar: owner, json: { name: "  Tresen  " } });
    expect(ok.status, ok.body).toBe(200);
    const [row] = await db.select().from(schema.staffDevices).where(eq(schema.staffDevices.id, device.deviceId));
    expect(row.name).toBe("Tresen");
  });
});

describe("notifyGuest: false", () => {
  it("keeps the cancellation mail back, and without the flag the mail goes out", async () => {
    const make = async () => {
      const email = uniqueEmail("still");
      const res = await request("/api/admin/reservations", {
        jar: owner,
        json: {
          guestFirstName: "Stefan",
          guestLastName: "Still",
          guestEmail: email,
          date: addDaysStr(todayStr(), 4),
          time: "12:00",
          partySize: 2,
          status: "confirmed",
          source: "phone",
          notifyGuest: false,
        },
      });
      expect(res.status, res.body).toBe(201);
      return { id: body<{ id: string }>(res).id, email };
    };
    const quiet = await make();
    const silenced = await request(`/api/admin/reservations/${quiet.id}`, { method: "PATCH", jar: owner, json: { status: "cancelled", notifyGuest: false } });
    expect(silenced.status, silenced.body).toBe(200);
    expect(body(silenced)).toMatchObject({ status: "cancelled", guestNotified: null });
    await expectNoMail(quiet.email);

    const loud = await make();
    const told = await request(`/api/admin/reservations/${loud.id}`, { method: "PATCH", jar: owner, json: { status: "cancelled" } });
    expect(body(told)).toMatchObject({ status: "cancelled", guestNotified: "cancelled" });
    expect((await waitForMail({ to: loud.email })).subject).toContain("storniert");
  });
});
