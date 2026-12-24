/**
 * The admin's day screens, second check of session 2 (S2CK-04, S2CK-05):
 *
 *  - two reservations of one minute come in one order, with and without
 *    `include=seated`, and in the calendar's range;
 *  - a walk-in entered at a table where a party sits, and a seated party
 *    moved onto such a table, are refused with the name of that party and
 *    since when it sits there.
 */
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, timeStrInTz, todayStr } from "@/lib/dates";
import { db, resetDb, schema } from "../helpers/db";
import { request, type CookieJar, type TestResponse } from "../helpers/http";
import { buildRolesWorld, sessionOf, type RolesWorld } from "../helpers/roles";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

let world: RolesWorld;
let owner: CookieJar;
let restaurantId: string;
let T1: string;
let T2: string;
let guestName: string;

const today = todayStr();
const yesterday = addDaysStr(today, -1);

const get = (path: string) => request(path, { jar: owner });
const patch = (id: string, json: Json) =>
  request(`/api/admin/reservations/${id}`, { method: "PATCH", jar: owner, json });
const ids = (res: TestResponse) => res.json<Json[]>().map((r) => r.id as string);

async function reservation(values: Partial<typeof schema.reservations.$inferInsert> = {}) {
  const [row] = await db
    .insert(schema.reservations)
    .values({
      restaurantId,
      guestId: world.a1.guest.id,
      date: today,
      time: "19:00",
      partySize: 2,
      status: "confirmed",
      ...values,
    })
    .returning();
  return row;
}

async function stillSeated(tableId: string, date: string, time = "22:30") {
  const row = await reservation({ tableId, date, time, status: "seated", partySize: 3 });
  await db.update(schema.tables).set({ status: "occupied" }).where(eq(schema.tables.id, tableId));
  return row;
}

async function clearFloor() {
  await db
    .update(schema.reservations)
    .set({ status: "completed" })
    .where(and(eq(schema.reservations.restaurantId, restaurantId), eq(schema.reservations.status, "seated")));
  await db.update(schema.tables).set({ status: "free" }).where(eq(schema.tables.restaurantId, restaurantId));
}

beforeAll(async () => {
  await resetDb();
  world = await buildRolesWorld();
  restaurantId = world.a1.restaurant.id;
  owner = await sessionOf(world.members.restaurant_owner);
  T1 = world.a1.table.id;
  const [second] = await db
    .insert(schema.tables)
    .values({ restaurantId, name: "T2", areaId: world.a1.area.id, minCapacity: 1, maxCapacity: 4 })
    .returning();
  T2 = second.id;
  guestName = [world.a1.guest.firstName, world.a1.guest.lastName].filter(Boolean).join(" ");
}, 120_000);

describe("reservations of one minute keep one order (S2CK-04)", () => {
  it("orders them by creation, with and without include=seated, and in the week range", async () => {
    // Written in the opposite order of their creation time, so the order
    // the database stores them in is not the answer.
    const day = addDaysStr(today, 5);
    const minuteAgo = new Date(Date.now() - 60_000);
    const hourAgo = new Date(Date.now() - 3_600_000);
    const later = await reservation({ date: day, time: "12:00", createdAt: minuteAgo });
    const earlier = await reservation({ date: day, time: "12:00", createdAt: hourAgo });
    const third = await reservation({ date: day, time: "12:00", createdAt: minuteAgo });
    // Same creation time as `later`: the id settles it.
    const sameTime = [later.id, third.id].sort();

    const expected = [earlier.id, ...sameTime];
    for (let i = 0; i < 2; i++) {
      expect(ids(await get(`/api/admin/reservations?date=${day}`))).toEqual(expected);
    }
    const week = (await get(`/api/admin/reservations/week?from=${day}&to=${day}`)).json<Json>();
    const weekRows = (week.reservations ?? week) as Json[];
    expect(weekRows.filter((r) => r.date === day).map((r) => r.id)).toEqual(expected);

    // Today, where `include=seated` changes the query.
    const a = await reservation({ time: "12:00", createdAt: minuteAgo });
    const b = await reservation({ time: "12:00", createdAt: hourAgo });
    const plain = ids(await get(`/api/admin/reservations?date=${today}`));
    const withSeated = ids(await get(`/api/admin/reservations?date=${today}&include=seated`));
    expect(plain.filter((id) => id === a.id || id === b.id)).toEqual([b.id, a.id]);
    expect(withSeated.filter((id) => plain.includes(id))).toEqual(plain);
  });
});

