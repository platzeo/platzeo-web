/**
 * The audit log: every audited action leaves exactly one entry with the
 * right actor and without secrets; who may read it; filters and paging over
 * a year of entries; that nothing can change an entry; retention.
 *
 * Actions are made through the app's own routes. Two things can only be
 * checked by calling the pipeline inside the test process: the API key as an
 * actor (no write route accepts API keys yet) and the promise that a failing
 * hook never fails the action.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq, sql as dsql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr } from "@/lib/dates";
import type { ApiContext } from "@/lib/permissions/authorize";
import { tryLogin } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { TEST_DATABASE_URL, uniqueEmail } from "../helpers/env";
import { CRON_SECRET, auditMark, auditOf, auditSince, secretsIn, type AuditRow } from "../helpers/events";
import { createOwnedRestaurant, createUser, DEFAULT_PASSWORD } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";
import { mailLink, waitForMail } from "../helpers/mailpit";
import {
  buildRolesWorld,
  createScopedApiKey,
  enterRestaurant,
  pairDevice,
  sessionOf,
  type RolesWorld,
} from "../helpers/roles";

let world: RolesWorld;
let owner: CookieJar;
let manager: CookieJar;
let host: CookieJar;
let foreignOwner: CookieJar;
let a1: string;

beforeAll(async () => {
  await resetDb();
  world = await buildRolesWorld();
  a1 = world.a1.restaurant.id;
  owner = await sessionOf(world.members.restaurant_owner);
  manager = await sessionOf(world.members.manager);
  host = await sessionOf(world.members.host);
  foreignOwner = await sessionOf(world.foreignOwner);
}, 120_000);

/** Run one action and return the audit entries it produced. */
async function entriesOf(action: () => Promise<{ status: number; body: string }>, okStatus = [200, 201]) {
  const mark = await auditMark();
  const res = await action();
  expect(okStatus, res.body).toContain(res.status);
  return auditSince(mark);
}

function nameOf(user: { user: { firstName: string; lastName: string } }) {
  return `${user.user.firstName} ${user.user.lastName}`;
}

