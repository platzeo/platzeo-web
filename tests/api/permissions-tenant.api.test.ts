/**
 * Tenant isolation and the guard rails of the permission system, over real
 * HTTP: ids of another restaurant, organisation borders, devices of removed
 * people, switching between restaurants with different roles, and every way
 * of handing out more access than one holds.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { eq, and } from "drizzle-orm";
import { forgetLogins, login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createUser, type TestUser } from "../helpers/fixtures";
import { request, type CookieJar, type TestResponse } from "../helpers/http";
import {
  addMember,
  buildRolesWorld,
  createOAuthToken,
  createScopedApiKey,
  enterRestaurant,
  pairDevice,
  sessionOf,
  type RestaurantRows,
  type RolesWorld,
} from "../helpers/roles";

let world: RolesWorld;
let owner: CookieJar;
let manager: CookieJar;
let host: CookieJar;

const json = <T = Record<string, unknown>>(res: TestResponse) => res.json<T>();
const post = (path: string, jar: CookieJar, body: unknown = {}) => request(path, { method: "POST", jar, json: body });
const put = (path: string, jar: CookieJar, body: unknown = {}) => request(path, { method: "PUT", jar, json: body });
const patch = (path: string, jar: CookieJar, body: unknown = {}) => request(path, { method: "PATCH", jar, json: body });
const del = (path: string, jar: CookieJar) => request(path, { method: "DELETE", jar });

beforeAll(async () => {
  await resetDb();
  forgetLogins();
  world = await buildRolesWorld();
  owner = await sessionOf(world.members.restaurant_owner);
  manager = await sessionOf(world.members.manager);
  host = await sessionOf(world.members.host);
}, 120_000);

// ── Ids of another restaurant ───────────────────────────────────────

type Probe = {
  method: "GET" | "PUT" | "PATCH" | "DELETE" | "POST";
  path: (b: RestaurantRows, a: RestaurantRows) => string;
  /** A value, or a function of the two restaurants when it needs their ids. */
  body?: unknown | ((b: RestaurantRows, a: RestaurantRows) => unknown);
};

/**
 * Every admin route that takes an id, called by the owner of A1 with the id
 * of the matching row in B1. Bodies are valid, so the request reaches the
 * lookup.
 */
const FOREIGN_ID_CALLS: Probe[] = [
  { method: "PUT", path: (b) => `/api/admin/areas/${b.area.id}`, body: { name: "Übernommen" } },
  { method: "DELETE", path: (b) => `/api/admin/areas/${b.area.id}` },
  { method: "GET", path: (b) => `/api/admin/events/${b.event.id}` },
  { method: "PUT", path: (b) => `/api/admin/events/${b.event.id}`, body: { title: "Übernommen" } },
  { method: "DELETE", path: (b) => `/api/admin/events/${b.event.id}` },
  { method: "GET", path: (b) => `/api/admin/events/${b.event.id}/signups` },
  { method: "PUT", path: (b) => `/api/admin/events/${b.event.id}/signups/${b.signup.id}`, body: { status: "cancelled" } },
  { method: "DELETE", path: (b) => `/api/admin/events/${b.event.id}/signups/${b.signup.id}` },
  // An own event with a foreign signup id.
  { method: "PUT", path: (b, a) => `/api/admin/events/${a.event.id}/signups/${b.signup.id}`, body: { status: "cancelled" } },
  { method: "DELETE", path: (b, a) => `/api/admin/events/${a.event.id}/signups/${b.signup.id}` },
  { method: "GET", path: (b) => `/api/admin/guests/${b.guest.id}` },
  { method: "PUT", path: (b) => `/api/admin/guests/${b.guest.id}`, body: { firstName: "Übernommen" } },
  { method: "GET", path: (b) => `/api/admin/loyalty/cards/${b.card.id}` },
  { method: "PATCH", path: (b) => `/api/admin/loyalty/cards/${b.card.id}`, body: { status: "blocked" } },
  { method: "DELETE", path: (b) => `/api/admin/loyalty/cards/${b.card.id}` },
  { method: "POST", path: (b) => `/api/admin/loyalty/cards/${b.card.id}/adjust`, body: { delta: 1, type: "earn" } },
  { method: "POST", path: (b) => `/api/admin/loyalty/cards/${b.card.id}/redeem`, body: (b: RestaurantRows) => ({ rewardId: b.reward.id }) },
  { method: "POST", path: (b) => `/api/admin/loyalty/cards/${b.card.id}/resend-email` },
  { method: "PATCH", path: (b) => `/api/admin/loyalty/rewards/${b.reward.id}`, body: { title: "Übernommen" } },
  { method: "DELETE", path: (b) => `/api/admin/loyalty/rewards/${b.reward.id}` },
  { method: "GET", path: (b) => `/api/admin/reservations/${b.reservation.id}` },
  { method: "PATCH", path: (b) => `/api/admin/reservations/${b.reservation.id}`, body: { status: "cancelled" } },
  { method: "PATCH", path: (b) => `/api/admin/resource-bookings/${b.resourceBooking.id}`, body: { status: "cancelled" } },
  { method: "DELETE", path: (b) => `/api/admin/resource-bookings/${b.resourceBooking.id}` },
  { method: "PUT", path: (b) => `/api/admin/resource-categories/${b.category.id}`, body: { name: "Übernommen" } },
  { method: "DELETE", path: (b) => `/api/admin/resource-categories/${b.category.id}` },
  { method: "GET", path: (b) => `/api/admin/resources/${b.resource.id}` },
  { method: "PUT", path: (b) => `/api/admin/resources/${b.resource.id}`, body: { name: "Übernommen" } },
  { method: "DELETE", path: (b) => `/api/admin/resources/${b.resource.id}` },
  { method: "GET", path: (b) => `/api/admin/resources/${b.resource.id}/hours` },
  { method: "PUT", path: (b) => `/api/admin/resources/${b.resource.id}/hours`, body: { hours: [] } },
  { method: "PATCH", path: (b) => `/api/admin/roles/${b.customRole.id}`, body: { name: "Übernommen" } },
  { method: "DELETE", path: (b) => `/api/admin/roles/${b.customRole.id}` },
  { method: "POST", path: (b) => `/api/admin/roles/${b.customRole.id}/copy`, body: (_b: RestaurantRows, own: RestaurantRows) => ({ restaurantId: own.restaurant.id }) },
  { method: "PUT", path: (b) => `/api/admin/tables/${b.table.id}`, body: { name: "Übernommen" } },
  { method: "PUT", path: (b) => `/api/admin/tables/${b.table.id}`, body: { status: "occupied" } },
  { method: "DELETE", path: (b) => `/api/admin/tables/${b.table.id}` },
  { method: "PUT", path: (b) => `/api/admin/tags/${b.tag.id}`, body: { name: "Übernommen" } },
  { method: "DELETE", path: (b) => `/api/admin/tags/${b.tag.id}` },
  { method: "GET", path: (b) => `/api/admin/webhooks/${b.webhook.id}` },
  { method: "PATCH", path: (b) => `/api/admin/webhooks/${b.webhook.id}`, body: { name: "Übernommen" } },
  { method: "DELETE", path: (b) => `/api/admin/webhooks/${b.webhook.id}` },
  { method: "GET", path: (b) => `/api/admin/webhooks/${b.webhook.id}/deliveries` },
  { method: "POST", path: (b) => `/api/admin/webhooks/${b.webhook.id}/rotate-secret` },
  { method: "POST", path: (b) => `/api/admin/webhooks/${b.webhook.id}/test` },
];

/** Stand-in rows whose ids read as their names, for test labels only. */
const PLACEHOLDER_ROWS = new Proxy(
  {},
  { get: (_t, row: string) => new Proxy({}, { get: (_r, field: string) => (field === "id" ? `<${row}>` : `<${row}.${field}>`) }) },
) as unknown as RestaurantRows;

