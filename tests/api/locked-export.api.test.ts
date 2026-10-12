/**
 * A restaurant the platform locked can still be exported by its owners
 * (S3B2-03, decision of 2026-10-12): the restaurant owner and the
 * organisation owner take their data along. Nothing else about the locked
 * restaurant opens, and nobody else gets the export.
 */
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db, resetDb, schema } from "../helpers/db";
import { createUser, type TestUser } from "../helpers/fixtures";
import { request } from "../helpers/http";
import {
  addMember,
  createFullRestaurant,
  createOrganisation,
  enterRestaurant,
  sessionOf,
  type RestaurantRows,
} from "../helpers/roles";
import { readZip } from "../helpers/zip-reader";

type Refusal = { error: string; code: string };

describe("the export of a locked restaurant", () => {
  let locked: RestaurantRows;
  let open: RestaurantRows;
  let owner: TestUser;
  let orgOwner: TestUser;
  let manager: TestUser;
  let custom: TestUser;
  let admin: TestUser;

  beforeAll(async () => {
    await resetDb();
    const org = await createOrganisation("Sperrprobe GmbH");
    locked = await createFullRestaurant(org.id, "gesperrt");
    open = await createFullRestaurant(org.id, "offen");
    owner = await createUser({ role: "restaurant_owner", restaurantId: locked.restaurant.id });
    manager = await createUser({ role: "manager", restaurantId: locked.restaurant.id });
    orgOwner = await createUser({ role: "org_owner", orgId: org.id });
    // A custom role the owner gave the export to: not an owner.
    await db
      .update(schema.customRoles)
      .set({ permissions: ["settings.read", "settings.export"] })
      .where(eq(schema.customRoles.id, locked.customRole.id));
    custom = await createUser({ role: "viewer" });
    await addMember(custom.user.id, locked.restaurant.id, "viewer", { customRoleId: locked.customRole.id });
    admin = await createUser({ role: "platform_admin" });

    await db.update(schema.restaurants).set({ status: "suspended" }).where(eq(schema.restaurants.id, locked.restaurant.id));
  });

  const exportsOf = async (restaurantId: string) =>
    db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.restaurantId, restaurantId), eq(schema.auditLog.action, "settings.exported")));

  it("gives the restaurant owner the ZIP and logs it", async () => {
    const jar = await sessionOf(owner);
    const res = await request("/api/admin/export", { jar });
    expect(res.status, res.body.slice(0, 300)).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    const files = readZip(res.buffer);
    expect(Object.keys(files).sort()).toEqual(["daten.json", "gaeste.csv", "reservierungen.csv", "restaurant.json"]);
    expect(JSON.parse(files["restaurant.json"]).restaurant.id).toBe(locked.restaurant.id);

    const logged = await exportsOf(locked.restaurant.id);
    expect(logged).toHaveLength(1);
    expect(logged[0].actorUserId).toBe(owner.user.id);
    expect(logged[0].meta).toEqual({ scope: "restaurant" });
  });

  it("keeps everything else of the locked restaurant closed to the owner", async () => {
    const jar = await sessionOf(owner);
    for (const path of ["/api/admin/dashboard", "/api/admin/areas", "/api/admin/audit"]) {
      const res = await request(path, { jar });
      expect(res.status, path).toBe(403);
      expect(res.json<Refusal>().code, path).toBe("TENANT_LOCKED");
    }
    // The whole organisation stays the organisation owner's.
    const wide = await request("/api/admin/export?scope=organisation", { jar });
    expect(wide.status).toBe(403);
    expect(wide.json<Refusal>().code).toBe("FORBIDDEN");
  });

  it("gives the organisation owner the locked restaurant and the whole organisation", async () => {
    const jar = await sessionOf(orgOwner);
    expect(await enterRestaurant(jar, locked.restaurant.id)).toBe(200);
    const one = await request("/api/admin/export", { jar });
    expect(one.status, one.body.slice(0, 300)).toBe(200);
    expect(JSON.parse(readZip(one.buffer)["restaurant.json"]).restaurant.id).toBe(locked.restaurant.id);

    const wide = await request("/api/admin/export?scope=organisation", { jar });
    expect(wide.status, wide.body.slice(0, 300)).toBe(200);
    const names = Object.keys(readZip(wide.buffer));
    expect(names).toContain(`${locked.restaurant.slug}/daten.json`);
    expect(names).toContain(`${open.restaurant.slug}/daten.json`);

    const logged = await exportsOf(locked.restaurant.id);
    const scopes = logged
      .filter((l) => l.actorUserId === orgOwner.user.id)
      .map((l) => (l.meta as { scope: string }).scope)
      .sort();
    expect(scopes).toEqual(["organisation", "restaurant"]);

    const settings = await request("/api/admin/areas", { jar });
    expect(settings.json<Refusal>().code).toBe("TENANT_LOCKED");
  });

  it("is still refused to everybody else", async () => {
    const asManager = await request("/api/admin/export", { jar: await sessionOf(manager) });
    expect(asManager.status).toBe(403);
    expect(asManager.json<Refusal>().code).toBe("FORBIDDEN");

    const asCustom = await request("/api/admin/export", { jar: await sessionOf(custom) });
    expect(asCustom.status).toBe(403);
    expect(asCustom.json<Refusal>().code).toBe("TENANT_LOCKED");

    const adminJar = await sessionOf(admin);
    expect(await enterRestaurant(adminJar, locked.restaurant.id)).toBe(200);
    const asAdmin = await request("/api/admin/export", { jar: adminJar });
    expect(asAdmin.status).toBe(403);
    expect(asAdmin.json<Refusal>().code).toBe("FORBIDDEN");

    const anonymous = await request("/api/admin/export");
    expect(anonymous.status).toBe(401);

    // Nobody of them left an export entry.
    const actors = (await exportsOf(locked.restaurant.id)).map((l) => l.actorUserId);
    for (const who of [manager, custom, admin]) expect(actors).not.toContain(who.user.id);
  });
});