describe("one entry per action, with the right actor", () => {
  it("a person in the admin: tables, with a diff of what changed", async () => {
    const created = await entriesOf(() =>
      request("/api/admin/tables", { jar: manager, json: { name: "Fenster 9", minCapacity: 2, maxCapacity: 4 } }),
    );
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      action: "table.created",
      area: "tables",
      restaurantId: a1,
      organisationId: world.orgA.id,
      actorKind: "user",
      actorUserId: world.members.manager.user.id,
      actorName: nameOf(world.members.manager),
      actorVia: null,
      entityType: "table",
      entityLabel: "Fenster 9",
    });
    expect(created[0].summary).toBe("Tisch angelegt: Fenster 9");
    const tableId = created[0].entityId!;

    const renamed = await entriesOf(() =>
      request(`/api/admin/tables/${tableId}`, { jar: manager, method: "PUT", json: { name: "Fenster 10", maxCapacity: 6 } }),
    );
    expect(renamed).toHaveLength(1);
    expect(renamed[0].action).toBe("table.updated");
    expect(renamed[0].changes).toEqual(
      expect.arrayContaining([
        { field: "name", from: "Fenster 9", to: "Fenster 10" },
        { field: "maxCapacity", from: 4, to: 6 },
      ]),
    );

    const status = await entriesOf(() =>
      request(`/api/admin/tables/${tableId}`, { jar: host, method: "PUT", json: { status: "maintenance" } }),
    );
    expect(status.map((e) => [e.action, e.actorUserId])).toEqual([["table.status", world.members.host.user.id]]);
    expect(status[0].changes).toEqual([{ field: "status", from: "free", to: "maintenance" }]);

    // Saving the same values again changes nothing and records nothing.
    const same = await entriesOf(() =>
      request(`/api/admin/tables/${tableId}`, { jar: manager, method: "PUT", json: { name: "Fenster 10" } }),
    );
    expect(same).toEqual([]);

    const deleted = await entriesOf(() => request(`/api/admin/tables/${tableId}`, { jar: manager, method: "DELETE" }));
    expect(deleted.map((e) => e.action)).toEqual(["table.deleted"]);
  });

  it("a refused or failed request records nothing", async () => {
    const mark = await auditMark();
    expect((await request("/api/admin/tables", { jar: host, json: { name: "X", minCapacity: 1, maxCapacity: 2 } })).status).toBe(403);
    expect((await request("/api/admin/tables", { jar: manager, json: { name: "" } })).status).toBe(400);
    expect((await request(`/api/admin/tables/${randomUuid()}`, { jar: manager, method: "DELETE" })).status).toBe(404);
    expect(await auditSince(mark)).toEqual([]);
  });

  it("settings: one entry per field group that changed", async () => {
    const entries = await entriesOf(() =>
      request("/api/admin/restaurant", {
        jar: owner,
        method: "PUT",
        json: { description: "Neu beschrieben", maxAdvanceDays: 45 },
      }),
    );
    expect(entries.map((e) => e.action).sort()).toEqual(["settings.booking_rules.updated", "settings.profile.updated"]);
    const rules = entries.find((e) => e.action === "settings.booking_rules.updated")!;
    expect(rules.changes).toEqual([expect.objectContaining({ field: "maxAdvanceDays", to: 45 })]);
    expect(rules.area).toBe("settings");
  });

  it("a paired device: named with the person behind it", async () => {
    const device = await pairDevice(world.members.host.user.id, a1);
    const entries = await entriesOf(() =>
      request(`/api/admin/reservations/${world.a1.reservation.id}`, {
        bearer: device.token,
        method: "PATCH",
        json: { status: "seated" },
      }),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      action: "reservation.status",
      area: "reservations",
      actorKind: "device",
      actorId: device.deviceId,
      actorUserId: world.members.host.user.id,
      actorName: `Testgerät (${nameOf(world.members.host)})`,
      entityType: "reservation",
      entityId: world.a1.reservation.id,
    });
    expect(entries[0].summary).toMatch(/^Gast platziert: /);
    expect(entries[0].changes).toEqual([{ field: "status", from: "confirmed", to: "seated" }]);
  });

  it("a reservation: created, changed and cancelled, notes without their text", async () => {
    const email = uniqueEmail("audit-guest");
    const created = await entriesOf(() =>
      request("/api/admin/reservations", {
        jar: host,
        json: {
          guestFirstName: "Marlene",
          guestLastName: "Dietrichs",
          guestEmail: email,
          guestPhone: "+49 170 5550123",
          date: addDaysStr(todayStr(), 1),
          time: "19:00",
          partySize: 2,
          source: "phone",
          notifyGuest: false,
        },
      }),
    );
    const createdEntries = created.filter((e) => e.area === "reservations");
    expect(createdEntries.map((e) => e.action)).toEqual(["reservation.created"]);
    const id = createdEntries[0].entityId!;
    expect(createdEntries[0].entityLabel).toMatch(/^M\. Dietrichs, \d{2}\.\d{2}\. 19:00 Uhr, 2 Pers\.$/);

    const changed = await entriesOf(() =>
      request(`/api/admin/reservations/${id}`, {
        jar: host,
        method: "PATCH",
        json: { partySize: 3, time: "19:30", notes: "Allergie: Erdnüsse, Tisch am Fenster" },
      }),
    );
    expect(changed.map((e) => e.action)).toEqual(["reservation.updated"]);
    expect(changed[0].changes).toEqual(
      expect.arrayContaining([
        { field: "partySize", from: 2, to: 3 },
        { field: "time", from: "19:00", to: "19:30" },
        { field: "notes", from: null, to: "(geändert)" },
      ]),
    );

    const cancelled = await entriesOf(() =>
      request(`/api/admin/reservations/${id}`, { jar: host, method: "PATCH", json: { status: "cancelled" } }),
    );
    expect(cancelled.map((e) => e.action)).toEqual(["reservation.cancelled"]);

    // Recognisable, and no more of the guest than that.
    const all = [...createdEntries, ...changed, ...cancelled];
    expect(secretsIn(all, [email, "5550123", "Marlene", "Erdnüsse"])).toEqual([]);
  });

  it("a guest: booking online and cancelling through the manage link", async () => {
    const home = await createOwnedRestaurant();
    const email = uniqueEmail("online-guest");
    const mark = await auditMark();
    const booked = await request(`/api/booking/${home.restaurant.slug}/reserve`, {
      json: { date: addDaysStr(todayStr(), 2), time: "18:00", partySize: 2, firstName: "Jonas", lastName: "Becker", email },
    });
    expect(booked.status, booked.body).toBe(201);
    const reservationId = booked.json<{ id: string }>().id;
    const created = (await auditSince(mark)).filter((e) => e.restaurantId === home.restaurant.id);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      action: "reservation.created",
      actorKind: "guest",
      actorName: "J. Becker",
      actorUserId: null,
      restaurantId: home.restaurant.id,
      entityId: reservationId,
    });
    expect(created[0].meta).toMatchObject({ source: "online" });

    const token = randomBytes(24).toString("base64url");
    await db.insert(schema.reservationManageTokens).values({
      reservationId,
      token: createHash("sha256").update(token).digest("hex"),
    });
    const cancelled = await entriesOf(() =>
      request(`/api/booking/${home.restaurant.slug}/manage`, { json: { token, action: "cancel" } }),
    );
    expect(cancelled).toHaveLength(1);
    expect(cancelled[0]).toMatchObject({ action: "reservation.cancelled", actorKind: "guest", actorName: "J. Becker" });
    expect(secretsIn([...created, ...cancelled], [email, token])).toEqual([]);
  });

  it("the system: an unconfirmed booking expires in the cron", async () => {
    const strict = await createOwnedRestaurant({ requireEmailVerification: true });
    const booked = await request(`/api/booking/${strict.restaurant.slug}/reserve`, {
      json: { date: addDaysStr(todayStr(), 2), time: "18:30", partySize: 2, firstName: "Vera", lastName: "Wartend", email: uniqueEmail("expire") },
    });
    expect(booked.status, booked.body).toBe(201);
    const reservationId = booked.json<{ id: string }>().id;
    const [first] = await auditOf(strict.restaurant.id, "reservation.created");
    expect(first.summary).toContain("E-Mail-Bestätigung steht aus");

    await db
      .update(schema.bookingVerifications)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.bookingVerifications.reservationId, reservationId));
    const entries = await entriesOf(() =>
      request("/api/cron/reminders", { headers: { Authorization: `Bearer ${CRON_SECRET}` } }),
    );
    const expired = entries.filter((e) => e.entityId === reservationId);
    expect(expired).toHaveLength(1);
    expect(expired[0]).toMatchObject({
      action: "reservation.expired",
      actorKind: "system",
      actorId: "cron",
      actorUserId: null,
      restaurantId: strict.restaurant.id,
    });
    expect(expired[0].changes).toEqual([{ field: "status", from: "pending", to: "cancelled" }]);

    // A second run finds nothing to do and adds nothing.
    const again = await entriesOf(() =>
      request("/api/cron/reminders", { headers: { Authorization: `Bearer ${CRON_SECRET}` } }),
    );
    expect(again.filter((e) => e.entityId === reservationId)).toEqual([]);
  });

  it("platform staff inside a restaurant are shown as such", async () => {
    const admin = await sessionOf(world.platformAdmin);
    const entered = await entriesOf(async () => {
      const status = await enterRestaurant(admin, a1);
      return { status, body: "" };
    });
    expect(entered).toHaveLength(1);
    expect(entered[0]).toMatchObject({
      action: "access.entered",
      area: "access",
      restaurantId: a1,
      actorKind: "user",
      actorUserId: world.platformAdmin.user.id,
    });
    expect(entered[0].summary).toContain("Plattform-Admin");

    const inside = await entriesOf(() =>
      request("/api/admin/tables", { jar: admin, json: { name: "Admin-Tisch", minCapacity: 1, maxCapacity: 2 } }),
    );
    expect(inside).toHaveLength(1);
    expect(inside[0]).toMatchObject({ action: "table.created", actorVia: "impersonation", actorUserId: world.platformAdmin.user.id });

    const left = await entriesOf(() => request("/api/platform/impersonate/clear", { jar: admin, method: "POST", json: {} }));
    expect(left.map((e) => e.action)).toEqual(["access.left"]);
  });

  it("an organisation owner inside a restaurant of the organisation", async () => {
    const orgOwner = await sessionOf(world.orgOwner);
    expect(await enterRestaurant(orgOwner, a1)).toBe(200);
    const entries = await entriesOf(() =>
      request("/api/admin/tables", { jar: orgOwner, json: { name: "Org-Tisch", minCapacity: 1, maxCapacity: 2 } }),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ actorVia: "organisation", actorUserId: world.orgOwner.user.id });
  });

  it("a platform action on a tenant lands in that tenant's log", async () => {
    const admin = await sessionOf(world.platformAdmin);
    const target = world.a2.restaurant.id;
    const entries = await entriesOf(() =>
      // A lock takes a reason; the owner reads it on the locked page.
      request(`/api/platform/restaurants/${target}/status`, {
        jar: admin,
        method: "PATCH",
        json: { status: "suspended", reason: "Prüfung der Betreiberdaten" },
      }),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      action: "platform.restaurant.status",
      area: "platform",
      restaurantId: target,
      actorUserId: world.platformAdmin.user.id,
      actorVia: "platform",
    });
    expect(entries[0].changes).toEqual([
      { field: "status", from: "active", to: "suspended" },
      { field: "lockReason", from: null, to: "Prüfung der Betreiberdaten" },
    ]);
    await request(`/api/platform/restaurants/${target}/status`, { jar: admin, method: "PATCH", json: { status: "active" } });
  });
});