/** Everything of B1 that a stray write could have touched, as one string. */
async function fingerprintOfB(): Promise<string> {
  const b = world.b1;
  const rid = b.restaurant.id;
  const rows = await Promise.all([
    db.select().from(schema.areas).where(eq(schema.areas.restaurantId, rid)),
    db.select().from(schema.tags).where(eq(schema.tags.restaurantId, rid)),
    db.select().from(schema.tables).where(eq(schema.tables.restaurantId, rid)),
    db.select().from(schema.guests).where(eq(schema.guests.restaurantId, rid)),
    db.select().from(schema.reservations).where(eq(schema.reservations.restaurantId, rid)),
    db.select().from(schema.events).where(eq(schema.events.restaurantId, rid)),
    db.select().from(schema.eventSignups).where(eq(schema.eventSignups.eventId, b.event.id)),
    db.select().from(schema.resourceCategories).where(eq(schema.resourceCategories.restaurantId, rid)),
    db.select().from(schema.resources).where(eq(schema.resources.restaurantId, rid)),
    db.select().from(schema.resourceBookings).where(eq(schema.resourceBookings.restaurantId, rid)),
    db.select().from(schema.loyaltyCards).where(eq(schema.loyaltyCards.programId, b.program.id)),
    db.select().from(schema.loyaltyRewards).where(eq(schema.loyaltyRewards.programId, b.program.id)),
    db.select().from(schema.webhooks).where(eq(schema.webhooks.restaurantId, rid)),
    db.select().from(schema.customRoles).where(eq(schema.customRoles.restaurantId, rid)),
    db.select().from(schema.userRestaurants).where(eq(schema.userRestaurants.restaurantId, rid)),
    db.select().from(schema.staffDevices).where(eq(schema.staffDevices.restaurantId, rid)),
    db.select().from(schema.apiKeys).where(eq(schema.apiKeys.restaurantId, rid)),
  ]);
  // The selects have no ORDER BY; sort, so that only a changed row changes the print.
  return JSON.stringify(rows.map((table) => table.map((row) => JSON.stringify(row)).sort()));
}

describe("ids of another restaurant", () => {
  it.for(
    FOREIGN_ID_CALLS.map((probe, i) => ({
      probe,
      // The path with placeholders instead of ids, so the test has a stable name.
      label: `#${i} ${probe.method} ${probe
        .path(PLACEHOLDER_ROWS, PLACEHOLDER_ROWS)}`,
    })),
  )("$label answers 404 and changes nothing", async ({ probe }) => {
    const before = await fingerprintOfB();
    const res = await request(probe.path(world.b1, world.a1), {
      method: probe.method,
      jar: owner,
      ...(probe.method === "GET" || probe.method === "DELETE"
        ? {}
        : { json: typeof probe.body === "function" ? probe.body(world.b1, world.a1) : (probe.body ?? {}) }),
    });
    expect(res.status, res.body.slice(0, 200)).toBe(404);
    // Nothing of the foreign row leaks into the answer.
    expect(res.body).not.toContain(world.b1.guest.lastName);
    expect(res.body).not.toContain("secret-b1");
    expect(await fingerprintOfB()).toBe(before);
  });

  it("an unknown id and a foreign id get the same answer", async () => {
    const unknown = "00000000-0000-4000-8000-000000000000";
    const pairs: Array<[string, string]> = [
      [`/api/admin/areas/${world.b1.area.id}`, `/api/admin/areas/${unknown}`],
      [`/api/admin/tables/${world.b1.table.id}`, `/api/admin/tables/${unknown}`],
      [`/api/admin/webhooks/${world.b1.webhook.id}`, `/api/admin/webhooks/${unknown}`],
      [`/api/admin/roles/${world.b1.customRole.id}`, `/api/admin/roles/${unknown}`],
      [`/api/admin/team/${world.foreignOwner.user.id}`, `/api/admin/team/${unknown}`],
    ];
    for (const [foreign, missing] of pairs) {
      const a = await del(foreign, owner);
      const b = await del(missing, owner);
      expect(a.status, foreign).toBe(404);
      expect(a.body, foreign).toBe(b.body);
    }
  });

  it("foreign ids inside a body are refused and never stored", async () => {
    const b = world.b1;
    const table = await post("/api/admin/tables", owner, { name: "Fremd", minCapacity: 1, maxCapacity: 2, areaId: b.area.id });
    expect(table.status).toBe(400);
    const tableTags = await post("/api/admin/tables", owner, { name: "Fremd", minCapacity: 1, maxCapacity: 2, tags: [b.tag.id] });
    expect(tableTags.status).toBe(400);
    const combine = await post("/api/admin/tables", owner, { name: "Fremd", minCapacity: 1, maxCapacity: 2, combinableWith: [b.table.id] });
    expect(combine.status).toBe(400);
    const move = await put(`/api/admin/tables/${world.a1.table.id}`, owner, { areaId: b.area.id });
    expect(move.status).toBe(400);
    const resource = await post("/api/admin/resources", owner, { name: "Fremd", categoryId: b.category.id });
    expect(resource.status).toBe(400);
    const recategorise = await put(`/api/admin/resources/${world.a1.resource.id}`, owner, { categoryId: b.category.id });
    expect(recategorise.status).toBe(400);

    const stored = await db.select().from(schema.tables).where(eq(schema.tables.restaurantId, world.a1.restaurant.id));
    expect(stored.some((t) => t.areaId === b.area.id)).toBe(false);
    expect(stored.some((t) => t.name === "Fremd")).toBe(false);

    // The table list only ever joins areas of the own restaurant.
    const list = await request("/api/admin/tables", { jar: owner });
    expect(list.status).toBe(200);
    for (const t of json<Array<{ area: { restaurantId: string } | null }>>(list)) {
      if (t.area) expect(t.area.restaurantId).toBe(world.a1.restaurant.id);
    }
  });

  it("a member of another restaurant is not in this team", async () => {
    const foreign = world.foreignOwner.user.id;
    expect((await patch(`/api/admin/team/${foreign}`, owner, { role: "host" })).status).toBe(404);
    expect((await del(`/api/admin/team/${foreign}`, owner)).status).toBe(404);
    expect((await post(`/api/admin/team/${foreign}/resend-invite`, owner)).status).toBe(404);
    expect((await post("/api/admin/staff-app/generate", owner, { userId: foreign })).status).toBe(404);
    const [still] = await db
      .select()
      .from(schema.userRestaurants)
      .where(and(eq(schema.userRestaurants.userId, foreign), eq(schema.userRestaurants.restaurantId, world.b1.restaurant.id)));
    expect(still.role).toBe("restaurant_owner");
  });

  it("a custom role of another restaurant cannot be assigned", async () => {
    const res = await patch(`/api/admin/team/${world.members.host.user.id}`, owner, { customRoleId: world.b1.customRole.id });
    expect(res.status).toBe(400);
    const invite = await post("/api/admin/team", owner, {
      firstName: "Neu",
      lastName: "Fremdrolle",
      email: uniqueEmail("invite"),
      customRoleId: world.b1.customRole.id,
    });
    expect(invite.status).toBe(400);
  });

  it("devices and API keys of another restaurant cannot be touched", async () => {
    const device = await pairDevice(world.foreignOwner.user.id, world.b1.restaurant.id);
    const key = await createScopedApiKey(world.b1.restaurant.id, ["api.restaurants.read"]);
    expect((await patch(`/api/admin/staff-app/devices/${device.deviceId}`, owner, { locked: true })).status).toBe(404);
    expect((await del(`/api/admin/staff-app/devices/${device.deviceId}`, owner)).status).toBe(404);
    expect((await request(`/api/admin/staff-app/devices/${device.deviceId}/sessions`, { jar: owner })).status).toBe(404);
    expect((await del(`/api/admin/staff-app/devices/${device.deviceId}/sessions`, owner)).status).toBe(404);
    expect((await post("/api/admin/staff-app/generate", owner, { deviceId: device.deviceId })).status).toBe(404);
    expect((await del(`/api/admin/api-keys/${key.id}`, owner)).status).toBe(404);
    // Both still work for their own restaurant.
    expect((await request("/api/admin/dashboard", { bearer: device.token })).status).toBe(200);
    expect((await request(`/api/v1/restaurant/${world.b1.restaurant.slug}/info`, { apiKey: key.key })).status).toBe(200);
  });

  it("an API key and an OAuth token answer for their own restaurant only", async () => {
    const key = await createScopedApiKey(world.a1.restaurant.id, ["api.restaurants.read", "api.availability.read"]);
    const oauth = await createOAuthToken(world.members.restaurant_owner.user.id, world.a1.restaurant.id, "restaurants");
    for (const credentials of [{ apiKey: key.key }, { bearer: oauth }]) {
      const own = await request(`/api/v1/restaurant/${world.a1.restaurant.slug}/info`, credentials);
      expect(own.status).toBe(200);
      for (const slug of [world.b1.restaurant.slug, world.a2.restaurant.slug, "gibt-es-nicht"]) {
        const other = await request(`/api/v1/restaurant/${slug}/info`, credentials);
        expect(other.status, slug).toBe(404);
        expect((await request(`/api/v1/restaurant/${slug}/availability`, credentials)).status, slug).toBe(404);
      }
      const list = json<Array<{ slug: string }>>(await request("/api/v1/restaurants", credentials));
      expect(list.map((r) => r.slug)).toEqual([world.a1.restaurant.slug]);
    }
  });
});

