/** Online booking joins tables: every slot that is offered can be reserved. */
import { and, eq, inArray } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr } from "@/lib/dates";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createBookableRestaurant, type BookableRestaurant } from "../helpers/fixtures";
import { request } from "../helpers/http";

const DATE = addDaysStr(todayStr(), 4);

type Slot = { time: string; available: boolean };

async function offered(home: BookableRestaurant, partySize: number): Promise<string[]> {
  const res = await request(`/api/booking/${home.restaurant.slug}/slots?date=${DATE}&partySize=${partySize}`);
  expect(res.status, res.body).toBe(200);
  return res.json<{ slots: Slot[] }>().slots.filter((s) => s.available).map((s) => s.time);
}

const reserve = (home: BookableRestaurant, time: string, partySize: number) =>
  request(`/api/booking/${home.restaurant.slug}/reserve`, {
    json: { date: DATE, time, partySize, firstName: "Jonas", lastName: "Becker", email: uniqueEmail("gruppe") },
  });

/** Tables for two that can be pushed together as `links` says. */
async function smallTables(links: Record<string, string[]>) {
  const home = await createBookableRestaurant({ maxPartySize: 8, defaultTurnoverMinutes: 120 });
  await db.delete(schema.tables).where(eq(schema.tables.restaurantId, home.restaurant.id));
  const rows = await db
    .insert(schema.tables)
    .values(
      Object.keys(links).map((name) => ({ restaurantId: home.restaurant.id, name, minCapacity: 1, maxCapacity: 2 })),
    )
    .returning();
  const idOf = Object.fromEntries(rows.map((r) => [r.name, r.id]));
  for (const row of rows) {
    await db
      .update(schema.tables)
      .set({ combinableWith: links[row.name].map((n) => idOf[n]) })
      .where(eq(schema.tables.id, row.id));
  }
  return home;
}

beforeAll(async () => {
  await resetDb();
});

describe("a room where only joined tables fit", () => {
  it("takes a booking at every slot it offers, and gives no table away twice", async () => {
    const home = await smallTables({ A: ["B", "C"], B: ["A", "C"], C: ["A", "B"], D: ["E"], E: ["D"] });

    let booked = 0;
    for (;;) {
      const [time] = await offered(home, 4);
      if (!time) break;
      const res = await reserve(home, time, 4);
      expect(res.status, `${time}: ${res.body}`).toBe(201);
      booked++;
    }
    // Two pairs at a time, from 11:00 to 22:00 in visits of two hours.
    expect(booked).toBe(10);
    expect((await reserve(home, "18:00", 4)).status).toBe(409);

    const rows = await db
      .select()
      .from(schema.reservations)
      .where(and(eq(schema.reservations.restaurantId, home.restaurant.id), inArray(schema.reservations.status, ["confirmed"])));
    const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    for (const a of rows) {
      expect(a.combinedTableIds).toHaveLength(2);
      expect(a.combinedTableIds).toContain(a.tableId);
      for (const b of rows) {
        if (a.id === b.id || Math.abs(minutes(a.time) - minutes(b.time)) >= 120) continue;
        expect(a.combinedTableIds!.filter((id) => b.combinedTableIds!.includes(id))).toEqual([]);
      }
    }
  });
});