describe("team, devices, keys: recorded without their secrets", () => {
  it("API key, webhook, device pairing", async () => {
    const mark = await auditMark();

    const key = await request("/api/admin/api-keys", { jar: owner, json: { name: "Kasse" } });
    expect(key.status, key.body).toBe(201);
    const keyBody = key.json<Record<string, unknown>>();
    const plainKey = String(Object.values(keyBody).find((v) => typeof v === "string" && v.startsWith("plz_")) ?? "");
    expect(plainKey).toMatch(/^plz_/);

    const hook = await request("/api/admin/webhooks", {
      jar: owner,
      json: {
        name: "Kassensystem",
        url: "https://hooks.example.com/platzeo",
        events: ["reservation.created"],
        headers: { "X-Auth": "sehr-geheimer-header-wert" },
      },
    });
    expect(hook.status, hook.body).toBe(201);
    const hookBody = hook.json<{ id: string; secret?: string }>();
    const rotated = await request(`/api/admin/webhooks/${hookBody.id}/rotate-secret`, { jar: owner, method: "POST", json: {} });
    expect(rotated.status, rotated.body).toBe(200);
    const newSecret = String(rotated.json<{ secret?: string }>().secret ?? "");

    const pairing = await request("/api/admin/staff-app/generate", {
      jar: owner,
      json: { userId: world.members.host.user.id },
    });
    expect(pairing.status, pairing.body).toBe(200);
    const pairingToken = String(
      Object.values(pairing.json<Record<string, unknown>>()).find((v) => typeof v === "string" && v.length >= 32) ?? "",
    );

    const revoked = await request(`/api/admin/api-keys/${String(keyBody.id)}`, { jar: owner, method: "DELETE" });
    expect(revoked.status, revoked.body).toBe(200);

    const entries = await auditSince(mark);
    expect(entries.map((e) => e.action)).toEqual([
      "apikey.created",
      "webhook.created",
      "webhook.secret.rotated",
      "device.pairing.created",
      "apikey.revoked",
    ]);
    expect(entries.every((e) => e.actorUserId === world.members.restaurant_owner.user.id && e.restaurantId === a1)).toBe(true);
    expect(entries[0].entityLabel).toBe("Kasse");
    expect(entries[0].area).toBe("integrations");
    expect(entries[3].area).toBe("devices");

    expect(
      secretsIn(entries, [plainKey, hookBody.secret ?? "", newSecret, pairingToken, "sehr-geheimer-header-wert"].filter(Boolean)),
    ).toEqual([]);
  });

  it("team: invited, accepted, role changed, removed", async () => {
    const email = uniqueEmail("neu-im-team");
    const invitedEntries = await entriesOf(() =>
      request("/api/admin/team", { jar: owner, json: { firstName: "Nora", lastName: "Neu", email, role: "host" } }),
    );
    expect(invitedEntries.map((e) => e.action)).toEqual(["team.invitation.sent"]);
    expect(invitedEntries[0]).toMatchObject({ area: "team", entityType: "invitation", entityLabel: "Nora Neu" });
    expect(invitedEntries[0].changes).toEqual([{ field: "role", from: null, to: "Empfang" }]);

    // The person accepts through the link of the mail; only then is there a member.
    const invitation = await waitForMail({ to: email, subject: "Einladung ins Team" });
    const token = new URL(mailLink(invitation, "/invite/team")).searchParams.get("token")!;
    const added = await entriesOf(() =>
      request("/api/auth/team-invitation", {
        method: "POST",
        json: { token, action: "accept", password: "Ein-gutes-Passwort-2026" },
      }),
    );
    expect(added.map((e) => e.action)).toEqual(["team.invitation.accepted"]);
    expect(added[0]).toMatchObject({
      area: "team",
      entityType: "user",
      entityLabel: "Nora Neu",
      actorName: "Nora Neu",
      restaurantId: a1,
    });
    const userId = added[0].entityId!;

    const changed = await entriesOf(() =>
      request(`/api/admin/team/${userId}`, { jar: owner, method: "PATCH", json: { role: "manager" } }),
    );
    expect(changed.map((e) => e.action)).toEqual(["team.member.role_changed"]);
    expect(changed[0].changes).toEqual([{ field: "role", from: "Empfang", to: "Manager" }]);

    const removed = await entriesOf(() => request(`/api/admin/team/${userId}`, { jar: owner, method: "DELETE" }));
    expect(removed.map((e) => e.action)).toEqual(["team.member.removed"]);
    expect(secretsIn([...invitedEntries, ...added, ...changed, ...removed], [email, token])).toEqual([]);
  });

  it("device: locked with the reason, by whom", async () => {
    const device = await pairDevice(world.members.host.user.id, a1);
    const entries = await entriesOf(() =>
      request(`/api/admin/staff-app/devices/${device.deviceId}`, {
        jar: owner,
        method: "PATCH",
        json: { locked: true, reason: "Im Gastraum verloren" },
      }),
    );
    expect(entries.map((e) => e.action)).toEqual(["device.locked"]);
    expect(entries[0]).toMatchObject({ entityType: "device", entityId: device.deviceId });
    expect(JSON.stringify(entries[0].changes)).toContain("Im Gastraum verloren");
    expect(secretsIn(entries, [device.token])).toEqual([]);
  });
});