// ── Organisation borders ────────────────────────────────────────────

describe("an organisation owner", () => {
  let orgOwner: CookieJar;

  beforeAll(async () => {
    orgOwner = await sessionOf(world.orgOwner);
  });

  it("has no restaurant until one is opened, and says so", async () => {
    const me = json<{ restaurantState: string; restaurants: Array<{ id: string }> }>(
      await request("/api/admin/me", { jar: orgOwner }),
    );
    expect(me.restaurantState).toBe("none");
    expect(me.restaurants.map((r) => r.id).sort()).toEqual([world.a1.restaurant.id, world.a2.restaurant.id].sort());
    const res = await request("/api/admin/tables", { jar: orgOwner });
    expect(res.status).toBe(403);
    expect(json<{ code: string }>(res).code).toBe("NO_RESTAURANT");
  });

  it("opens a restaurant of the organisation with owner rights and no membership", async () => {
    expect(await enterRestaurant(orgOwner, world.a2.restaurant.id)).toBe(200);
    const me = json<{ restaurant: { id: string }; via: string; permissions: string[] }>(
      await request("/api/admin/me", { jar: orgOwner }),
    );
    expect(me.restaurant.id).toBe(world.a2.restaurant.id);
    expect(me.via).toBe("organisation");
    expect(me.permissions).toContain("billing.manage");
    expect((await put("/api/admin/restaurant", orgOwner, { description: "Von der Zentrale" })).status).toBe(200);
    // The switch endpoint works the same way.
    expect((await post("/api/admin/me/restaurant", orgOwner, { restaurantId: world.a1.restaurant.id })).status).toBe(200);
    expect(json<{ slug: string }>(await request("/api/admin/restaurant", { jar: orgOwner })).slug).toBe(world.a1.restaurant.slug);
  });

  it("cannot get into a restaurant outside the organisation", async () => {
    const b = world.b1.restaurant.id;
    expect(await enterRestaurant(orgOwner, b)).toBe(404);
    expect((await post("/api/admin/me/restaurant", orgOwner, { restaurantId: b })).status).toBe(404);
    // Still in A1 from the test before.
    expect(json<{ slug: string }>(await request("/api/admin/restaurant", { jar: orgOwner })).slug).toBe(world.a1.restaurant.slug);

    expect((await request(`/api/platform/restaurants/${b}`, { jar: orgOwner })).status).toBe(404);
    expect((await request(`/api/platform/restaurants/${b}/users`, { jar: orgOwner })).status).toBe(404);
    const list = json<Array<{ id: string }>>(await request("/api/platform/restaurants", { jar: orgOwner }));
    expect(list.map((r) => r.id)).not.toContain(b);
  });

  it("cannot manage users or memberships outside the organisation", async () => {
    const foreign = world.foreignOwner.user.id;
    expect((await request(`/api/platform/users/${foreign}`, { jar: orgOwner })).status).toBe(404);
    expect((await put(`/api/platform/users/${foreign}`, orgOwner, { firstName: "X" })).status).toBe(404);
    expect((await del(`/api/platform/users/${foreign}`, orgOwner)).status).toBe(404);
    expect((await put(`/api/platform/users/${foreign}/password`, orgOwner, { newPassword: "Neues-Passwort-1" })).status).toBe(404);
    // An own user into a foreign restaurant.
    const own = world.members.host.user.id;
    expect((await post(`/api/platform/users/${own}/restaurants`, orgOwner, { restaurantId: world.b1.restaurant.id, role: "host" })).status).toBe(404);
    const users = json<Array<{ id: string }>>(await request("/api/platform/users", { jar: orgOwner }));
    expect(users.map((u) => u.id)).not.toContain(foreign);
    expect(users.map((u) => u.id)).not.toContain(world.platformAdmin.user.id);
  });

  it("cannot hand out roles above the restaurant", async () => {
    const own = world.members.host.user.id;
    expect((await put(`/api/platform/users/${own}`, orgOwner, { role: "platform_admin" })).status).toBe(403);
    expect((await put(`/api/platform/users/${own}`, orgOwner, { role: "org_owner" })).status).toBe(403);
    const invite = await post("/api/platform/users/invite", orgOwner, {
      firstName: "Zu",
      lastName: "Hoch",
      email: uniqueEmail("invite"),
      role: "platform_support",
    });
    expect(invite.status).toBe(403);
  });
});

// ── Platform staff ──────────────────────────────────────────────────

