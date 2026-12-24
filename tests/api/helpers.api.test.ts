import { beforeAll, describe, expect, it } from "vitest";
import { apiKeyRequest, login, sessionOf, staffRequest, tryLogin } from "../helpers/auth";
import { db, dropSnapshot, resetDb, restoreSnapshot, schema, snapshotDb, snapshotLabel, sql } from "../helpers/db";
import { TEST_DB_NAME } from "../helpers/env";
import {
  createApiKey,
  createOwnedRestaurant,
  createPlatformAdmin,
  createStaffToken,
  createUser,
  type OwnedRestaurant,
} from "../helpers/fixtures";
import { request } from "../helpers/http";

// The helpers in tests/helpers are what every other API test stands on.
// These tests check them against the real server, and double as examples.

describe("test environment", () => {
  it("talks to the test database, not the dev one", async () => {
    const [row] = await sql<{ name: string }[]>`select current_database() as name`;
    expect(row.name).toBe(TEST_DB_NAME);
  });

  it("has a healthy server that reads the same database", async () => {
    expect((await request("/api/health")).json()).toMatchObject({ ok: true, mail: { state: "ok" } });
    await resetDb();
    const { restaurant } = await createOwnedRestaurant({ name: "Sichtbar für den Server" });
    const res = await request(`/api/booking/${restaurant.slug}`);
    expect(res.json<{ name: string }>().name).toBe("Sichtbar für den Server");
  });
});

describe("resetDb and snapshots", () => {
  it("empties every table but keeps the migration bookkeeping", async () => {
    await createOwnedRestaurant();
    await resetDb();
    expect(await db.select().from(schema.restaurants)).toEqual([]);
    expect(await db.select().from(schema.users)).toEqual([]);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from _migrations`;
    expect(n).toBeGreaterThan(0);
  });

  it("restores a snapshot exactly, including rows that reference each other", async () => {
    await resetDb();
    const home = await createOwnedRestaurant({ name: "Im Snapshot" });
    await snapshotDb("helpers_test", "v1");
    expect(await snapshotLabel("helpers_test")).toBe("v1");
    expect(await snapshotLabel("gibt_es_nicht")).toBeNull();

    await resetDb();
    await createOwnedRestaurant({ name: "Nach dem Snapshot" });
    await restoreSnapshot("helpers_test");

    const restaurants = await db.select().from(schema.restaurants);
    expect(restaurants.map((r) => r.name)).toEqual(["Im Snapshot"]);
    expect(await db.select().from(schema.tables)).toHaveLength(home.tables.length);
    expect(await db.select().from(schema.userRestaurants)).toHaveLength(1);
    // The restored account still works against the server.
    expect((await tryLogin(home.owner.email, home.owner.password)).ok).toBe(true);
    await dropSnapshot("helpers_test");
    expect(await snapshotLabel("helpers_test")).toBeNull();
  });
});

describe("seed world", () => {
  // The first load runs lib/db/seed.ts (some seconds) and keeps a copy; every
  // later resetDb({ seed: true }) restores the copy until the seed changes.
  it("loads into the test database and comes back unchanged on the next reset", async () => {
    await resetDb({ seed: true });
    const restaurants = await db.select().from(schema.restaurants);
    const users = await db.select().from(schema.users);
    expect(restaurants.length).toBeGreaterThan(0);
    expect(users.length).toBeGreaterThan(0);
    expect(await snapshotLabel("seed")).toMatch(/^seed:/);

    await createOwnedRestaurant({ name: "Nicht Teil der Seed-Welt" });
    await resetDb({ seed: true });
    expect(await db.select().from(schema.restaurants)).toHaveLength(restaurants.length);
    expect(await db.select().from(schema.users)).toHaveLength(users.length);

    // The server serves the seeded restaurants.
    const res = await request(`/api/booking/${restaurants[0].slug}`);
    expect(res.status).toBe(200);
  }, 180_000);
});

describe("ways to authenticate", () => {
  let home: OwnedRestaurant;

  beforeAll(async () => {
    await resetDb();
    home = await createOwnedRestaurant();
  });

  it("login() gives a session for each role", async () => {
    const manager = await createUser({ role: "manager", restaurantId: home.restaurant.id });
    const admin = await createPlatformAdmin();

    expect(await sessionOf(await login(home.owner.email, home.owner.password))).toMatchObject({
      role: "restaurant_owner",
      restaurantId: home.restaurant.id,
    });
    expect(await sessionOf(await login(manager.email, manager.password))).toMatchObject({
      role: "manager",
      restaurantId: home.restaurant.id,
    });
    const adminJar = await login(admin.email, admin.password);
    expect(await sessionOf(adminJar)).toMatchObject({ role: "platform_admin", restaurantId: null });
    expect((await request("/api/platform/restaurants", { jar: adminJar })).status).toBe(200);
  });

  it("login() throws on wrong credentials and tryLogin() reports them", async () => {
    await expect(login(home.owner.email, "falsch")).rejects.toThrow(/Login as .* failed/);
    const result = await tryLogin("niemand@platzeo-test.example", "egal");
    expect(result).toMatchObject({ ok: false, user: null });
  });

  it("a staff app token reaches the admin API of its restaurant", async () => {
    const { token } = await createStaffToken(home.owner.user.id, {
      deviceForRestaurantId: home.restaurant.id,
    });
    const res = await staffRequest(token, "/api/admin/restaurant");
    expect(res.status, res.body).toBe(200);
    expect(res.json<{ slug: string }>().slug).toBe(home.restaurant.slug);
  });

  it("an expired or revoked staff app token is refused", async () => {
    const expired = await createStaffToken(home.owner.user.id, { ttlMs: -1000 });
    const revoked = await createStaffToken(home.owner.user.id, { revoked: true });
    expect((await staffRequest(expired.token, "/api/admin/restaurant")).status).toBe(401);
    expect((await staffRequest(revoked.token, "/api/admin/restaurant")).status).toBe(401);
  });

  it("an API key reaches the public API v1 and nothing else", async () => {
    const key = await createApiKey(home.owner.user.id, home.restaurant.id);
    const res = await apiKeyRequest(key, "/api/v1/restaurants");
    expect(res.status, res.body).toBe(200);
    expect(res.json<{ slug: string }[]>().map((r) => r.slug)).toEqual([home.restaurant.slug]);

    const withoutScopes = await createApiKey(home.owner.user.id, home.restaurant.id, []);
    expect((await apiKeyRequest(withoutScopes, "/api/v1/restaurants")).status).toBe(403);

    expect((await apiKeyRequest(`${key}x`, "/api/v1/restaurants")).status).toBe(401);
    expect((await request("/api/v1/restaurants")).status).toBe(401);
    expect((await apiKeyRequest(key, "/api/admin/restaurant")).status).toBe(401);
  });
});