describe("sign-ins", () => {
  it("records a sign-in and failed attempts on an account, never the password, and not without limit", async () => {
    const person = await createUser({ role: "host", restaurantId: a1, firstName: "Lena", lastName: "Login" });
    const mark = await auditMark();

    const wrong = "Ganz-Falsches-Passwort-1";
    for (let i = 0; i < 7; i++) expect((await tryLogin(person.email, `${wrong}${i}`)).ok).toBe(false);
    // An address nobody has an account for leaves no trace.
    expect((await tryLogin(uniqueEmail("niemand"), wrong)).ok).toBe(false);
    expect((await tryLogin(person.email, DEFAULT_PASSWORD)).ok).toBe(true);

    // The failed ones are written without waiting for them.
    let entries: AuditRow[] = [];
    for (let i = 0; i < 30; i++) {
      entries = (await auditSince(mark)).filter((e) => e.action.startsWith("auth."));
      if (entries.some((e) => e.action === "auth.login") && entries.filter((e) => e.action === "auth.login_failed").length >= 5) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const failed = entries.filter((e) => e.action === "auth.login_failed");
    expect(failed).toHaveLength(5);
    expect(failed[0]).toMatchObject({
      area: "access",
      actorKind: "unknown",
      actorUserId: null,
      restaurantId: null,
      entityType: "user",
      entityId: person.user.id,
      entityLabel: "Lena Login",
    });
    const ok = entries.filter((e) => e.action === "auth.login");
    expect(ok).toHaveLength(1);
    expect(ok[0]).toMatchObject({ actorKind: "user", actorUserId: person.user.id, actorName: "Lena Login" });
    expect(secretsIn(entries, [wrong, DEFAULT_PASSWORD, "niemand"])).toEqual([]);

    // The owner of the restaurant the person works in sees them.
    const page = await request(`/api/admin/audit?area=access&person=${person.user.id}`, { jar: owner });
    const listed = page.json<{ entries: { action: string }[] }>().entries.map((e) => e.action);
    expect(listed.filter((a) => a === "auth.login_failed")).toHaveLength(5);
    expect(listed).toContain("auth.login");
    // The owner of another restaurant does not.
    const elsewhere = await request(`/api/admin/audit?person=${person.user.id}`, { jar: foreignOwner });
    expect(elsewhere.json<{ entries: unknown[] }>().entries).toEqual([]);
  });
});

describe("reading the log", () => {
  it("is for roles with audit.read, and never for a device", async () => {
    expect((await request("/api/admin/audit")).status).toBe(401);
    expect((await request("/api/admin/audit", { jar: owner })).status).toBe(200);
    expect((await request("/api/admin/audit", { jar: manager })).status).toBe(403);
    expect((await request("/api/admin/audit", { jar: host })).status).toBe(403);
    const device = await pairDevice(world.members.restaurant_owner.user.id, a1);
    expect((await request("/api/admin/audit", { bearer: device.token })).status).toBe(403);
  });

  it("shows a restaurant only its own entries", async () => {
    const mine = await request("/api/admin/audit?limit=100", { jar: owner });
    const entries = mine.json<{ entries: { restaurantId: string | null; action: string }[] }>().entries;
    expect(entries.length).toBeGreaterThan(5);
    expect(entries.every((e) => e.restaurantId === a1 || e.restaurantId === null)).toBe(true);

    const theirs = await request("/api/admin/audit?limit=100", { jar: foreignOwner });
    const foreign = theirs.json<{ entries: { restaurantId: string | null; summary: string }[] }>().entries;
    expect(foreign.every((e) => e.restaurantId === world.b1.restaurant.id || e.restaurantId === null)).toBe(true);
    expect(JSON.stringify(foreign)).not.toContain("Fenster 10");
    expect(JSON.stringify(foreign)).not.toContain(a1);

    // No parameter widens the scope.
    const forced = await request(`/api/admin/audit?restaurant=${a1}&restaurantId=${a1}&organisation=${world.orgA.id}`, {
      jar: foreignOwner,
    });
    expect(JSON.stringify(forced.json())).not.toContain(a1);
  });

  it("the platform sees everything and can narrow it down; nobody else can", async () => {
    const admin = await sessionOf(world.platformAdmin);
    const support = await sessionOf(world.platformSupport);
    expect((await request("/api/platform/audit", { jar: owner })).status).toBe(403);
    expect((await request("/api/platform/audit", { jar: await sessionOf(world.orgOwner) })).status).toBe(403);
    expect((await request("/api/platform/audit", { jar: support })).status).toBe(200);

    const all = await request("/api/platform/audit?limit=100&targets=1", { jar: admin });
    expect(all.status).toBe(200);
    const body = all.json<{
      entries: { restaurantId: string | null; restaurantName?: string | null }[];
      targets: { restaurants: { id: string }[]; organisations: { id: string }[] };
    }>();
    const seen = new Set(body.entries.map((e) => e.restaurantId));
    expect(seen.has(a1)).toBe(true);
    expect(body.targets.restaurants.map((r) => r.id)).toEqual(expect.arrayContaining([a1, world.b1.restaurant.id]));
    expect(body.targets.organisations.map((o) => o.id)).toEqual(expect.arrayContaining([world.orgA.id, world.orgB.id]));
    expect(body.entries.find((e) => e.restaurantId === a1)?.restaurantName).toBe(world.a1.restaurant.name);

    const narrowed = await request(`/api/platform/audit?restaurant=${a1}&limit=100`, { jar: admin });
    expect(narrowed.json<{ entries: { restaurantId: string }[] }>().entries.every((e) => e.restaurantId === a1)).toBe(true);
    const byOrg = await request(`/api/platform/audit?organisation=${world.orgB.id}&limit=100`, { jar: admin });
    expect(byOrg.json<{ entries: { organisationId: string }[] }>().entries.every((e) => e.organisationId === world.orgB.id)).toBe(true);
  });

  it("filters by area, person, dates and text", async () => {
    type Listed = { entries: { area: string; actorUserId: string | null; summary: string; createdAt: string }[]; people?: { id: string; name: string }[] };
    const byArea = (await request("/api/admin/audit?area=tables&limit=100&people=1", { jar: owner })).json<Listed>();
    expect(byArea.entries.length).toBeGreaterThan(0);
    expect(byArea.entries.every((e) => e.area === "tables")).toBe(true);
    expect(byArea.people?.map((p) => p.id)).toEqual(
      expect.arrayContaining([world.members.manager.user.id, world.platformAdmin.user.id]),
    );

    const byPerson = (
      await request(`/api/admin/audit?person=${world.members.manager.user.id}&limit=100`, { jar: owner })
    ).json<Listed>();
    expect(byPerson.entries.length).toBeGreaterThan(0);
    expect(byPerson.entries.every((e) => e.actorUserId === world.members.manager.user.id)).toBe(true);

    const text = (await request(`/api/admin/audit?q=${encodeURIComponent("fenster 10")}`, { jar: owner })).json<Listed>();
    expect(text.entries.length).toBeGreaterThan(0);
    expect(text.entries.every((e) => /Fenster 10/.test(e.summary))).toBe(true);
    // A pattern character is text, not a wildcard.
    expect((await request("/api/admin/audit?q=%25%25", { jar: owner })).json<Listed>().entries).toEqual([]);

    const today = todayStr();
    const sinceToday = (await request(`/api/admin/audit?from=${today}&to=${today}&limit=100`, { jar: owner })).json<Listed>();
    expect(sinceToday.entries.length).toBeGreaterThan(0);
    const before = (await request(`/api/admin/audit?to=${addDaysStr(today, -1)}`, { jar: owner })).json<Listed>();
    expect(before.entries).toEqual([]);

    // Nonsense in the query is ignored, not an error.
    expect((await request("/api/admin/audit?area=nope&person=1&from=gestern&cursor=xyz&limit=-5", { jar: owner })).status).toBe(200);
  });

  it("pages through a year of entries without gaps or repeats, quickly", async () => {
    const quiet = await createOwnedRestaurant();
    const jar = await sessionOf(quiet.owner);
    const total = 12_000;
    const now = Date.now();
    // A little under a year, so the retention test further down leaves these alone.
    const year = 360 * 86_400_000;
    for (let offset = 0; offset < total; offset += 2_000) {
      await db.insert(schema.auditLog).values(
        Array.from({ length: 2_000 }, (_, i) => {
          const n = offset + i;
          return {
            // Oldest first, like real life; several entries share a timestamp.
            createdAt: new Date(now - year + Math.floor(n / 3) * Math.floor(year / (total / 3))),
            restaurantId: quiet.restaurant.id,
            area: n % 5 === 0 ? "tables" : "reservations",
            action: n % 5 === 0 ? "table.status" : "reservation.status",
            actorKind: "user",
            actorUserId: quiet.owner.user.id,
            actorName: "Test Inhaber",
            summary: `Eintrag ${n}`,
          };
        }),
      );
    }

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    let slowest = 0;
    let previous = Number.POSITIVE_INFINITY;
    do {
      const started = Date.now();
      const res = await request(`/api/admin/audit?limit=100${cursor ? `&cursor=${cursor}` : ""}`, { jar });
      slowest = Math.max(slowest, Date.now() - started);
      expect(res.status).toBe(200);
      const body = res.json<{ entries: { summary: string; createdAt: string }[]; nextCursor: string | null }>();
      for (const entry of body.entries) {
        const at = Date.parse(entry.createdAt);
        expect(at).toBeLessThanOrEqual(previous);
        previous = at;
        seen.push(entry.summary);
      }
      cursor = body.nextCursor;
      pages += 1;
    } while (cursor && pages < 200);

    // The owner's own sign-in is in the list as well.
    const inserted = seen.filter((summary) => summary.startsWith("Eintrag "));
    expect(inserted).toHaveLength(total);
    expect(new Set(inserted).size).toBe(total);
    expect(seen.length - inserted.length).toBeLessThanOrEqual(2);
    expect(pages).toBeGreaterThanOrEqual(total / 100);
    expect(pages).toBeLessThanOrEqual(total / 100 + 1);
    // The last page costs what the first one does.
    expect(slowest).toBeLessThan(1_500);

    const filtered = await request("/api/admin/audit?area=tables&q=Eintrag%2011995", { jar });
    expect(filtered.json<{ entries: { summary: string }[] }>().entries.map((e) => e.summary)).toEqual(["Eintrag 11995"]);
  }, 120_000);
});

describe("append-only", () => {
  it("has no route that changes or deletes entries", async () => {
    for (const path of ["/api/admin/audit", "/api/platform/audit"]) {
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
        const res = await request(path, { jar: owner, method, json: {} });
        expect(res.status, `${method} ${path}`).toBe(405);
      }
    }
  });

  it("the database refuses an update", async () => {
    const [entry] = await auditOf(a1);
    await expect(
      db.update(schema.auditLog).set({ summary: "umgeschrieben" }).where(eq(schema.auditLog.id, entry.id)),
    ).rejects.toThrow();
    const [after] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.id, entry.id));
    expect(after.summary).toBe(entry.summary);
  });
});