describe("platform staff", () => {
  it("an admin enters an existing restaurant for a limited time, with the customer's contract off limits", async () => {
    const admin = await sessionOf(world.platformAdmin);
    expect((await request("/api/admin/tables", { jar: admin })).status).toBe(403);
    expect(await enterRestaurant(admin, "00000000-0000-4000-8000-000000000000")).toBe(404);
    expect(await enterRestaurant(admin, "not-a-uuid")).toBe(400);

    const res = await post("/api/platform/impersonate", admin, { restaurantId: world.b1.restaurant.id });
    expect(res.status).toBe(200);
    const body = json<{ mode: string; expiresAt: string }>(res);
    expect(body.mode).toBe("admin");
    const hours = (new Date(body.expiresAt).getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(3.9);
    expect(hours).toBeLessThanOrEqual(4);

    const me = json<{ restaurant: { id: string }; via: string; entry: { mode: string }; permissions: string[] }>(
      await request("/api/admin/me", { jar: admin }),
    );
    expect(me.restaurant.id).toBe(world.b1.restaurant.id);
    expect(me.via).toBe("impersonation");
    expect(me.entry.mode).toBe("admin");
    expect(me.permissions).toContain("settings.profile");
    expect(me.permissions).not.toContain("billing.manage");
    expect((await post("/api/billing/portal", admin)).status).toBe(403);

    expect((await post("/api/platform/impersonate/clear", admin)).status).toBe(200);
    expect((await request("/api/admin/tables", { jar: admin })).status).toBe(403);
  });

  it("an entry cannot be forged, moved to another restaurant or reused by another account", async () => {
    const admin = await sessionOf(world.platformAdmin);
    await enterRestaurant(admin, world.a1.restaurant.id);
    const entry = admin.find(/platzeo_entry/)!;
    await post("/api/platform/impersonate/clear", admin);

    // Selection cookie alone (as a platform admin could set it by hand).
    admin.set("platzeo_restaurant", `${world.platformAdmin.user.id}.${world.b1.restaurant.id}`);
    expect((await request("/api/admin/tables", { jar: admin })).status).toBe(403);
    // A real entry for A1, replayed while pointing the selection at B1.
    admin.set(entry.name, entry.value);
    expect((await request("/api/admin/tables", { jar: admin })).status).toBe(403);
    // A tampered entry.
    admin.set("platzeo_restaurant", `${world.platformAdmin.user.id}.${world.a1.restaurant.id}`);
    admin.set(entry.name, entry.value.replace(/.$/, (c) => (c === "A" ? "B" : "A")));
    expect((await request("/api/admin/tables", { jar: admin })).status).toBe(403);

    // The admin's valid entry in the jar of a restaurant-level account.
    const hostJar = await sessionOf(world.members.host);
    hostJar.set(entry.name, entry.value);
    hostJar.set("platzeo_restaurant", `${world.members.host.user.id}.${world.b1.restaurant.id}`);
    const res = await request("/api/admin/tables", { jar: hostJar });
    expect(res.status).toBe(403);
    hostJar.set("platzeo_restaurant", `${world.members.host.user.id}.${world.a1.restaurant.id}`);
    await post("/api/platform/impersonate/clear", admin);
  });

  it("support reads everything and changes nothing", async () => {
    const support = await sessionOf(world.platformSupport);
    expect((await request("/api/platform/restaurants", { jar: support })).status).toBe(200);
    expect((await request("/api/platform/users", { jar: support })).status).toBe(200);
    expect((await put(`/api/platform/restaurants/${world.a1.restaurant.id}`, support, { name: "Support war hier" })).status).toBe(403);
    expect((await patch(`/api/platform/restaurants/${world.a1.restaurant.id}/status`, support, { status: "suspended" })).status).toBe(403);

    const res = await post("/api/platform/impersonate", support, { restaurantId: world.a1.restaurant.id });
    expect(json<{ mode: string }>(res).mode).toBe("support");
    expect((await request("/api/admin/reservations?date=2026-01-01", { jar: support })).status).toBe(200);
    expect((await request("/api/admin/webhooks", { jar: support })).status).toBe(200);
    expect((await put("/api/admin/restaurant", support, { description: "x" })).status).toBe(403);
    expect((await post("/api/admin/tables", support, { name: "S", minCapacity: 1, maxCapacity: 2 })).status).toBe(403);
    expect((await patch(`/api/admin/reservations/${world.a1.reservation.id}`, support, { status: "seated" })).status).toBe(403);
    expect((await post("/api/billing/portal", support)).status).toBe(403);
    await post("/api/platform/impersonate/clear", support);
  });

  it("a platform lock closes the restaurant to its staff and devices, not to platform staff", async () => {
    const [locked] = await db
      .insert(schema.restaurants)
      .values({ orgId: world.orgB.id, slug: `gesperrt-${Date.now().toString(36)}`, name: "Gesperrt", status: "suspended" })
      .returning();
    const lockedOwner = await createUser({ role: "viewer", orgId: world.orgB.id });
    await addMember(lockedOwner.user.id, locked.id, "restaurant_owner");
    const jar = await sessionOf(lockedOwner);
    const device = await pairDevice(lockedOwner.user.id, locked.id);

    for (const credentials of [{ jar }, { bearer: device.token }]) {
      const res = await request("/api/admin/dashboard", credentials);
      expect(res.status).toBe(403);
      expect(json<{ code: string }>(res).code).toBe("TENANT_LOCKED");
    }
    const me = json<{ restaurant: { locked: boolean } }>(await request("/api/admin/me", { jar }));
    expect(me.restaurant.locked).toBe(true);

    const admin = await sessionOf(world.platformAdmin);
    expect(await enterRestaurant(admin, locked.id)).toBe(200);
    expect((await request("/api/admin/dashboard", { jar: admin })).status).toBe(200);
    await post("/api/platform/impersonate/clear", admin);
  });
});

// ── Devices ─────────────────────────────────────────────────────────

describe("staff devices", () => {
  it("a device stops working the moment its person is removed from the team", async () => {
    const person = await createUser({ role: "viewer", orgId: world.orgA.id });
    await addMember(person.user.id, world.a1.restaurant.id, "host");
    const device = await pairDevice(person.user.id, world.a1.restaurant.id);
    expect((await request("/api/admin/guests", { bearer: device.token })).status).toBe(200);

    expect((await del(`/api/admin/team/${person.user.id}`, owner)).status).toBe(200);

    expect((await request("/api/admin/guests", { bearer: device.token })).status).toBe(401);
    expect((await request("/api/admin/staff-app/session", { bearer: device.token })).status).toBe(401);
    const devices = await db.select().from(schema.staffDevices).where(eq(schema.staffDevices.userId, person.user.id));
    expect(devices).toEqual([]);
  });

  it("the same happens when the platform detaches the person", async () => {
    const person = await createUser({ role: "manager", orgId: world.orgA.id });
    await addMember(person.user.id, world.a1.restaurant.id, "manager");
    const device = await pairDevice(person.user.id, world.a1.restaurant.id);
    const admin = await sessionOf(world.platformAdmin);
    expect((await request("/api/admin/guests", { bearer: device.token })).status).toBe(200);

    expect((await del(`/api/platform/users/${person.user.id}/restaurants/${world.a1.restaurant.id}`, admin)).status).toBe(200);

    // No fallback to the account role (manager): the token is dead.
    expect((await request("/api/admin/guests", { bearer: device.token })).status).toBe(401);
  });

  it("a membership row that vanishes kills the token even without the route", async () => {
    const person = await createUser({ role: "platform_admin" });
    await addMember(person.user.id, world.a1.restaurant.id, "restaurant_owner");
    const device = await pairDevice(person.user.id, world.a1.restaurant.id);
    expect((await request("/api/admin/guests", { bearer: device.token })).status).toBe(200);
    // Even for an account whose ACCOUNT role is platform admin, a device
    // never reaches the platform area.
    expect((await request("/api/platform/users", { bearer: device.token })).status).toBe(403);
    await db
      .delete(schema.userRestaurants)
      .where(and(eq(schema.userRestaurants.userId, person.user.id), eq(schema.userRestaurants.restaurantId, world.a1.restaurant.id)));
    expect((await request("/api/admin/guests", { bearer: device.token })).status).toBe(401);
    expect((await request("/api/platform/users", { bearer: device.token })).status).toBe(403);
  });

  it("a device holds its person's rights, cut down to its own set and the device limit", async () => {
    const ownerId = world.members.restaurant_owner.user.id;
    const full = await pairDevice(ownerId, world.a1.restaurant.id);
    const limited = await pairDevice(ownerId, world.a1.restaurant.id, ["reservations.read", "tables.read", "settings.read"]);

    // Never, whatever the role: account, billing, keys, webhooks, devices, team.
    for (const [method, path] of [
      ["GET", "/api/admin/webhooks"],
      ["GET", "/api/admin/api-keys"],
      ["GET", "/api/admin/team"],
      ["GET", "/api/admin/staff-app/devices"],
      ["POST", "/api/admin/staff-app/generate"],
      ["PUT", "/api/admin/shifts"],
      ["POST", "/api/billing/portal"],
      ["GET", "/api/platform/settings"],
      ["PUT", "/api/platform/settings"],
      ["POST", "/api/platform/settings/password"],
      ["POST", "/api/auth/resend-invite"],
      ["POST", "/api/admin/me/restaurant"],
    ] as const) {
      const res = await request(path, { method, bearer: full.token, ...(method === "GET" ? {} : { json: {} }) });
      expect(res.status, `${method} ${path}`).toBe(403);
    }
    // Settings stay closed on a device; the floor plan is open to it.
    for (const body of [{ description: "x" }, { maxAdvanceDays: 30 }, { footerText: "x" }, { slug: "neu" }]) {
      const res = await request("/api/admin/restaurant", { method: "PUT", bearer: full.token, json: body });
      expect(res.status, JSON.stringify(body)).toBe(403);
    }
    expect((await request("/api/admin/guests", { bearer: full.token })).status).toBe(200);
    expect((await request("/api/admin/guests", { bearer: limited.token })).status).toBe(403);
    expect((await request("/api/admin/tables", { bearer: limited.token })).status).toBe(200);
    expect((await request(`/api/admin/tables/${world.a1.table.id}`, { method: "PUT", bearer: limited.token, json: { status: "free" } })).status).toBe(403);

    const session = json<{ permissions: string[]; role: string; device: { permissions: string[] | null } }>(
      await request("/api/admin/staff-app/session", { bearer: limited.token }),
    );
    expect(session.permissions).toEqual(["reservations.read", "settings.read", "tables.read"]);
    expect(session.role).toBe("restaurant_owner");
    expect(session.device.permissions).toEqual(["reservations.read", "tables.read", "settings.read"]);
  });

  it("the device set is chosen at pairing and can be changed later", async () => {
    const hostId = world.members.host.user.id;
    const gen = await post("/api/admin/staff-app/generate", owner, { userId: hostId, permissions: ["reservations.read", "settings.read"] });
    expect(gen.status).toBe(200);
    const exchange = await request("/api/admin/staff-app/exchange", {
      method: "POST",
      json: { token: json<{ token: string }>(gen).token, device: { fingerprint: `fp-${Date.now()}`, name: "Tresen" } },
    });
    expect(exchange.status).toBe(200);
    const paired = json<{ sessionToken: string; permissions: string[]; device: { id: string } }>(exchange);
    expect(paired.permissions).toEqual(["reservations.read", "settings.read"]);
    expect((await request("/api/admin/guests", { bearer: paired.sessionToken })).status).toBe(403);

    // The code works once.
    const again = await request("/api/admin/staff-app/exchange", {
      method: "POST",
      json: { token: json<{ token: string }>(gen).token, device: { fingerprint: "fp-second" } },
    });
    expect(again.status).toBe(401);

    const widen = await patch(`/api/admin/staff-app/devices/${paired.device.id}`, owner, { permissions: null });
    expect(widen.status).toBe(200);
    expect((await request("/api/admin/guests", { bearer: paired.sessionToken })).status).toBe(200);

    // Not a device permission, and an unknown key.
    expect((await patch(`/api/admin/staff-app/devices/${paired.device.id}`, owner, { permissions: ["billing.manage"] })).status).toBe(400);
    expect((await patch(`/api/admin/staff-app/devices/${paired.device.id}`, owner, { permissions: ["nope"] })).status).toBe(400);
    expect((await post("/api/admin/staff-app/generate", owner, { userId: hostId, permissions: ["webhooks.read"] })).status).toBe(400);
  });
});

// ── Different roles in two restaurants ──────────────────────────────

describe("a member with different roles in two restaurants", () => {
  let person: TestUser;
  let jar: CookieJar;

  beforeAll(async () => {
    // Account role manager; manager in A1 (older), host in A2.
    person = await createUser({ role: "manager", orgId: world.orgA.id });
    await addMember(person.user.id, world.a1.restaurant.id, "manager", { createdAt: new Date(Date.now() - 86_400_000) });
    await addMember(person.user.id, world.a2.restaurant.id, "host");
    jar = await login(person.email, person.password);
  });

  it("starts in the oldest membership", async () => {
    const me = json<{ restaurant: { id: string }; role: string; restaurants: unknown[] }>(await request("/api/admin/me", { jar }));
    expect(me.restaurant.id).toBe(world.a1.restaurant.id);
    expect(me.role).toBe("manager");
    expect(me.restaurants).toHaveLength(2);
    expect((await put("/api/admin/restaurant", jar, { description: "Manager war hier" })).status).toBe(200);
  });

  it("has the role of the membership after switching, not the account role", async () => {
    const sw = await post("/api/admin/me/restaurant", jar, { restaurantId: world.a2.restaurant.id });
    expect(sw.status).toBe(200);
    expect(json<{ role: string }>(sw).role).toBe("host");

    expect(json<{ slug: string }>(await request("/api/admin/restaurant", { jar })).slug).toBe(world.a2.restaurant.slug);
    const res = await put("/api/admin/restaurant", jar, { description: "Host war hier" });
    expect(res.status).toBe(403);
    expect((await request("/api/admin/webhooks", { jar })).status).toBe(403);
    expect((await request("/api/admin/reservations?date=2026-01-01", { jar })).status).toBe(200);

    const [a2] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.id, world.a2.restaurant.id));
    expect(a2.description).not.toBe("Host war hier");
  });

  it("switches back, and cannot switch to a restaurant it does not belong to", async () => {
    expect((await post("/api/admin/me/restaurant", jar, { restaurantId: world.b1.restaurant.id })).status).toBe(404);
    expect(json<{ slug: string }>(await request("/api/admin/restaurant", { jar })).slug).toBe(world.a2.restaurant.slug);
    expect((await post("/api/admin/me/restaurant", jar, { restaurantId: world.a1.restaurant.id })).status).toBe(200);
    expect((await request("/api/admin/webhooks", { jar })).status).toBe(200);
  });

  it("does not fall back to another restaurant when the chosen one is taken away", async () => {
    await post("/api/admin/me/restaurant", jar, { restaurantId: world.a2.restaurant.id });
    await db
      .delete(schema.userRestaurants)
      .where(and(eq(schema.userRestaurants.userId, person.user.id), eq(schema.userRestaurants.restaurantId, world.a2.restaurant.id)));
    const res = await put("/api/admin/restaurant", jar, { description: "Im falschen Haus" });
    expect(res.status).toBe(403);
    expect(json<{ code: string }>(res).code).toBe("NO_RESTAURANT");
    const me = json<{ restaurantState: string }>(await request("/api/admin/me", { jar }));
    expect(me.restaurantState).toBe("lost");
    const [a1] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.id, world.a1.restaurant.id));
    expect(a1.description).not.toBe("Im falschen Haus");
  });
});