describe("a refusal at an occupied table names who sits there (S2CK-05)", () => {
  it("names the party of the evening before when a walk-in is entered at its table", async () => {
    await clearFloor();
    const sitting = await stillSeated(T1, yesterday, "22:30");
    const res = await request("/api/admin/reservations", {
      method: "POST",
      jar: owner,
      json: {
        date: today,
        time: timeStrInTz(new Date()),
        partySize: 2,
        guestFirstName: "Walk-in",
        guestLastName: "",
        tableId: T1,
        source: "walkin",
        status: "seated",
      },
    });
    expect(res.status, res.body).toBe(409);
    const error = res.json<Json>().error as string;
    expect(error).toBe(
      `An Tisch T1 sitzt noch ${guestName} (seit gestern 22:30 Uhr). Bitte zuerst abschließen oder einen anderen Tisch wählen.`,
    );
    const [row] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, sitting.id));
    expect(row.status).toBe("seated");
  });

  it.each(["entered as a walk-in", "moved from another table"])(
    "names the party although the table has a later reservation: %s",
    async (how) => {
      await clearFloor();
      await db
        .update(schema.reservations)
        .set({ status: "cancelled" })
        .where(and(eq(schema.reservations.restaurantId, restaurantId), eq(schema.reservations.status, "confirmed")));
      await stillSeated(T1, yesterday, "22:30");
      // The slots below begin now; this one collides with them at any hour.
      const now = timeStrInTz(new Date());
      const later = await reservation({ tableId: T1, date: today, time: now, durationMinutes: 180 });

      const party = { date: today, time: now, partySize: 2 };
      const res =
        how === "entered as a walk-in"
          ? await request("/api/admin/reservations", {
              method: "POST",
              jar: owner,
              json: { ...party, guestFirstName: "Walk-in", tableId: T1, source: "walkin", status: "seated" },
            })
          : await patch((await stillSeated(T2, today, now)).id, { tableId: T1 });
      await db.update(schema.reservations).set({ status: "cancelled" }).where(eq(schema.reservations.id, later.id));
      expect(res.status, res.body).toBe(409);
      expect(res.json<Json>().error).toContain(`An Tisch T1 sitzt noch ${guestName} (seit gestern 22:30 Uhr).`);
    },
  );

  it("names the party when a seated party is moved onto its table", async () => {
    await clearFloor();
    await stillSeated(T1, yesterday, "22:30");
    const moving = await stillSeated(T2, today, timeStrInTz(new Date()));
    const res = await patch(moving.id, { tableId: T1 });
    expect(res.status, res.body).toBe(409);
    expect(res.json<Json>().error).toContain(`An Tisch T1 sitzt noch ${guestName} (seit gestern 22:30 Uhr).`);
    const [row] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, moving.id));
    expect(row.tableId).toBe(T2);
  });

  it("refuses a seated party of the morning moved onto a table where somebody sits", async () => {
    // A slot that is over by the clock does not collide with "right now";
    // the party sits anyway, so it would share the table.
    await clearFloor();
    await stillSeated(T1, yesterday, "22:30");
    const morning = await stillSeated(T2, today, "06:00");
    const res = await patch(morning.id, { tableId: T1 });
    expect(res.status, res.body).toBe(409);
    expect(res.json<Json>().error).toContain(`An Tisch T1 sitzt noch ${guestName}`);
  });

  it("keeps the general sentence when the table is only booked later", async () => {
    await clearFloor();
    const day = addDaysStr(today, 9);
    await reservation({ date: day, tableId: T1, time: "19:00" });
    const other = await reservation({ date: day, tableId: T2, time: "19:00" });
    const res = await patch(other.id, { tableId: T1 });
    expect(res.status).toBe(409);
    expect(res.json<Json>().error).toBe("Tisch ist um diese Uhrzeit bereits belegt");
  });
});