describe("retention", () => {
  it("the nightly job deletes what is past its time and nothing else", async () => {
    const home = await createOwnedRestaurant();
    const id = home.restaurant.id;
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
    const row = (summary: string, area: string, action: string, days: number) => ({
      createdAt: daysAgo(days),
      restaurantId: id,
      area,
      action,
      actorKind: "user",
      actorName: "Test",
      summary,
    });
    await db.insert(schema.auditLog).values([
      row("guest, 13 months", "reservations", "reservation.created", 400),
      row("guest, 11 months", "reservations", "reservation.created", 330),
      row("loyalty, 13 months", "loyalty", "loyalty.stamped", 400),
      row("sign-in, 100 days", "access", "auth.login", 100),
      row("failed sign-in, 100 days", "access", "auth.login_failed", 100),
      row("sign-in, 80 days", "access", "auth.login", 80),
      row("entered, 100 days", "access", "access.entered", 100),
      row("settings, 13 months", "settings", "settings.hours.updated", 400),
      row("team, 25 months", "team", "team.member.removed", 760),
      row("billing, 23 months", "billing", "billing.cancelled", 700),
    ]);
    await db.insert(schema.realtimeEvents).values([
      { restaurantId: id, topic: "table", action: "table.status", permission: "tables.read", createdAt: daysAgo(2) },
      { restaurantId: id, topic: "table", action: "table.status", permission: "tables.read", createdAt: new Date(Date.now() - 3_600_000) },
    ]);
    const [oldOutbox] = await db
      .insert(schema.pushOutbox)
      .values([
        { restaurantId: id, kind: "reservation.created", status: "done", createdAt: daysAgo(8) },
        { restaurantId: id, kind: "reservation.created", status: "done", createdAt: daysAgo(6) },
      ])
      .returning();
    await db.insert(schema.pushDeliveries).values({
      outboxId: oldOutbox.id,
      deviceId: randomUuid(),
      transport: "fake",
      status: "sent",
      body: "A. Alt · 19:00 Uhr · 2 Personen",
    });

    const res = await request("/api/cron/events?job=prune", { headers: { Authorization: `Bearer ${CRON_SECRET}` } });
    expect(res.status, res.body).toBe(200);
    expect(res.json()).toMatchObject({ job: "prune", auditGuest: 2, auditSignin: 2, auditBusiness: 1, realtime: 1, push: 1 });

    expect((await auditOf(id)).map((e) => e.summary).sort()).toEqual(
      ["billing, 23 months", "entered, 100 days", "guest, 11 months", "settings, 13 months", "sign-in, 80 days"].sort(),
    );
    expect(await db.select().from(schema.realtimeEvents).where(eq(schema.realtimeEvents.restaurantId, id))).toHaveLength(1);
    expect(await db.select().from(schema.pushOutbox).where(eq(schema.pushOutbox.restaurantId, id))).toHaveLength(1);
    expect(await db.select().from(schema.pushDeliveries).where(eq(schema.pushDeliveries.outboxId, oldOutbox.id))).toEqual([]);

    // Running it again changes nothing.
    const again = await request("/api/cron/events?job=prune", { headers: { Authorization: `Bearer ${CRON_SECRET}` } });
    expect(again.json()).toMatchObject({ auditGuest: 0, auditSignin: 0, auditBusiness: 0, realtime: 0, push: 0 });
  });

  it("the cron routes want the cron secret", async () => {
    expect((await request("/api/cron/events")).status).toBe(401);
    expect((await request("/api/cron/events?job=prune", { headers: { Authorization: "Bearer falsch" } })).status).toBe(401);
    expect((await request("/api/cron/events?job=nope", { headers: { Authorization: `Bearer ${CRON_SECRET}` } })).status).toBe(400);
  });
});