// ── Guard rails ─────────────────────────────────────────────────────

describe("guard rails", () => {
  it("nobody grants a permission they do not hold", async () => {
    // A manager holds no billing.manage, roles.manage or audit.read.
    const invite = await post("/api/admin/team", manager, {
      firstName: "Neue",
      lastName: "Inhaberin",
      email: uniqueEmail("invite"),
      role: "restaurant_owner",
    });
    expect(invite.status).toBe(403);
    expect(json<{ code: string; missing: string[] }>(invite).code).toBe("CANNOT_GRANT");
    expect(json<{ missing: string[] }>(invite).missing).toContain("billing.manage");

    const promote = await patch(`/api/admin/team/${world.members.host.user.id}`, manager, { role: "restaurant_owner" });
    expect(promote.status).toBe(403);

    // The owner builds a role with billing; the manager cannot assign it.
    const role = await post("/api/admin/roles", owner, { name: "Kasse", permissions: ["billing.read", "billing.manage", "settings.read"] });
    expect(role.status).toBe(201);
    const assign = await patch(`/api/admin/team/${world.members.host.user.id}`, manager, { customRoleId: json<{ id: string }>(role).id });
    expect(assign.status).toBe(403);

    // What the manager does hold, the manager may hand out.
    const ok = await patch(`/api/admin/team/${world.members.viewer.user.id}`, manager, { role: "host" });
    expect(ok.status).toBe(200);
    await patch(`/api/admin/team/${world.members.viewer.user.id}`, owner, { role: "viewer" });
  });

  it("nobody changes or removes somebody who holds more", async () => {
    const ownerId = world.members.restaurant_owner.user.id;
    expect((await patch(`/api/admin/team/${ownerId}`, manager, { role: "host" })).status).toBe(403);
    expect((await del(`/api/admin/team/${ownerId}`, manager)).status).toBe(403);
    expect(json<{ code: string }>(await del(`/api/admin/team/${ownerId}`, manager)).code).toBe("CANNOT_MANAGE_MEMBER");
    // A host has no say over the team at all.
    expect((await del(`/api/admin/team/${world.members.viewer.user.id}`, host)).status).toBe(403);
    expect((await request("/api/admin/team", { jar: host })).status).toBe(403);
  });

  it("a manager cannot create a login for the owner", async () => {
    const res = await post("/api/admin/staff-app/generate", manager, { userId: world.members.restaurant_owner.user.id });
    expect(res.status).toBe(403);
    expect(json<{ code: string }>(res).code).toBe("CANNOT_MANAGE_MEMBER");
    // For somebody below, yes; but not with more than the manager holds.
    expect((await post("/api/admin/staff-app/generate", manager, { userId: world.members.host.user.id })).status).toBe(200);
    // A manager's device cannot mint logins either.
    const device = await pairDevice(world.members.manager.user.id, world.a1.restaurant.id);
    const viaDevice = await request("/api/admin/staff-app/generate", {
      method: "POST",
      bearer: device.token,
      json: { userId: world.members.host.user.id },
    });
    expect(viaDevice.status).toBe(403);
  });

  it("a custom role holds restaurant permissions only", async () => {
    for (const permissions of [
      ["reservations.read", "org.users.manage"],
      ["platform.impersonate"],
      ["reservations.read", "platform.restaurants.read"],
    ]) {
      const res = await post("/api/admin/roles", owner, { name: `Zu weit ${permissions.length}${permissions[0]}`, permissions });
      expect(res.status, permissions.join(",")).toBe(400);
      expect(json<{ code: string }>(res).code).toBe("PERMISSION_OUT_OF_SCOPE");
    }
    const unknown = await post("/api/admin/roles", owner, { name: "Unbekannt", permissions: ["made.up"] });
    expect(unknown.status).toBe(400);
    expect(json<{ code: string }>(unknown).code).toBe("UNKNOWN_PERMISSION");

    // Even written straight into the column, such a key grants nothing.
    const [smuggled] = await db
      .insert(schema.customRoles)
      .values({ restaurantId: world.a1.restaurant.id, name: "Geschmuggelt", permissions: ["settings.read", "platform.users.manage", "org.users.manage"] })
      .returning();
    const person = await createUser({ role: "viewer", orgId: world.orgA.id });
    await addMember(person.user.id, world.a1.restaurant.id, "viewer", { customRoleId: smuggled.id });
    const jar = await sessionOf(person);
    const me = json<{ permissions: string[]; accountPermissions: string[]; role: string }>(await request("/api/admin/me", { jar }));
    expect(me.permissions).toEqual(["settings.read"]);
    expect(me.accountPermissions).toEqual([]);
    expect(me.role).toBe("custom");
    expect((await request("/api/platform/users", { jar })).status).toBe(403);
  });

  it("custom roles work, and only for what they list", async () => {
    const created = await post("/api/admin/roles", owner, {
      name: "Abendservice",
      description: "Reservierungen und Gäste",
      permissions: ["reservations.read", "reservations.read_all", "reservations.status", "guests.read", "settings.read"],
    });
    expect(created.status).toBe(201);
    const roleId = json<{ id: string }>(created).id;
    expect((await post("/api/admin/roles", owner, { name: "abendservice", permissions: [] })).status).toBe(409);

    const person = await createUser({ role: "manager", orgId: world.orgA.id });
    await addMember(person.user.id, world.a1.restaurant.id, "manager");
    expect((await patch(`/api/admin/team/${person.user.id}`, owner, { customRoleId: roleId })).status).toBe(200);
    const jar = await sessionOf(person);
    expect((await request("/api/admin/guests", { jar })).status).toBe(200);
    expect((await request("/api/admin/webhooks", { jar })).status).toBe(403);
    expect((await patch(`/api/admin/reservations/${world.a1.reservation.id}`, jar, { notes: "x" })).status).toBe(403);

    // Editing the role changes what its members can do at once.
    expect((await patch(`/api/admin/roles/${roleId}`, owner, { permissions: ["reservations.read", "settings.read"] })).status).toBe(200);
    expect((await request("/api/admin/guests", { jar })).status).toBe(403);

    // In use: cannot be deleted. Reassign, then it can.
    expect((await del(`/api/admin/roles/${roleId}`, owner)).status).toBe(409);
    expect((await patch(`/api/admin/team/${person.user.id}`, owner, { role: "host" })).status).toBe(200);
    expect((await del(`/api/admin/roles/${roleId}`, owner)).status).toBe(200);
  });

  it("a role can be copied only by somebody who may manage roles in both restaurants", async () => {
    const roleId = world.a1.customRole.id;
    // The owner of A1 has no access to A2 or B1.
    expect((await post(`/api/admin/roles/${roleId}/copy`, owner, { restaurantId: world.a2.restaurant.id })).status).toBe(404);
    expect((await post(`/api/admin/roles/${roleId}/copy`, owner, { restaurantId: world.b1.restaurant.id })).status).toBe(404);

    // Owner in A1, host in A2: may not manage roles there.
    const both = await createUser({ role: "viewer", orgId: world.orgA.id });
    await addMember(both.user.id, world.a1.restaurant.id, "restaurant_owner", { createdAt: new Date(Date.now() - 86_400_000) });
    await addMember(both.user.id, world.a2.restaurant.id, "host");
    const jar = await sessionOf(both);
    expect((await post(`/api/admin/roles/${roleId}/copy`, jar, { restaurantId: world.a2.restaurant.id })).status).toBe(403);

    // The organisation owner manages roles in both.
    const orgOwner = await sessionOf(world.orgOwner);
    await enterRestaurant(orgOwner, world.a1.restaurant.id);
    const copy = await post(`/api/admin/roles/${roleId}/copy`, orgOwner, { restaurantId: world.a2.restaurant.id, name: "Schichtleitung (Kopie)" });
    expect(copy.status).toBe(201);
    expect(json<{ restaurantId: string }>(copy).restaurantId).toBe(world.a2.restaurant.id);
    expect((await post(`/api/admin/roles/${roleId}/copy`, orgOwner, { restaurantId: world.b1.restaurant.id })).status).toBe(404);
  });

  it("the last owner cannot be removed or demoted, from the admin or the platform", async () => {
    const rid = world.a2.restaurant.id;
    const first = await createUser({ role: "viewer", orgId: world.orgA.id });
    const second = await createUser({ role: "viewer", orgId: world.orgA.id });
    await addMember(first.user.id, rid, "restaurant_owner");
    await addMember(second.user.id, rid, "restaurant_owner");
    const firstJar = await sessionOf(first);
    const admin = await sessionOf(world.platformAdmin);

    // Two owners: one may demote the other.
    expect((await patch(`/api/admin/team/${second.user.id}`, firstJar, { role: "manager" })).status).toBe(200);
    // Now `first` is the last owner.
    expect((await patch(`/api/admin/team/${first.user.id}`, firstJar, { role: "manager" })).status).toBe(400); // own role
    for (const res of [
      await patch(`/api/platform/users/${first.user.id}/restaurants/${rid}`, admin, { role: "host" }),
      await del(`/api/platform/users/${first.user.id}/restaurants/${rid}`, admin),
      await del(`/api/platform/users/${first.user.id}`, admin),
    ]) {
      expect(res.status).toBe(409);
      expect(json<{ code: string }>(res).code).toBe("LAST_OWNER");
    }
    const orgOwner = await sessionOf(world.orgOwner);
    await enterRestaurant(orgOwner, rid);
    expect((await patch(`/api/admin/team/${first.user.id}`, orgOwner, { role: "host" })).status).toBe(409);
    expect((await del(`/api/admin/team/${first.user.id}`, orgOwner)).status).toBe(409);
    // A custom role does not count as owner either.
    const role = await post("/api/admin/roles", orgOwner, { name: "Fast-Inhaber", permissions: ["settings.read"] });
    expect((await patch(`/api/admin/team/${first.user.id}`, orgOwner, { customRoleId: json<{ id: string }>(role).id })).status).toBe(409);

    const [still] = await db
      .select()
      .from(schema.userRestaurants)
      .where(and(eq(schema.userRestaurants.userId, first.user.id), eq(schema.userRestaurants.restaurantId, rid)));
    expect(still.role).toBe("restaurant_owner");

    // With a second owner again, the first can go.
    expect((await patch(`/api/admin/team/${second.user.id}`, orgOwner, { role: "restaurant_owner" })).status).toBe(200);
    expect((await del(`/api/admin/team/${first.user.id}`, orgOwner)).status).toBe(200);
  });

  it("a membership never carries a role above the restaurant", async () => {
    const admin = await sessionOf(world.platformAdmin);
    const target = world.members.viewer.user.id;
    for (const role of ["platform_admin", "org_owner", "platform_support"]) {
      const res = await patch(`/api/platform/users/${target}/restaurants/${world.a1.restaurant.id}`, admin, { role });
      expect(res.status, role).toBe(400);
      expect((await patch(`/api/admin/team/${target}`, owner, { role })).status, role).toBe(400);
    }
    await expect(
      db
        .update(schema.userRestaurants)
        .set({ role: "org_owner" })
        .where(and(eq(schema.userRestaurants.userId, target), eq(schema.userRestaurants.restaurantId, world.a1.restaurant.id))),
    ).rejects.toThrow();
  });

  it("an API key cannot be given more than its creator holds or more than a key may hold", async () => {
    // Not a permission a key may hold.
    const admin = await post("/api/admin/api-keys", owner, { name: "Zu viel", scopes: ["api.restaurants.read", "billing.manage"] });
    expect(admin.status).toBe(400);
    expect(json<{ code: string }>(admin).code).toBe("NOT_AN_API_KEY_PERMISSION");
    expect((await post("/api/admin/api-keys", owner, { name: "Unbekannt", scopes: ["made.up"] })).status).toBe(400);

    // A key permission the creator does not hold: a custom role with key
    // management but without guest data.
    const role = await post("/api/admin/roles", owner, {
      name: "Integrationen",
      permissions: ["apikeys.read", "apikeys.manage", "api.restaurants.read", "settings.read"],
    });
    const person = await createUser({ role: "viewer", orgId: world.orgA.id });
    await addMember(person.user.id, world.a1.restaurant.id, "viewer", { customRoleId: json<{ id: string }>(role).id });
    const jar = await sessionOf(person);
    const above = await post("/api/admin/api-keys", jar, { name: "Darüber", scopes: ["api.restaurants.read", "guests.read"] });
    expect(above.status).toBe(403);
    expect(json<{ code: string; missing: string[] }>(above).missing).toEqual(["guests.read"]);
    // The default scopes include availability, which this role lacks.
    expect((await post("/api/admin/api-keys", jar, { name: "Standard" })).status).toBe(403);
    const within = await post("/api/admin/api-keys", jar, { name: "Passt", scopes: ["api.restaurants.read"] });
    expect(within.status).toBe(201);
    const key = json<{ key: string; scopes: string[] }>(within);
    expect(key.scopes).toEqual(["api.restaurants.read"]);
    expect((await request(`/api/v1/restaurant/${world.a1.restaurant.slug}/info`, { apiKey: key.key })).status).toBe(200);
    expect((await request(`/api/v1/restaurant/${world.a1.restaurant.slug}/availability`, { apiKey: key.key })).status).toBe(403);
  });

  it("a key survives its creator", async () => {
    const creator = await createUser({ role: "viewer", orgId: world.orgA.id });
    await addMember(creator.user.id, world.a1.restaurant.id, "manager");
    const jar = await sessionOf(creator);
    const made = json<{ key: string }>(await post("/api/admin/api-keys", jar, { name: "Bleibt" }));
    const admin = await sessionOf(world.platformAdmin);
    expect((await del(`/api/platform/users/${creator.user.id}`, admin)).status).toBe(200);
    expect((await request(`/api/v1/restaurant/${world.a1.restaurant.slug}/info`, { apiKey: made.key })).status).toBe(200);
  });

  it("an unknown OAuth scope is refused", async () => {
    await db
      .insert(schema.oauthClients)
      .values({ clientId: "scope-client", name: "Scope Client", redirectUris: ["https://client.example.test/cb"] })
      .onConflictDoNothing();
    const query = (scope: string) =>
      "/api/oauth/authorize?" +
      new URLSearchParams({
        response_type: "code",
        client_id: "scope-client",
        redirect_uri: "https://client.example.test/cb",
        code_challenge: "x".repeat(43),
        code_challenge_method: "S256",
        scope,
      });
    for (const scope of ["anything", "restaurants admin", ""]) {
      const res = await request(query(scope), { jar: owner });
      expect(res.status, scope).toBe(400);
      expect(json<{ error: string }>(res).error).toBe("invalid_scope");
    }
    const ok = await request(query("restaurants"), { jar: owner });
    expect(ok.status).toBeGreaterThanOrEqual(300);
    expect(ok.status).toBeLessThan(400);
    expect(ok.location).toContain("/api/oauth/consent");

    // The scope cannot be widened between consent and grant either.
    const csrf = new URL(ok.location!, "http://localhost").searchParams.get("csrf")!;
    const grant = await request("/api/oauth/authorize", {
      method: "POST",
      jar: owner,
      form: {
        client_id: "scope-client",
        redirect_uri: "https://client.example.test/cb",
        code_challenge: "x".repeat(43),
        scope: "restaurants everything",
        action: "approve",
        csrf,
      },
    });
    expect(grant.status).toBe(400);
    const codes = await db.select().from(schema.oauthAuthorizationCodes).where(eq(schema.oauthAuthorizationCodes.clientId, "scope-client"));
    expect(codes).toEqual([]);
  });
});

