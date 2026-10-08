/**
 * Small server fixes that came with the team, device and API-key screens:
 * malformed ids and bodies get a 4xx instead of a 500 (AC-311), and the
 * password change refuses an unchanged password and limits wrong attempts
 * (AC-312, AC-313).
 */
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { DEFAULT_PASSWORD, createOwnedRestaurant, createUser, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";
import { pairDevice } from "../helpers/roles";

let home: OwnedRestaurant;
let owner: CookieJar;

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant();
  owner = await login(home.owner.email, home.owner.password);
});

describe("ids that are no uuid", () => {
  it.each([
    ["GET", "/api/admin/staff-app/devices/abc/sessions"],
    ["DELETE", "/api/admin/staff-app/devices/abc/sessions"],
    ["DELETE", "/api/admin/staff-app/devices/abc"],
    ["PATCH", "/api/admin/staff-app/devices/abc"],
    ["DELETE", "/api/admin/api-keys/abc"],
  ] as const)("%s %s answers 404", async (method, path) => {
    const res = await request(path, { method, jar: owner, ...(method === "PATCH" ? { json: { name: "x" } } : {}) });
    expect(res.status, res.body).toBe(404);
    expect(res.json<{ code: string }>().code).toBe("NOT_FOUND");
  });

  it("a real device still answers", async () => {
    const device = await pairDevice(home.owner.user.id, home.restaurant.id);
    const res = await request(`/api/admin/staff-app/devices/${device.deviceId}/sessions`, { jar: owner });
    expect(res.status).toBe(200);
    expect(res.json<{ sessions: unknown[] }>().sessions).toHaveLength(1);
  });
});

describe("POST /api/admin/staff-app/exchange", () => {
  it.each([
    ["no JSON", { body: "not json", headers: { "content-type": "application/json" } }],
    ["a JSON list", { json: [] }],
    ["a JSON string", { json: "token" }],
  ])("answers 400 to %s", async (_name, options) => {
    const res = await request("/api/admin/staff-app/exchange", { method: "POST", ...options });
    expect(res.status, res.body).toBe(400);
  });
});

describe("POST /api/platform/settings/password", () => {
  async function sessionVersion(userId: string): Promise<number> {
    const [row] = await db
      .select({ v: schema.users.sessionVersion })
      .from(schema.users)
      .where(eq(schema.users.id, userId));
    return row.v;
  }

  it("refuses the current password as the new one and leaves the sessions alone", async () => {
    const account = await createUser({ role: "host", restaurantId: home.restaurant.id });
    const jar = await login(account.email, account.password);
    const before = await sessionVersion(account.user.id);
    const res = await request("/api/platform/settings/password", {
      jar,
      json: { currentPassword: DEFAULT_PASSWORD, newPassword: DEFAULT_PASSWORD },
    });
    expect(res.status, res.body).toBe(400);
    const body = res.json<{ code: string; error: string }>();
    expect(body.code).toBe("PASSWORD_UNCHANGED");
    expect(body.error).toBe("Das neue Passwort muss sich vom aktuellen unterscheiden.");
    expect(await sessionVersion(account.user.id)).toBe(before);
    // The session still works.
    expect((await request("/api/admin/me", { jar })).status).toBe(200);
  });

  it("still changes to a different password", async () => {
    const account = await createUser({ role: "host", restaurantId: home.restaurant.id });
    const jar = await login(account.email, account.password);
    const res = await request("/api/platform/settings/password", {
      jar,
      json: { currentPassword: DEFAULT_PASSWORD, newPassword: "Ganz-anderes-Passwort-7" },
    });
    expect(res.status, res.body).toBe(200);
  });

  it("stops answering after ten attempts in a quarter of an hour", async () => {
    const account = await createUser({ role: "host", restaurantId: home.restaurant.id });
    const jar = await login(account.email, account.password);
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const res = await request("/api/platform/settings/password", {
        jar,
        json: { currentPassword: `falsch-${i}`, newPassword: "Ganz-anderes-Passwort-7" },
      });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(400));
    expect(statuses.slice(10)).toEqual([429, 429]);
    // Even the right password has to wait now.
    const res = await request("/api/platform/settings/password", {
      jar,
      json: { currentPassword: DEFAULT_PASSWORD, newPassword: "Ganz-anderes-Passwort-7" },
    });
    expect(res.status).toBe(429);
    expect(res.json<{ error: string }>().error).toMatch(/Zu viele Versuche/);
  });
});