describe("the pipeline itself, called in the test process", () => {
  // The app code runs here against the test database, like the billing tests do.
  async function pipeline() {
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    const [{ recordEvent }, appDb] = await Promise.all([import("@/lib/events/record"), import("@/lib/db")]);
    return { recordEvent, appDb: appDb.db };
  }

  it("names an API key as the actor", async () => {
    const { recordEvent } = await pipeline();
    const key = await createScopedApiKey(a1, ["reservations.create"], world.members.restaurant_owner.user.id);
    const ctx = {
      actor: { kind: "api_key", userId: world.members.restaurant_owner.user.id, deviceId: null, apiKeyId: key.id, clientId: null },
      permissions: new Set(["reservations.create"]),
      can: () => true,
      user: null,
      restaurantId: a1,
      organisationId: world.orgA.id,
      via: "api_key",
    } as unknown as ApiContext;

    const mark = await auditMark();
    await recordEvent(ctx, {
      action: "reservation.created",
      entity: { type: "reservation", id: world.a1.reservation.id, label: "A. Schnittstelle, 01.01. 19:00 Uhr, 2 Pers." },
    });
    const entries = await auditSince(mark);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      actorKind: "api_key",
      actorId: key.id,
      actorName: "API-Schlüssel „Testschlüssel“",
      actorVia: "api_key",
      restaurantId: a1,
    });
    expect(secretsIn(entries, [key.key])).toEqual([]);
  });

  it("never fails the action it is called from, and rolls back with it", async () => {
    const { recordEvent, appDb } = await pipeline();
    const mark = await auditMark();

    // A hook that cannot be written (the restaurant id is not a uuid) inside
    // a transaction: the transaction still commits its own work.
    const name = `Hook-Test ${randomBytes(4).toString("hex")}`;
    await appDb.transaction(async (tx) => {
      await tx.insert(schema.areas).values({ restaurantId: a1, name });
      await expect(
        recordEvent({ system: "system" }, { action: "area.created", restaurantId: "kein-uuid", entity: { type: "area", label: name } }, tx),
      ).resolves.toBeUndefined();
    });
    expect(await db.select().from(schema.areas).where(and(eq(schema.areas.restaurantId, a1), eq(schema.areas.name, name)))).toHaveLength(1);
    expect(await auditSince(mark)).toEqual([]);

    // The other way round: the action rolls back, and its audit entry, its
    // realtime event and its push notification go with it.
    const reservationId = world.a1.reservation.id;
    await expect(
      appDb.transaction(async (tx) => {
        await recordEvent(
          { system: "system" },
          {
            action: "reservation.created",
            restaurantId: a1,
            entity: { type: "reservation", id: reservationId, label: "rolled back" },
            push: {
              kind: "reservation.created",
              reservationId,
              payload: { guestName: "R. Back", date: todayStr(), time: "20:00", partySize: 2 },
            },
          },
          tx,
        );
        throw new Error("the action failed after the hook");
      }),
    ).rejects.toThrow("the action failed");
    expect((await auditSince(mark)).filter((e) => e.entityLabel === "rolled back")).toEqual([]);
    const queued = await db
      .select()
      .from(schema.pushOutbox)
      .where(and(eq(schema.pushOutbox.reservationId, reservationId), dsql`${schema.pushOutbox.payload}->>'guestName' = 'R. Back'`));
    expect(queued).toEqual([]);

    // An update that changed nothing records nothing.
    await recordEvent({ system: "system" }, { action: "table.updated", restaurantId: a1, changes: [] });
    expect(await auditSince(mark)).toEqual([]);

    // Without a transaction it writes on its own.
    await recordEvent({ system: "stripe" }, { action: "billing.state.changed", restaurantId: null, organisationId: world.orgA.id, summary: "Zahlung fehlgeschlagen" });
    const entries = await auditSince(mark);
    expect(entries.map((e) => [e.action, e.actorKind, e.actorId, e.actorName])).toEqual([
      ["billing.state.changed", "system", "stripe", "Stripe"],
    ]);
    // An organisation-level billing entry shows in the log of its restaurants.
    const listed = await request("/api/admin/audit?area=billing", { jar: owner });
    expect(listed.json<{ entries: { summary: string }[] }>().entries.map((e) => e.summary)).toContain("Zahlung fehlgeschlagen");
    const elsewhere = await request("/api/admin/audit?area=billing", { jar: foreignOwner });
    expect(JSON.stringify(elsewhere.json())).not.toContain("Zahlung fehlgeschlagen");
  });

  it("every write route of the admin, the platform and billing is hooked or listed as deliberately not logged", async () => {
    const { ROUTE_MANIFEST } = await import("@/lib/permissions/route-manifest");
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { WEB_DIR } = await import("../../scripts/test-env.mjs");

    // Writes that change nothing worth an entry. Keep in step with the list
    // in .full-pass/findings/events.md.
    const NOT_LOGGED = new Set([
      "POST /api/admin/loyalty/cards/[id]/resend-email", // sends a mail, changes nothing
      "POST /api/admin/loyalty/scan", // looks a card up
      "POST /api/admin/import", // a file waits, nothing is imported yet
      "DELETE /api/admin/import/[id]", // throws that file away
      "POST /api/admin/import/[id]/check", // says what the import would do
      "POST /api/admin/import/[id]/start", // the job records it with its numbers (lib/import/job.ts)
      "POST /api/admin/guests/[id]/merge", // recorded in lib/guests/merge.ts
      "POST /api/admin/custom-domain/check", // looks at the DNS entry; a change it finds is recorded in lib/custom-domain
      "POST /api/admin/me/restaurant", // switches the caller's own active restaurant
      "POST /api/admin/webhooks/[id]/test", // sends a test request, changes nothing
      "POST /api/admin/events/image", // stores a picture; the event that takes it is logged when it is saved
      "POST /api/admin/resources/image",
      "POST /api/admin/support/tickets", // a ticket lives in the helpdesk, which keeps its own history
      "POST /api/admin/support/tickets/[id]",
      "PATCH /api/admin/support/tickets/[id]",
      "PUT /api/admin/staff-app/push/token", // device plumbing
      "DELETE /api/admin/staff-app/push/token",
      "PATCH /api/admin/staff-app/push/preferences", // a device's own notification settings
      "POST /api/billing/plan/preview", // a preview
      "POST /api/billing/sync", // the state change it causes is recorded where it is applied
      "POST /api/billing/webhook", // recorded where the state changes (lib/billing)
      "POST /api/platform/documentation/articles", // help content of the platform, no tenant data
      "PUT /api/platform/documentation/articles/[id]",
      "DELETE /api/platform/documentation/articles/[id]",
      "POST /api/platform/documentation/categories",
      "PUT /api/platform/documentation/categories/[id]",
      "DELETE /api/platform/documentation/categories/[id]",
    ]);

    const missing: string[] = [];
    const files = new Map<string, string>();
    for (const entry of ROUTE_MANIFEST) {
      if (entry.method === "GET") continue;
      const key = `${entry.method} ${entry.path}`;
      if (NOT_LOGGED.has(key)) continue;
      const file = join(WEB_DIR, "app", ...entry.path.split("/").filter(Boolean), "route.ts");
      if (!files.has(file)) files.set(file, readFileSync(file, "utf8"));
      const source = files.get(file)!;
      // The route records itself, or hands over to a helper that does.
      // (`by: ctx` hands the actor to a lib function that records, e.g. issueCard.)
      if (!/record(Event|Events|Reservation\w+|AccessEvent|\w*Audit\w*)\(|@\/lib\/events|@\/lib\/api-v1-(reservations|webhooks)|@\/lib\/custom-domain"|\bby: ctx\b/.test(source)) missing.push(key);
    }
    expect(missing, "these write methods neither record an event nor are listed as not logged").toEqual([]);
  });
});

function randomUuid(): string {
  const hex = randomBytes(16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`;
}
