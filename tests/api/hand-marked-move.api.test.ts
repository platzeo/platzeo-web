/**
 * S3CD-03: a seated party whose reserved slot is over was moved onto a table
 * marked "Besetzt" or "Reserviert" by hand (200), while a confirmed
 * reservation got 409 there; moving it away again then set the table to
 * "Frei" and the hand mark was gone. A table a party takes now has to be
 * free now.
 */
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr } from "@/lib/dates";
import { db, resetDb, schema } from "../helpers/db";
import { request, type CookieJar } from "../helpers/http";
import { buildRolesWorld, sessionOf, type RolesWorld } from "../helpers/roles";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

let world: RolesWorld;
let owner: CookieJar;
let restaurantId: string;
let T1: string;
let T2: string;

const yesterday = addDaysStr(todayStr(), -1);

const patch = (id: string, json: Json) =>
  request(`/api/admin/reservations/${id}`, { method: "PATCH", jar: owner, json });
const statusOf = async (id: string) =>
  (await db.select({ s: schema.tables.status }).from(schema.tables).where(eq(schema.tables.id, id)))[0].s;

/** A party seated at T2 since yesterday 20:00 for 90 minutes: its slot is long over. */
async function overdueAtT2() {
  await db
    .update(schema.reservations)
    .set({ status: "completed" })
    .where(and(eq(schema.reservations.restaurantId, restaurantId), eq(schema.reservations.status, "seated")));
  await db.update(schema.tables).set({ status: "free" }).where(eq(schema.tables.restaurantId, restaurantId));
  const [row] = await db
    .insert(schema.reservations)
    .values({
      restaurantId,
      guestId: world.a1.guest.id,
      tableId: T2,
      date: yesterday,
      time: "20:00",
      durationMinutes: 90,
      partySize: 2,
      status: "seated",
    })
    .returning();
  await db.update(schema.tables).set({ status: "occupied" }).where(eq(schema.tables.id, T2));
  return row;
}

beforeAll(async () => {
  await resetDb();
  world = await buildRolesWorld();
  restaurantId = world.a1.restaurant.id;
  owner = await sessionOf(world.members.restaurant_owner);
  T1 = world.a1.table.id;
  await db.update(schema.tables).set({ name: "T1" }).where(eq(schema.tables.id, T1));
  const [second] = await db
    .insert(schema.tables)
    .values({ restaurantId, name: "T2", areaId: world.a1.area.id, minCapacity: 1, maxCapacity: 4 })
    .returning();
  T2 = second.id;
}, 120_000);

describe("moving a seated party onto a table marked by hand", () => {
  it.each([
    ["occupied", "Tisch T1 ist gerade besetzt"],
    ["reserved", "Tisch T1 ist gerade als reserviert markiert"],
  ] as const)("is refused when the table is marked %s, and the mark stays", async (mark, sentence) => {
    const party = await overdueAtT2();
    await db.update(schema.tables).set({ status: mark }).where(eq(schema.tables.id, T1));

    const res = await patch(party.id, { tableId: T1 });
    expect(res.status, res.body).toBe(409);
    expect(res.json<Json>().error).toContain(sentence);
    expect(await statusOf(T1)).toBe(mark);
    expect(await statusOf(T2)).toBe("occupied");
  });

  it("goes through onto a free table, which is then occupied, and frees the old one", async () => {
    const party = await overdueAtT2();
    const res = await patch(party.id, { tableId: T1 });
    expect(res.status, res.body).toBe(200);
    expect(await statusOf(T1)).toBe("occupied");
    expect(await statusOf(T2)).toBe("free");
  });
});
