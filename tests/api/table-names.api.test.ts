/**
 * A restaurant has each table name once (AO-31). A second table with a name
 * that exists was created without a word, and so was a rename onto one.
 * Both routes answer 409 with a German sentence for the name field now.
 * Upper and lower case and spaces around the name make no difference, and
 * another restaurant's names are none of ours.
 */
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";

let home: OwnedRestaurant;
let other: OwnedRestaurant;
let owner: CookieJar;

/** The sentence names the table as it was typed. */
const taken = (name: string) =>
  `Es gibt bereits einen Tisch mit dem Namen „${name.trim()}“. Bitte wählen Sie einen anderen Namen.`;
const newTable = (name: string) => ({ name, areaId: null, minCapacity: 2, maxCapacity: 4 });
const namesOf = async (restaurantId: string) =>
  (await db.select({ name: schema.tables.name }).from(schema.tables).where(eq(schema.tables.restaurantId, restaurantId)))
    .map((t) => t.name)
    .sort();

type Refusal = { error: string; code: string; errors: Record<string, string> };

beforeAll(async () => {
  await resetDb();
  // Both restaurants start with the tables T1, T2 and T3.
  home = await createOwnedRestaurant();
  other = await createOwnedRestaurant();
  owner = await login(home.owner.email, home.owner.password);
});

describe("POST /api/admin/tables", () => {
  it.each(["T1", "t1", "  T1  "])("refuses the existing name %j", async (name) => {
    const res = await request("/api/admin/tables", { method: "POST", jar: owner, json: newTable(name) });
    expect(res.status, res.body).toBe(409);
    const body = res.json<Refusal>();
    expect(body.code).toBe("TABLE_NAME_TAKEN");
    expect(body.error).toBe(taken(name));
    expect(body.errors).toEqual({ name: taken(name) });
    expect(await namesOf(home.restaurant.id)).toEqual(["T1", "T2", "T3"]);
  });

  it("takes a name that is new here", async () => {
    const res = await request("/api/admin/tables", { method: "POST", jar: owner, json: newTable("Terrasse 1") });
    expect(res.status, res.body).toBe(201);
    expect(await namesOf(home.restaurant.id)).toEqual(["T1", "T2", "T3", "Terrasse 1"]);
  });

  it("does not mind that another restaurant has the name", async () => {
    await db.insert(schema.tables).values({ restaurantId: other.restaurant.id, name: "Empore", minCapacity: 2, maxCapacity: 4 });
    const res = await request("/api/admin/tables", { method: "POST", jar: owner, json: newTable("Empore") });
    expect(res.status, res.body).toBe(201);
  });
});

describe("PUT /api/admin/tables/[id]", () => {
  it("refuses a rename onto another table's name", async () => {
    const t2 = home.tables.find((t) => t.name === "T2")!;
    const res = await request(`/api/admin/tables/${t2.id}`, { method: "PUT", jar: owner, json: { name: "t1" } });
    expect(res.status, res.body).toBe(409);
    expect(res.json<Refusal>().code).toBe("TABLE_NAME_TAKEN");
    expect(res.json<Refusal>().errors.name).toContain("„t1“");
    const [row] = await db.select().from(schema.tables).where(eq(schema.tables.id, t2.id));
    expect(row.name).toBe("T2");
  });

  it("saves a table under the name it has, as the form does on every save", async () => {
    const t2 = home.tables.find((t) => t.name === "T2")!;
    const res = await request(`/api/admin/tables/${t2.id}`, {
      method: "PUT",
      jar: owner,
      json: { name: "T2", minCapacity: 2, maxCapacity: 5 },
    });
    expect(res.status, res.body).toBe(200);
    // Only the case changes: still the same table.
    const again = await request(`/api/admin/tables/${t2.id}`, { method: "PUT", jar: owner, json: { name: "t2" } });
    expect(again.status, again.body).toBe(200);
  });

  it("renames to a free name", async () => {
    const t3 = home.tables.find((t) => t.name === "T3")!;
    const res = await request(`/api/admin/tables/${t3.id}`, { method: "PUT", jar: owner, json: { name: "Fenster" } });
    expect(res.status, res.body).toBe(200);
    expect(res.json<{ name: string }>().name).toBe("Fenster");
  });

  it("lets two tables that already share a name be edited, one of them renamed", async () => {
    // Rows from before the rule: written past the route.
    const [a, b] = await db
      .insert(schema.tables)
      .values([
        { restaurantId: home.restaurant.id, name: "Doppelt", minCapacity: 2, maxCapacity: 4 },
        { restaurantId: home.restaurant.id, name: "Doppelt", minCapacity: 2, maxCapacity: 4 },
      ])
      .returning();
    const keep = await request(`/api/admin/tables/${a.id}`, {
      method: "PUT",
      jar: owner,
      json: { name: "Doppelt", minCapacity: 2, maxCapacity: 6 },
    });
    expect(keep.status, keep.body).toBe(200);
    const rename = await request(`/api/admin/tables/${b.id}`, { method: "PUT", jar: owner, json: { name: "Doppelt 2" } });
    expect(rename.status, rename.body).toBe(200);
  });

  it("does not look at the name when only the place on the plan changes", async () => {
    const t1 = home.tables.find((t) => t.name === "T1")!;
    const res = await request(`/api/admin/tables/${t1.id}`, { method: "PUT", jar: owner, json: { posX: 10, posY: 12 } });
    expect(res.status, res.body).toBe(200);
  });
});

it("makes several tables at once, or none when one of the names is taken", async () => {
  const home = await createOwnedRestaurant();
  const jar = await login(home.owner.email, home.owner.password);
  const [area] = await db.insert(schema.areas).values({ restaurantId: home.restaurant.id, name: "Garten" }).returning();
  const make = (json: object) => request("/api/admin/tables/several", { jar, json: { count: 3, seats: 4, prefix: "T", areaId: area.id, ...json } });
  const garden = async () =>
    (await db.select().from(schema.tables).where(eq(schema.tables.areaId, area.id))).map((t) => `${t.name}/${t.maxCapacity}`).sort();

  // T3 is there already.
  expect((await make({ firstNumber: 2 })).json<{ error: string }>().error).toContain("T2, T3.");
  expect(await garden()).toEqual([]);
  expect((await make({ firstNumber: 12 })).status).toBe(201);
  expect(await garden()).toEqual(["T12/4", "T13/4", "T14/4"]);

  const [foreign] = await db
    .insert(schema.areas)
    .values({ restaurantId: (await createOwnedRestaurant()).restaurant.id, name: "Garten" })
    .returning();
  expect((await make({ firstNumber: 20, areaId: foreign.id })).status).toBe(400);
});