// ── Own account ─────────────────────────────────────────────────────

describe("own account", () => {
  it("the login e-mail changes only with the current password", async () => {
    const person = await createUser({ role: "viewer", orgId: world.orgA.id });
    await addMember(person.user.id, world.a1.restaurant.id, "host");
    const jar = await login(person.email, person.password);
    const next = uniqueEmail("renamed");

    expect((await put("/api/platform/settings", jar, { email: next })).status).toBe(400);
    expect((await put("/api/platform/settings", jar, { email: next, currentPassword: "falsch" })).status).toBe(400);
    const [unchanged] = await db.select().from(schema.users).where(eq(schema.users.id, person.user.id));
    expect(unchanged.email).toBe(person.email);

    // The name needs no password.
    expect((await put("/api/platform/settings", jar, { firstName: "Umbenannt" })).status).toBe(200);
    // With the password the change is asked for, not made: the login stays
    // the old address until the link sent to the new one is used
    // (tests/api/email-change.api.test.ts covers the rest).
    const asked = await put("/api/platform/settings", jar, { email: next, currentPassword: person.password });
    expect(asked.status).toBe(200);
    expect(json<{ email: string; pendingEmail: { newEmail: string } }>(asked)).toMatchObject({
      email: person.email,
      pendingEmail: { newEmail: next },
    });
    const [waiting] = await db.select().from(schema.users).where(eq(schema.users.id, person.user.id));
    expect(waiting.email).toBe(person.email);
  });

  it("a password change ends every other session, device and grant, and keeps the one that made it", async () => {
    const person = await createUser({ role: "viewer", orgId: world.orgA.id });
    await addMember(person.user.id, world.a1.restaurant.id, "manager");
    forgetLogins();
    const here = await login(person.email, person.password);
    forgetLogins();
    const elsewhere = await login(person.email, person.password);
    const device = await pairDevice(person.user.id, world.a1.restaurant.id);
    const oauth = await createOAuthToken(person.user.id, world.a1.restaurant.id, "restaurants");
    const key = await createScopedApiKey(world.a1.restaurant.id, ["api.restaurants.read"], person.user.id);
    const info = `/api/v1/restaurant/${world.a1.restaurant.slug}/info`;
    expect((await request("/api/admin/dashboard", { jar: elsewhere })).status).toBe(200);
    expect((await request(info, { bearer: oauth })).status).toBe(200);

    const change = await post("/api/platform/settings/password", here, { currentPassword: person.password, newPassword: "Ganz-neues-Passwort-9" });
    expect(change.status).toBe(200);

    expect((await request("/api/admin/dashboard", { jar: elsewhere })).status).toBe(401);
    expect((await request("/api/admin/me", { jar: elsewhere })).status).toBe(401);
    expect((await request("/api/admin/dashboard", { bearer: device.token })).status).toBe(401);
    expect((await request(info, { bearer: oauth })).status).toBe(401);
    // The session that made the change goes on.
    expect((await request("/api/admin/dashboard", { jar: here })).status).toBe(200);
    // The restaurant's API key is not the person's credential.
    expect((await request(info, { apiKey: key.key })).status).toBe(200);

    // A browser cannot talk a dead session back to life through next-auth's
    // session update.
    const csrf = json<{ csrfToken: string }>(await request("/api/auth/csrf", { jar: elsewhere })).csrfToken;
    await request("/api/auth/session", { method: "POST", jar: elsewhere, json: { csrfToken: csrf, data: { sessionVersion: 1 } } });
    expect((await request("/api/admin/dashboard", { jar: elsewhere })).status).toBe(401);
    forgetLogins();
  });

  it("resend-invite does nothing for an active account", async () => {
    const res = await post("/api/auth/resend-invite", owner);
    expect(res.status).toBe(409);
    const tokens = await db
      .select()
      .from(schema.passwordResetTokens)
      .where(eq(schema.passwordResetTokens.userId, world.members.restaurant_owner.user.id));
    expect(tokens).toEqual([]);
  });
});

