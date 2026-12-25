/**
 * Archiving a restaurant and restoring it (finding "Archiving a restaurant
 * is not built" of the organisation work), over real HTTP:
 *
 *  - who may do it (the organisation's owner and the platform), and that it
 *    has to be said out loud;
 *  - nothing is deleted, the place in the plan is free, a restaurant that
 *    was over the limit comes back;
 *  - no online booking of any kind, while a guest's existing booking can
 *    still be looked at and cancelled and its reminder still goes out;
 *  - the admin can only be looked at, by owners, staff and staff-app
 *    devices alike, except for the bookings that exist
 *    (archived-bookings.api.test.ts has that part);
 *  - restoring needs a free place in the plan and puts the old status back.
 */
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr } from "@/lib/dates";
import { forgetLogins, login } from "../helpers/auth";
import { createOrg, createOrgRestaurant } from "../helpers/billing";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail, uniqueSlug } from "../helpers/env";
import { CRON_SECRET, auditMark, auditSince, guestMailSettled } from "../helpers/events";
import { createPlatformAdmin, createUser, type TestUser } from "../helpers/fixtures";
import { request, tenantRequest, type CookieJar, type TestResponse } from "../helpers/http";
import { mailLink, toTestUrl, waitForMail } from "../helpers/mailpit";
import { enterRestaurant, pairDevice } from "../helpers/roles";

type Restaurant = typeof schema.restaurants.$inferSelect;

const json = <T = Record<string, unknown>>(res: TestResponse) => res.json<T>();
const archivePath = (id: string) => `/api/platform/restaurants/${id}/archive`;
const restorePath = (id: string) => `/api/platform/restaurants/${id}/restore`;
const archive = (jar: CookieJar, id: string, body: unknown = { confirm: true }) =>
  request(archivePath(id), { method: "POST", jar, json: body });
const restore = (jar: CookieJar, id: string) => request(restorePath(id), { method: "POST", jar, json: {} });
const open = (jar: CookieJar, restaurantId: string) =>
  request("/api/admin/me/restaurant", { method: "POST", jar, json: { restaurantId } });

async function row(id: string): Promise<Restaurant> {
  const [r] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.id, id));
  return r;
}

async function member(restaurantId: string, role: "restaurant_owner" | "manager" | "host", orgId: string) {
  const user = await createUser({ role: "viewer", orgId, lastName: role });
  await db.insert(schema.userRestaurants).values({ userId: user.user.id, restaurantId, role });
  return user;
}

/** A Pro organisation (two restaurants) with its owner, two restaurants and staff in the first. */
async function world() {
  const org = await createOrg({ plan: "pro" });
  const first = (await createOrgRestaurant(org.id, { name: `Erstes Haus ${uniqueSlug("a")}` })).restaurant;
  const second = (await createOrgRestaurant(org.id, { name: `Zweites Haus ${uniqueSlug("b")}` })).restaurant;
  const orgOwner = await createUser({ role: "org_owner", orgId: org.id });
  const owner = await member(first.id, "restaurant_owner", org.id);
  const manager = await member(first.id, "manager", org.id);
  const host = await member(first.id, "host", org.id);
  forgetLogins();
  return {
    org,
    first,
    second,
    orgOwner,
    owner,
    manager,
    host,
    orgOwnerJar: await login(orgOwner.email, orgOwner.password),
  };
}

let admin: TestUser;
let adminJar: CookieJar;

beforeAll(async () => {
  await resetDb();
  forgetLogins();
  admin = await createPlatformAdmin();
  adminJar = await login(admin.email, admin.password);
}, 120_000);

