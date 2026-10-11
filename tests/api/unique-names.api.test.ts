/**
 * One name per area and per tag in a restaurant (ACF-05, V2M-D3, S2RA-2),
 * held by the routes and, since migration 0068, by unique indexes on
 * (restaurant_id, lower(btrim(name))).
 *
 * "ΟΔΟΣ" is the name the route's old check let through: it compared with
 * the name lowered in JavaScript ("οδος", with a final sigma) while Postgres
 * lowers to "οδοσ". With the index such a name ended in a 500; now the
 * check compares as the index does, and a clash the check misses is a 409.
 */
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";

let home: OwnedRestaurant;
let owner: CookieJar;

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant();
  owner = await login(home.owner.email, home.owner.password);
});

const KINDS = [
  { kind: "area", path: "/api/admin/areas", table: schema.areas },
  { kind: "tag", path: "/api/admin/tags", table: schema.tags },
] as const;

describe.each(KINDS)("the name of a new $kind", ({ path, table }) => {
  const create = (name: string) => request(path, { method: "POST", jar: owner, json: { name } });
  const names = async () =>
    (await db.select({ name: table.name }).from(table).where(eq(table.restaurantId, home.restaurant.id))).map(
      (r) => r.name,
    );

  it("is refused when it is taken, also in another case and with Greek capitals", async () => {
    for (const name of ["Terrasse", "ΟΔΟΣ"]) {
      expect((await create(name)).status, name).toBe(201);
    }
    for (const name of ["terrasse", "  TERRASSE ", "ΟΔΟΣ", "οδοσ"]) {
      const res = await create(name);
      expect(res.status, name).toBe(409);
      expect(res.json<{ code: string }>().code, name).toBe("NAME_TAKEN");
    }
    expect((await names()).filter((n) => n.toLowerCase().startsWith("terr"))).toEqual(["Terrasse"]);
  });

  it("a rename onto a taken name is refused", async () => {
    const other = (await create("Garten")).json<{ id: string }>();
    const res = await request(`${path}/${other.id}`, { method: "PUT", jar: owner, json: { name: "ΟΔΟΣ" } });
    expect(res.status).toBe(409);
    expect(res.json<{ code: string }>().code).toBe("NAME_TAKEN");
  });

  it("two requests at the same moment give one name", async () => {
    for (let i = 0; i < 5; i++) {
      const name = `Gleichzeitig ${i}`;
      const statuses = (await Promise.all([create(name), create(name.toUpperCase())])).map((r) => r.status).sort();
      expect(statuses, name).toEqual([201, 409]);
    }
  });

  it("the database itself refuses a second row of the same name", async () => {
    await expect(
      db.insert(table).values({ restaurantId: home.restaurant.id, name: " terrasse" }),
    ).rejects.toThrow();
  });
});