// ── What each role sees ─────────────────────────────────────────────

describe("data a role may not see", () => {
  it("the day plan: today only, names only", async () => {
    const service = await sessionOf(world.members.service);
    const a = world.a1;
    const today = json<Array<{ id: string; guest: Record<string, unknown> }>>(
      await request(`/api/admin/reservations?date=${a.reservation.date}`, { jar: service }),
    );
    expect(today.map((r) => r.id)).toContain(a.reservation.id);
    // The name, and whether a mail can reach the guest (LT-002), not the address.
    for (const r of today) expect(Object.keys(r.guest).sort()).toEqual(["firstName", "hasEmail", "id", "lastName"]);

    const old = await request(`/api/admin/reservations?date=${a.oldReservation.date}`, { jar: service });
    expect(json<unknown[]>(old)).toEqual([]);
    expect((await request(`/api/admin/reservations/${a.oldReservation.id}`, { jar: service })).status).toBe(404);
    expect((await patch(`/api/admin/reservations/${a.oldReservation.id}`, service, { status: "no_show" })).status).toBe(404);
    const week = json<{ reservations: Array<{ id: string }> }>(
      await request("/api/admin/reservations/week?from=2020-01-01&to=2030-01-01", { jar: service }),
    );
    expect(week.reservations.map((r) => r.id)).not.toContain(a.oldReservation.id);

    // The host sees the old one, with the guest's contact data.
    const hostOld = json<Array<{ id: string; guest: { email?: string } }>>(
      await request(`/api/admin/reservations?date=${a.oldReservation.date}`, { jar: host }),
    );
    expect(hostOld.map((r) => r.id)).toContain(a.oldReservation.id);
    expect(hostOld[0].guest.email).toBe(a.guest.email);
  });

  it("a host no longer reads billing ids, webhooks, keys, the data export or the loyalty export", async () => {
    // The restaurant's own Stripe ids are gone for everybody (migration
    // 0071, W-101); billing lives with the organisation.
    for (const jar of [host, owner]) {
      const restaurant = json<Record<string, unknown>>(await request("/api/admin/restaurant", { jar }));
      expect(Object.keys(restaurant).filter((key) => /stripe|^plan$|trialEndsAt/i.test(key))).toEqual([]);
    }
    // The organisation's billing answer: the owner gets the overview with the
    // customer, the plan and the founding-partner flag (S3PR-03), the host
    // only the short summary the admin banner needs.
    const ownerBilling = json<Record<string, unknown>>(await request("/api/billing/status", { jar: owner }));
    expect(ownerBilling).toHaveProperty("subscription");
    expect(ownerBilling).toHaveProperty("foundingPartner");
    const hostBilling = json<Record<string, unknown>>(await request("/api/billing/status", { jar: host }));
    expect(hostBilling).toHaveProperty("status");
    for (const key of ["subscription", "foundingPartner", "organisation", "plan", "invoices"]) {
      expect(hostBilling, key).not.toHaveProperty(key);
    }
    expect(JSON.stringify(hostBilling)).not.toMatch(/cus_|sub_|stripe/i);
    // The export of all the restaurant's data is the owner's (S3PR-05).
    expect((await request("/api/admin/export", { jar: host })).status).toBe(403);
    expect((await request("/api/admin/export?scope=organisation", { jar: host })).status).toBe(403);

    expect((await request("/api/admin/webhooks", { jar: host })).status).toBe(403);
    expect((await request(`/api/admin/webhooks/${world.a1.webhook.id}/deliveries`, { jar: host })).status).toBe(403);
    expect((await request("/api/admin/api-keys", { jar: host })).status).toBe(403);

    // The list answers one page at a time: { cards, total, limit, offset, counts }.
    const { cards } = json<{ cards: Array<{ qrToken: unknown; email?: unknown; phone?: unknown }> }>(
      await request("/api/admin/loyalty/cards", { jar: host }),
    );
    expect(cards.length).toBeGreaterThan(0);
    for (const c of cards) {
      expect(c.qrToken).toBeNull();
      expect(c.email ?? null).toBeNull();
      expect(c.phone ?? null).toBeNull();
    }
    const full = json<{ cards: Array<{ qrToken: unknown }> }>(
      await request(`/api/admin/loyalty/cards?q=${world.a1.card.cardNumber}`, { jar: owner }),
    );
    expect(full.cards[0].qrToken).toBe(world.a1.card.qrToken);
  });
});