describe("who may archive a restaurant", () => {
  it("is the organisation's owner and the platform, and only with a confirmation", async () => {
    const w = await world();
    const other = await createOrg({ plan: "pro" });
    const foreignOwner = await createUser({ role: "org_owner", orgId: other.id });

    for (const person of [w.owner, w.manager, w.host]) {
      const jar = await login(person.email, person.password);
      expect((await archive(jar, w.first.id)).status, person.user.lastName).toBe(403);
      expect((await request(archivePath(w.first.id), { jar })).status, person.user.lastName).toBe(403);
      expect((await restore(jar, w.first.id)).status, person.user.lastName).toBe(403);
    }
    // Another organisation's owner: the restaurant is not there for them.
    const foreignJar = await login(foreignOwner.email, foreignOwner.password);
    expect((await archive(foreignJar, w.first.id)).status).toBe(404);
    expect((await request(archivePath(w.first.id), { jar: foreignJar })).status).toBe(404);
    expect((await restore(foreignJar, w.first.id)).status).toBe(404);
    expect((await archive(w.orgOwnerJar, "abc")).status).toBe(404);
    expect((await request(archivePath(w.first.id))).status).toBe(401);

    // Not said out loud: nothing happens.
    for (const body of [{}, { confirm: "yes" }, { confirm: false }]) {
      const res = await archive(w.orgOwnerJar, w.first.id, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(json<{ code: string }>(res).code).toBe("MISSING_PARAMETER");
    }
    expect((await row(w.first.id)).status).toBe("active");

    expect((await archive(w.orgOwnerJar, w.first.id)).status).toBe(200);
    // The platform archives the other one.
    expect((await archive(adminJar, w.second.id)).status).toBe(200);
    expect((await row(w.second.id)).status).toBe("archived");
  });

  it("a restaurant the platform locked can only be archived by the platform", async () => {
    const w = await world();
    await db.update(schema.restaurants).set({ status: "suspended" }).where(eq(schema.restaurants.id, w.first.id));
    const refused = await archive(w.orgOwnerJar, w.first.id);
    expect(refused.status).toBe(409);
    expect(json<{ code: string }>(refused).code).toBe("RESTAURANT_LOCKED");
    expect((await archive(adminJar, w.first.id)).status).toBe(200);
    // Restoring brings the lock back, not an open restaurant.
    expect((await restore(w.orgOwnerJar, w.first.id)).status).toBe(200);
    expect((await row(w.first.id)).status).toBe("suspended");
  });
});

describe("an archived restaurant", () => {
  it("keeps everything, says what it touches beforehand, and is recorded", async () => {
    const w = await world();
    const [guest] = await db
      .insert(schema.guests)
      .values({ restaurantId: w.first.id, firstName: "Gerda", lastName: "Gast", email: uniqueEmail("gast") })
      .returning();
    await db.insert(schema.reservations).values([
      { restaurantId: w.first.id, guestId: guest.id, date: addDaysStr(todayStr(), 3), time: "19:00", partySize: 2, status: "confirmed", source: "online" },
      { restaurantId: w.first.id, guestId: guest.id, date: addDaysStr(todayStr(), 4), time: "19:00", partySize: 2, status: "pending", source: "online" },
      { restaurantId: w.first.id, guestId: guest.id, date: addDaysStr(todayStr(), 5), time: "19:00", partySize: 2, status: "cancelled", source: "online" },
      { restaurantId: w.first.id, guestId: guest.id, date: addDaysStr(todayStr(), -5), time: "19:00", partySize: 2, status: "completed", source: "online" },
    ]);
    await pairDevice(w.host.user.id, w.first.id);

    const impact = await request(archivePath(w.first.id), { jar: w.orgOwnerJar });
    expect(impact.status, impact.body).toBe(200);
    expect(json(impact)).toMatchObject({
      archived: false,
      locked: false,
      impact: {
        upcomingReservations: 2,
        upcomingEventSignups: 0,
        upcomingActivityBookings: 0,
        // Manager and host: everybody who is not an owner.
        staffClosedOut: 2,
        devices: 1,
      },
    });

    const mark = await auditMark();
    const done = await archive(w.orgOwnerJar, w.first.id);
    expect(done.status, done.body).toBe(200);
    expect(json(done)).toMatchObject({ status: "archived", backOnline: [] });

    const after = await row(w.first.id);
    expect(after).toMatchObject({ status: "archived", statusBeforeArchive: "active", bookingPageActive: true });
    expect(after.archivedAt).toBeInstanceOf(Date);
    // Nothing is deleted.
    const reservations = await db.select().from(schema.reservations).where(eq(schema.reservations.restaurantId, w.first.id));
    expect(reservations).toHaveLength(4);
    expect((await db.select().from(schema.staffDevices).where(eq(schema.staffDevices.restaurantId, w.first.id))).length).toBe(1);
    expect((await db.select().from(schema.userRestaurants).where(eq(schema.userRestaurants.restaurantId, w.first.id))).length).toBe(3);

    const entries = (await auditSince(mark)).filter((e) => e.action.startsWith("organisation.restaurant"));
    expect(entries.map((e) => e.action)).toEqual(["organisation.restaurant.archived"]);
    expect(entries[0]).toMatchObject({ restaurantId: w.first.id, organisationId: w.org.id, entityLabel: w.first.name });
    expect(entries[0].changes).toEqual([{ field: "status", from: "active", to: "archived" }]);

    // Twice is refused, and the platform's status switch does not lead out.
    expect(json<{ code: string }>(await archive(w.orgOwnerJar, w.first.id)).code).toBe("RESTAURANT_IS_ARCHIVED");
    const viaStatus = await request(`/api/platform/restaurants/${w.first.id}/status`, { method: "PATCH", jar: adminJar, json: { status: "active" } });
    expect(viaStatus.status).toBe(409);
    const viaPut = await request(`/api/platform/restaurants/${w.first.id}`, { method: "PUT", jar: adminJar, json: { status: "active" } });
    expect(viaPut.status).toBe(409);
    const intoArchive = await request(`/api/platform/restaurants/${w.second.id}`, { method: "PUT", jar: adminJar, json: { status: "archived" } });
    expect(intoArchive.status).toBe(400);
    expect((await row(w.first.id)).status).toBe("archived");
    expect((await row(w.second.id)).status).toBe("active");
  });

  it("closes the waitlist: the guests are told, and a table that was only offered is nobody's", async () => {
    const w = await world();
    const date = addDaysStr(todayStr(), 3);
    const email = uniqueEmail("wartet");
    const [guest] = await db
      .insert(schema.guests)
      .values({ restaurantId: w.first.id, firstName: "Willi", lastName: "Wartet", email })
      .returning();
    const [offer] = await db
      .insert(schema.reservations)
      .values({ restaurantId: w.first.id, guestId: guest.id, date, time: "19:00", partySize: 2, status: "pending", offeredUntil: new Date(Date.now() + 3_600_000), source: "online" })
      .returning();
    const entry = { restaurantId: w.first.id, date, timeFrom: "19:00", timeTo: "19:00", partySize: 2, firstName: "Willi", lastName: "Wartet" };
    await db.insert(schema.waitlistEntries).values([
      { ...entry, email, status: "offered", reservationId: offer.id },
      { ...entry, email: uniqueEmail("wartet") },
    ]);
    const impact = await request(archivePath(w.first.id), { jar: w.orgOwnerJar });
    expect(json(impact)).toMatchObject({ impact: { upcomingReservations: 0, waiting: 2 } });

    expect((await archive(w.orgOwnerJar, w.first.id)).status).toBe(200);
    expect(await db.select().from(schema.waitlistEntries).where(eq(schema.waitlistEntries.restaurantId, w.first.id))).toEqual([]);
    expect(await db.select().from(schema.reservations).where(eq(schema.reservations.id, offer.id))).toEqual([]);
    await waitForMail({ to: email, subject: "Die Warteliste für" });
  });

  it("frees its place in the plan: another restaurant can be added, and one over the limit comes back", async () => {
    const org = await createOrg({ plan: "starter" });
    const kept = (await createOrgRestaurant(org.id)).restaurant;
    const over = (await createOrgRestaurant(org.id, { overPlanLimit: true })).restaurant;
    const orgOwner = await createUser({ role: "org_owner", orgId: org.id });
    forgetLogins();
    const jar = await login(orgOwner.email, orgOwner.password);
    const add = () =>
      request("/api/platform/my-organisation/restaurants", {
        jar,
        json: { name: "Neues Haus", slug: uniqueSlug("neu"), city: "Mainz", address: "Am Markt 2", phone: "+49 6131 000" },
      });

    expect((await add()).status).toBe(409);
    const overview = async () =>
      json<{ billing: { restaurants: { count: number; limit: number; overLimit: number } }; locations: { id: string }[]; archived: { id: string }[] }>(
        await request("/api/platform/my-organisation", { jar }),
      );
    expect((await overview()).billing.restaurants).toEqual({ count: 2, limit: 1, overLimit: 1 });

    // Archiving the one that was online brings the other one back.
    const done = await archive(jar, kept.id);
    expect(json(done)).toMatchObject({ backOnline: [over.id] });
    expect((await row(over.id)).overPlanLimit).toBe(false);
    const now = await overview();
    expect(now.billing.restaurants).toEqual({ count: 1, limit: 1, overLimit: 0 });
    expect(now.locations.map((l) => l.id)).toEqual([over.id]);
    expect(now.archived.map((l) => l.id)).toEqual([kept.id]);
    expect(json<{ bookingOpen: boolean }>(await request(`/api/booking/${over.slug}`)).bookingOpen).toBe(true);

    // The plan is full again: the archived one cannot come back, and no third can be added.
    const refused = await restore(jar, kept.id);
    expect(refused.status).toBe(409);
    expect(json(refused)).toMatchObject({ code: "RESTAURANT_LIMIT_REACHED", limit: 1, billingUrl: "/admin/billing" });
    expect((await add()).status).toBe(409);
    expect((await row(kept.id)).status).toBe("archived");

    // With both archived there is room for one.
    expect((await archive(jar, over.id)).status).toBe(200);
    expect((await overview()).billing.restaurants).toEqual({ count: 0, limit: 1, overLimit: 0 });
    expect((await restore(jar, kept.id)).status).toBe(200);
    expect(await row(kept.id)).toMatchObject({ status: "active", archivedAt: null, statusBeforeArchive: null, overPlanLimit: false });
    expect(json(await restore(jar, kept.id))).toMatchObject({ code: "RESTAURANT_NOT_ARCHIVED" });
    // The platform's lists count the same way.
    const platform = json<{ id: string; restaurantCount: number }[]>(await request("/api/platform/organisations", { jar: adminJar }));
    expect(platform.find((o) => o.id === org.id)).toMatchObject({ restaurantCount: 1, archivedCount: 1 });
  });

  it("takes no online booking, but a guest's booking can still be looked at and cancelled, and is reminded", async () => {
    const w = await world();
    const slug = w.first.slug;
    const email = uniqueEmail("gast");
    const tomorrow = addDaysStr(todayStr(), 1);
    const booked = await request(`/api/booking/${slug}/reserve`, {
      json: { date: tomorrow, time: "18:00", partySize: 2, firstName: "Gerda", lastName: "Gast", email, phone: "+49 170 0000000" },
    });
    expect(booked.status, booked.body).toBe(201);
    const confirmation = await waitForMail({ to: email });
    const manageUrl = toTestUrl(mailLink(confirmation, "/manage?token="));
    const token = new URL(manageUrl).searchParams.get("token")!;

    expect((await archive(w.orgOwnerJar, w.first.id)).status).toBe(200);

    // Closed, like every other closed state, and without the reason.
    const info = json<Record<string, unknown>>(await request(`/api/booking/${slug}`));
    expect(info).toMatchObject({ bookingOpen: false, extrasBookingOpen: false, bookingPageActive: false });
    expect(JSON.stringify(info)).not.toMatch(/archiv/i);
    const again = await request(`/api/booking/${slug}/reserve`, {
      json: { date: tomorrow, time: "20:00", partySize: 2, firstName: "Zu", lastName: "Spät", email: uniqueEmail("spaet") },
    });
    expect(again.status).toBe(403);
    expect(json(again)).toMatchObject({ code: "BOOKING_DISABLED" });
    const page = await tenantRequest(slug, "/");
    expect(page.body).toContain("Buchung derzeit nicht verfügbar");
    expect(page.body).not.toMatch(/archiv/i);

    // The booking that exists stays the guest's.
    const details = await tenantRequest(slug, `/api/booking/${slug}/manage?token=${encodeURIComponent(token)}`);
    expect(details.status, details.body).toBe(200);
    const reservationId = json<{ id: string }>(booked).id;
    // The reminder goes out about 24 hours before the visit, for a booking
    // that is at least 36 hours old (lib/reminders.ts): make this one so.
    await db
      .update(schema.reservations)
      .set({ time: "00:01", createdAt: new Date(Date.now() - 3 * 86_400_000) })
      .where(eq(schema.reservations.id, reservationId));
    const cron = await request("/api/cron/reminders", { headers: { authorization: `Bearer ${CRON_SECRET}` } });
    expect(cron.status).toBe(200);
    await guestMailSettled();
    const [reminded] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, reservationId));
    expect(reminded.reminderSentAt).toBeInstanceOf(Date);
    expect(reminded.status).not.toBe("cancelled");

    const cancelled = await tenantRequest(slug, `/api/booking/${slug}/manage`, {
      method: "POST",
      json: { token, action: "cancel" },
    });
    expect(cancelled.status, cancelled.body).toBeLessThan(300);
    const [gone] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, reservationId));
    expect(gone.status).toBe("cancelled");
  });

  it("can only be looked at, by its owners, its staff and their devices", async () => {
    const w = await world();
    const device = await pairDevice(w.host.user.id, w.first.id);
    const ownerDevice = await pairDevice(w.owner.user.id, w.first.id);
    const table = (await db.select().from(schema.tables).where(eq(schema.tables.restaurantId, w.first.id)))[0];
    expect((await request("/api/admin/tables", { bearer: device.token })).status).toBe(200);

    expect((await archive(w.orgOwnerJar, w.first.id)).status).toBe(200);

    // Staff keep what their role reads; a write is refused with the reason.
    for (const person of [w.manager, w.host]) {
      const jar = await login(person.email, person.password);
      for (const path of [`/api/admin/reservations?date=${todayStr()}`, "/api/admin/tables"]) {
        expect((await request(path, { jar })).status, `${person.user.lastName} GET ${path}`).toBe(200);
      }
      const res = await request(`/api/admin/tables/${table.id}`, { method: "PUT", jar, json: { status: "free" } });
      expect(res.status, `${person.user.lastName} PUT table`).toBe(403);
      expect(json(res)).toMatchObject({ code: "RESTAURANT_ARCHIVED", readOnly: true });
      expect(json<{ error: string }>(res).error).toContain("archiviert");
      const me = json<{ restaurant: { archived: string }; permissions: string[] }>(await request("/api/admin/me", { jar }));
      expect(me.restaurant.archived).toBe("read_only");
      expect(me.permissions).toContain("reservations.read");
      expect(me.permissions).not.toContain("reservations.create");
      expect(me.permissions).not.toContain("billing.manage");
    }
    // Devices, also the owner's: the same, and the session says so.
    for (const token of [device.token, ownerDevice.token]) {
      expect((await request("/api/admin/tables", { bearer: token })).status).toBe(200);
      const res = await request(`/api/admin/tables/${table.id}`, { method: "PUT", bearer: token, json: { status: "free" } });
      expect(res.status).toBe(403);
      expect(json(res)).toMatchObject({ code: "RESTAURANT_ARCHIVED" });
      const session = await request("/api/admin/staff-app/session", { bearer: token });
      expect(session.status).toBe(200);
      const body = json<{ restaurant: { archived: boolean }; permissions: string[] }>(session);
      expect(body.restaurant.archived).toBe(true);
      expect(body.permissions).toContain("reservations.read");
      expect(body.permissions).not.toContain("reservations.create");
      expect(body.permissions).not.toContain("billing.manage");
    }

    // Owners (by membership, and the organisation's) read everything and change nothing.
    const ownerJar = await login(w.owner.email, w.owner.password);
    expect((await open(w.orgOwnerJar, w.first.id)).status).toBe(200);
    for (const jar of [ownerJar, w.orgOwnerJar]) {
      expect((await request(`/api/admin/reservations?date=${todayStr()}`, { jar })).status).toBe(200);
      expect((await request("/api/admin/guests", { jar })).status).toBe(200);
      expect((await request("/api/admin/team", { jar })).status).toBe(200);
      expect((await request("/api/admin/restaurant", { jar })).status).toBe(200);
      const write = await request(`/api/admin/tables/${table.id}`, { method: "PUT", jar, json: { status: "free" } });
      expect(write.status).toBe(403);
      expect(json(write)).toMatchObject({ code: "RESTAURANT_ARCHIVED", readOnly: true });
      const settings = await request("/api/admin/restaurant", { method: "PUT", jar, json: { description: "Neu" } });
      expect(settings.status).toBe(403);
      const invite = await request("/api/admin/team", { jar, json: { firstName: "A", lastName: "B", email: uniqueEmail("x"), role: "host" } });
      expect(invite.status).toBe(403);
      const me = json<{ restaurant: { archived: string }; permissions: string[] }>(await request("/api/admin/me", { jar }));
      expect(me.restaurant.archived).toBe("read_only");
      expect(me.permissions).toContain("reservations.read");
      expect(me.permissions).toContain("billing.manage");
      expect(me.permissions).not.toContain("reservations.create");
      expect(me.permissions).not.toContain("settings.profile");
      // The subscription belongs to the organisation and stays reachable.
      expect((await request("/api/billing/status", { jar })).status).toBe(200);
    }
    expect((await row(w.first.id)).description).not.toBe("Neu");
    // Platform staff inside it: read, not write.
    expect(await enterRestaurant(adminJar, w.first.id)).toBe(200);
    expect((await request("/api/admin/guests", { jar: adminJar })).status).toBe(200);
    expect((await request(`/api/admin/tables/${table.id}`, { method: "PUT", jar: adminJar, json: { status: "free" } })).status).toBe(403);

    // Restored: everything works as before, for everybody.
    const mark = await auditMark();
    expect((await restore(w.orgOwnerJar, w.first.id)).status).toBe(200);
    expect((await auditSince(mark)).filter((e) => e.action.startsWith("organisation.")).map((e) => e.action)).toEqual([
      "organisation.restaurant.restored",
    ]);
    expect((await request("/api/admin/tables", { bearer: device.token })).status).toBe(200);
    const hostJar = await login(w.host.email, w.host.password);
    expect((await request("/api/admin/tables", { jar: hostJar })).status).toBe(200);
    expect((await request(`/api/admin/tables/${table.id}`, { method: "PUT", jar: ownerJar, json: { status: "free" } })).status).toBe(200);
    expect(json<{ bookingOpen: boolean }>(await request(`/api/booking/${w.first.slug}`)).bookingOpen).toBe(true);
  });

  it("a restaurant that was still in setup goes back to setup", async () => {
    const w = await world();
    await db
      .update(schema.restaurants)
      .set({ status: "setup", bookingPageActive: false })
      .where(and(eq(schema.restaurants.id, w.second.id)));
    expect((await archive(w.orgOwnerJar, w.second.id)).status).toBe(200);
    expect((await restore(w.orgOwnerJar, w.second.id)).status).toBe(200);
    expect(await row(w.second.id)).toMatchObject({ status: "setup", bookingPageActive: false });
  });
});
