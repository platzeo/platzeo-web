/**
 * What the second check of the staff app on the phone found wrong in the
 * server's answers (findings S2VP-02, S2VP-04, S2VP-09, S2VP-10, S2SA-04):
 *
 *  - a party that is still seated after midnight belongs to no day's list
 *    and was forgotten by every screen that reads "today";
 *  - open requests were counted in the first rows of a list;
 *  - redeeming the main reward of a points programme wrote a row with
 *    delta 0 (the programme's switch, not a bug: the answer now says so
 *    before anybody redeems);
 *  - a second party could be seated at a table whose guests came the
 *    evening before, and completing it set the table free;
 *  - the answer of the login exchange did not say that the restaurant is
 *    locked.
 *
 * The clock cannot be moved on the test server, so "after midnight" is a
 * party whose reservation is dated yesterday and that is still seated; the
 * hours themselves (23:50, 00:14, 06:10) are in tests/unit/seated-now.test.ts.
 */
import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr } from "@/lib/dates";
import { db, resetDb, schema } from "../helpers/db";
import { request, type CookieJar, type TestResponse } from "../helpers/http";
import { buildRolesWorld, sessionOf, type RolesWorld } from "../helpers/roles";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

let world: RolesWorld;
let owner: CookieJar;
let service: CookieJar;
let viewer: CookieJar;
let restaurantId: string;
let T1: string;
let T2: string;

const today = todayStr();
const yesterday = addDaysStr(today, -1);

const get = (path: string, jar: CookieJar = owner) => request(path, { jar });
const patch = (id: string, json: Json, jar: CookieJar = owner) =>
  request(`/api/admin/reservations/${id}`, { method: "PATCH", jar, json });
const setTable = (id: string, status: string, jar: CookieJar = owner) =>
  request(`/api/admin/tables/${id}`, { method: "PUT", jar, json: { status } });
const list = (res: TestResponse) => res.json<Json[]>();

async function tableStatus(id: string) {
  const [row] = await db.select({ status: schema.tables.status }).from(schema.tables).where(eq(schema.tables.id, id));
  return row.status;
}

/** A reservation written straight into the database, as an earlier evening left it. */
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

/** A party that sat down on `date` and is still there: the table is occupied. */
async function stillSeated(tableId: string, date: string, time = "22:30", partySize = 3) {
  const row = await reservation({ tableId, date, time, partySize, status: "seated" });
  await db.update(schema.tables).set({ status: "occupied" }).where(eq(schema.tables.id, tableId));
  return row;
}

/** Leave no seated party and no occupied table behind. */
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
  service = await sessionOf(world.members.service);
  viewer = await sessionOf(world.members.viewer);
  T1 = world.a1.table.id;
  const [second] = await db
    .insert(schema.tables)
    .values({ restaurantId, name: "T2", areaId: world.a1.area.id, minCapacity: 1, maxCapacity: 4 })
    .returning();
  T2 = second.id;
}, 120_000);

describe("a party that is still seated after midnight is in the house (S2VP-02)", () => {
  it("is not part of today's list, and comes with it when the caller asks for the seated ones", async () => {
    const party = await stillSeated(T1, yesterday);

    const plain = list(await get(`/api/admin/reservations?date=${today}`));
    expect(plain.map((r) => r.id)).not.toContain(party.id);
    expect(plain.every((r) => r.date === today)).toBe(true);

    const res = await get(`/api/admin/reservations?date=${today}&include=seated`);
    expect(res.status, res.body).toBe(200);
    const rows = list(res);
    // The party of the evening before first, then the day.
    expect(rows[0]).toMatchObject({ id: party.id, date: yesterday, status: "seated", tableId: T1 });
    expect(rows[0].table).toMatchObject({ id: T1 });
    expect(rows.slice(1).map((r) => r.id)).toEqual(plain.map((r) => r.id));

    // Another day is that day and nothing else.
    const tomorrow = addDaysStr(today, 1);
    expect(list(await get(`/api/admin/reservations?date=${tomorrow}&include=seated`)).map((r) => r.id)).not.toContain(party.id);
    // Yesterday's own list has the party anyway, once.
    const ofYesterday = list(await get(`/api/admin/reservations?date=${yesterday}&include=seated`));
    expect(ofYesterday.filter((r) => r.id === party.id)).toHaveLength(1);

    const bogus = await get(`/api/admin/reservations?date=${today}&include=everything`);
    expect(bogus.status).toBe(400);
    expect(bogus.json<Json>()).toMatchObject({ code: "INVALID_PARAMETER", parameter: "include" });
    await clearFloor();
  });

  it("is counted by the dashboard route, whatever date it carries", async () => {
    const before = (await get("/api/admin/dashboard")).json<Json>();
    expect(before.inHouse).toEqual({ parties: 0, covers: 0, fromEarlierDays: 0 });

    await stillSeated(T1, yesterday, "22:30", 3);
    await stillSeated(T2, today, "00:05", 2);
    const res = await get("/api/admin/dashboard");
    expect(res.status).toBe(200);
    const body = res.json<Json>();
    expect(body.date).toBe(today);
    expect(body.inHouse).toEqual({ parties: 2, covers: 5, fromEarlierDays: 1 });
    // The old field keeps its meaning: today's reservations only.
    expect(body.reservations.seated).toBe(1);
    expect(body.tables.occupied).toBe(2);
    await clearFloor();
  });

  it("can be seen and completed by a role that only has the day plan, also days later", async () => {
    const old = addDaysStr(today, -3);
    const party = await stillSeated(T1, old);
    const gone = await reservation({ tableId: T2, date: old, status: "completed" });

    // Service and viewer see names only, and nothing else of that day.
    const rows = list(await get(`/api/admin/reservations?date=${today}&include=seated`, viewer));
    const row = rows.find((r) => r.id === party.id);
    expect(row, "the seated party of three days ago").toBeTruthy();
    expect(row!.guest).toEqual({
      id: world.a1.guest.id,
      firstName: world.a1.guest.firstName,
      lastName: world.a1.guest.lastName,
      hasEmail: expect.any(Boolean),
    });
    expect(rows.map((r) => r.id)).not.toContain(gone.id);
    expect(list(await get(`/api/admin/reservations?date=${old}`, viewer))).toEqual([]);

    expect((await get(`/api/admin/reservations/${party.id}`, viewer)).status).toBe(200);
    expect((await get(`/api/admin/reservations/${gone.id}`, viewer)).status).toBe(404);
    expect((await patch(gone.id, { status: "seated" }, service)).status).toBe(404);

    const done = await patch(party.id, { status: "completed" }, service);
    expect(done.status, done.body).toBe(200);
    expect(await tableStatus(T1)).toBe("free");
    // Completed, it is a reservation of three days ago again.
    expect((await get(`/api/admin/reservations/${party.id}`, viewer)).status).toBe(404);
  });

  it("is named when its table is set free by hand", async () => {
    const party = await stillSeated(T1, yesterday, "22:30", 3);
    const res = await setTable(T1, "free");
    expect(res.status, res.body).toBe(200);
    expect(res.json<Json>().completedVisits).toEqual([
      expect.objectContaining({ id: party.id, time: "22:30", partySize: 3 }),
    ]);
    expect(list(await get(`/api/admin/reservations?date=${today}&include=seated`)).map((r) => r.id)).not.toContain(party.id);
  });
});

describe("two parties cannot sit at one table, whatever day they came (S2VP-10)", () => {
  it("refuses to seat a guest where a party of the evening before still sits", async () => {
    const sitting = await stillSeated(T1, yesterday, "22:30");
    const coming = await reservation({ tableId: T1, date: today, time: "12:00" });

    const res = await patch(coming.id, { status: "seated" });
    expect(res.status, res.body).toBe(409);
    const body = res.json<Json>();
    expect(body.code).toBe("TABLE_NOT_AVAILABLE");
    expect(body.error).toContain("An Tisch T1 sitzt noch");
    expect(body.error).toContain("seit gestern 22:30 Uhr");
    const [row] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, coming.id));
    expect(row.status).toBe("confirmed");

    // Once the first party is completed the guest can sit down.
    expect((await patch(sitting.id, { status: "completed" })).status).toBe(200);
    expect(await tableStatus(T1)).toBe("free");
    expect((await patch(coming.id, { status: "seated" })).status).toBe(200);
    expect(await tableStatus(T1)).toBe("occupied");
    await clearFloor();
  });

  it("keeps the table occupied while a party of another day is still at it", async () => {
    // Two seated rows at one table, as the app could produce them before.
    const evening = await stillSeated(T1, yesterday, "22:30");
    const noon = await reservation({ tableId: T1, date: today, time: "12:00", status: "seated" });

    expect((await patch(noon.id, { status: "completed" })).status).toBe(200);
    expect(await tableStatus(T1)).toBe("occupied");
    expect((await patch(evening.id, { status: "completed" })).status).toBe(200);
    expect(await tableStatus(T1)).toBe("free");
  });
});

describe("open requests are one number, and the upcoming list says how long it is (S2VP-04)", () => {
  let confirmed = 0;
  const PENDING = 15;

  beforeAll(async () => {
    await clearFloor();
    // 61 confirmed and 15 pending reservations over the next weeks; the
    // requests lie behind the first 50 rows as well as among them.
    const rows: (typeof schema.reservations.$inferInsert)[] = [];
    for (let i = 0; i < 61; i++) {
      rows.push({
        restaurantId,
        guestId: world.a1.guest.id,
        date: addDaysStr(today, 1 + (i % 20)),
        time: `${String(12 + (i % 8)).padStart(2, "0")}:00`,
        partySize: 2,
        status: "confirmed",
      });
    }
    for (let i = 0; i < PENDING; i++) {
      rows.push({
        restaurantId,
        guestId: world.a1.guest.id,
        date: i === 0 ? today : addDaysStr(today, 2 + i * 2),
        // Several rows share a minute: the order has to be settled anyway.
        time: "12:00",
        partySize: 4,
        status: "pending",
      });
    }
    await db.insert(schema.reservations).values(rows);
    // A request of yesterday is not open any more, a cancelled one never counts.
    await reservation({ date: yesterday, status: "pending" });
    await reservation({ date: addDaysStr(today, 3), status: "cancelled" });
    const all = await db
      .select({ status: schema.reservations.status, date: schema.reservations.date })
      .from(schema.reservations)
      .where(eq(schema.reservations.restaurantId, restaurantId));
    confirmed = all.filter((r) => r.date >= today && (r.status === "confirmed" || r.status === "completed")).length;
  });

  it("answers with the bare list as before, cut at 50", async () => {
    const res = await get("/api/admin/reservations/upcoming?limit=50&includeToday=true");
    expect(res.status).toBe(200);
    const rows = list(res);
    expect(Array.isArray(rows)).toBe(true);
    expect(rows).toHaveLength(50);
    // What the app did: count in what it loaded. That is not the number.
    expect(rows.filter((r) => r.status === "pending").length).toBeLessThan(PENDING);
  });

  it("with meta=1 says how many rows there are and how many requests are open", async () => {
    const res = await get("/api/admin/reservations/upcoming?limit=50&includeToday=true&meta=1");
    expect(res.status, res.body).toBe(200);
    const first = res.json<Json>();
    const total = confirmed + PENDING;
    expect(first).toMatchObject({ total, limit: 50, offset: 0, openRequests: PENDING });
    expect(first.reservations).toHaveLength(50);
    expect(first.reservations[0].guest).toMatchObject({ firstName: world.a1.guest.firstName });

    // "Load more" until the list is complete: no row twice, none missing.
    const seen = new Set<string>(first.reservations.map((r: Json) => r.id));
    for (let offset = 50; offset < total; offset += 50) {
      const page = (await get(`/api/admin/reservations/upcoming?limit=50&includeToday=true&meta=1&offset=${offset}`)).json<Json>();
      expect(page).toMatchObject({ total, offset, openRequests: PENDING });
      for (const r of page.reservations) {
        expect(seen.has(r.id), `row ${r.id} twice`).toBe(false);
        seen.add(r.id);
      }
    }
    expect(seen.size).toBe(total);
    const beyond = (await get(`/api/admin/reservations/upcoming?limit=50&includeToday=true&meta=1&offset=${total}`)).json<Json>();
    expect(beyond.reservations).toEqual([]);
    expect(beyond.total).toBe(total);

    // The count does not follow the page or the list's own filter.
    const small = (await get("/api/admin/reservations/upcoming?limit=1&meta=true")).json<Json>();
    expect(small.openRequests).toBe(PENDING);
    expect(small.reservations).toHaveLength(1);
  });

  it("is the number of the dashboard route and of the web admin's request list", async () => {
    expect((await get("/api/admin/dashboard")).json<Json>().openRequests).toBe(PENDING);
    expect(list(await get("/api/admin/reservations?requests=open"))).toHaveLength(PENDING);
  });

  it("stays inside the day plan for a role that only sees today", async () => {
    expect((await get("/api/admin/dashboard", viewer)).json<Json>().openRequests).toBe(1);
    const meta = (await get("/api/admin/reservations/upcoming?limit=50&includeToday=true&meta=1", viewer)).json<Json>();
    expect(meta.openRequests).toBe(1);
    expect(meta.reservations.every((r: Json) => r.date === today)).toBe(true);
    expect(meta.total).toBe(meta.reservations.length);
  });

  it("ignores a limit or an offset that is no number", async () => {
    const res = await get("/api/admin/reservations/upcoming?limit=abc&offset=-5&meta=1");
    expect(res.status, res.body).toBe(200);
    expect(res.json<Json>()).toMatchObject({ limit: 10, offset: 0 });
  });
});

describe("what redeeming takes off a points card (S2VP-09)", () => {
  let cardId: string;
  let qrToken: string;
  let purchase: string;
  let level: string;
  const programId = () => world.a1.program.id;

  const scan = async () => {
    const res = await request("/api/admin/loyalty/scan", { method: "POST", jar: owner, json: { qrToken } });
    expect(res.status, res.body).toBe(200);
    return res.json<Json>();
  };
  const redeem = (rewardId: string | null) =>
    request(`/api/admin/loyalty/cards/${cardId}/redeem`, { method: "POST", jar: owner, json: { rewardId } });
  const setBalance = (pointsBalance: number) =>
    db.update(schema.loyaltyCards).set({ pointsBalance }).where(eq(schema.loyaltyCards.id, cardId));
  const lastDelta = async () => {
    const rows = await db
      .select({ delta: schema.loyaltyTransactions.delta, type: schema.loyaltyTransactions.type, createdAt: schema.loyaltyTransactions.createdAt })
      .from(schema.loyaltyTransactions)
      .where(eq(schema.loyaltyTransactions.cardId, cardId));
    return rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  };

  beforeAll(async () => {
    // The seeded programme of hafenkueche: points, the main reward
    // "Dessert nach Wahl" at 100, "Punkte beim Einlösen abziehen" off.
    await db
      .update(schema.loyaltyPrograms)
      .set({
        mode: "points",
        pointsPerVisit: 10,
        rewardTitle: "Dessert nach Wahl",
        rewardPointsCost: 100,
        rewardResetsProgress: false,
        unitNameSingular: "Seemeile",
        unitNamePlural: "Seemeilen",
      })
      .where(eq(schema.loyaltyPrograms.id, programId()));
    await db.delete(schema.loyaltyRewards).where(eq(schema.loyaltyRewards.programId, programId()));
    const rewards = await db
      .insert(schema.loyaltyRewards)
      .values([
        { programId: programId(), title: "Flasche Naturwein", kind: "points_cost", cost: 120, sortOrder: 1 },
        { programId: programId(), title: "Stammgast", kind: "threshold", cost: 50, sortOrder: 2 },
      ])
      .returning();
    purchase = rewards[0].id;
    level = rewards[1].id;
    cardId = world.a1.card.id;
    qrToken = world.a1.card.qrToken;
    await setBalance(150);
  });

  it("the main reward takes nothing while the programme's switch is off, and the answer says so beforehand", async () => {
    const view = await scan();
    const main = view.rewards[0];
    expect(main).toMatchObject({
      id: null,
      kind: "main",
      title: "Dessert nach Wahl",
      cost: 100,
      deducts: 0,
      available: true,
      terms: "Ab 100 Seemeilen, das Guthaben bleibt",
    });
    expect(view.program.rewardResetsProgress).toBe(false);

    const res = await redeem(null);
    expect(res.status, res.body).toBe(200);
    expect(res.json<Json>()).toMatchObject({ pointsBalance: 150, appliedDelta: 0, redeemedCount: 1 });
    expect(await lastDelta()).toMatchObject({ type: "redeem", delta: 0 });
  });

  it("the main reward costs its points once the switch is on", async () => {
    await db.update(schema.loyaltyPrograms).set({ rewardResetsProgress: true }).where(eq(schema.loyaltyPrograms.id, programId()));
    expect((await scan()).rewards[0]).toMatchObject({ id: null, cost: 100, deducts: 100, terms: "Kostet 100 Seemeilen" });

    const res = await redeem(null);
    expect(res.status, res.body).toBe(200);
    expect(res.json<Json>()).toMatchObject({ pointsBalance: 50, appliedDelta: -100 });
    expect(await lastDelta()).toMatchObject({ type: "redeem", delta: -100 });

    // 50 are not enough for another one.
    const short = await redeem(null);
    expect(short.status).toBe(409);
    await db.update(schema.loyaltyPrograms).set({ rewardResetsProgress: false }).where(eq(schema.loyaltyPrograms.id, programId()));
  });

  it("a purchase deducts its cost and a level deducts nothing, whatever the switch says", async () => {
    await setBalance(150);
    const byId = Object.fromEntries((await scan()).rewards.map((r: Json) => [r.id, r]));
    expect(byId[purchase]).toMatchObject({ kind: "points_cost", cost: 120, deducts: 120, terms: "Kostet 120 Seemeilen" });
    expect(byId[level]).toMatchObject({ kind: "threshold", cost: 50, deducts: 0, terms: "Stufe ab 50 Seemeilen, kostet nichts" });

    const tier = await redeem(level);
    expect(tier.status, tier.body).toBe(200);
    expect(tier.json<Json>()).toMatchObject({ pointsBalance: 150, appliedDelta: 0 });

    const bought = await redeem(purchase);
    expect(bought.status, bought.body).toBe(200);
    expect(bought.json<Json>()).toMatchObject({ pointsBalance: 30, appliedDelta: -120 });
    expect(await lastDelta()).toMatchObject({ type: "redeem", delta: -120 });
  });
});

describe("the login exchange says whether the restaurant is locked (S2SA-04)", () => {
  type Exchange = { sessionToken: string; restaurant: { id: string; name: string; locked?: boolean } };
  const fingerprint = () => `test-${randomBytes(12).toString("hex")}`;

  async function pairingCode(): Promise<string> {
    const res = await request("/api/admin/staff-app/generate", {
      jar: owner,
      json: { userId: world.members.host.user.id },
    });
    expect(res.status, res.body).toBe(200);
    return res.json<{ token: string }>().token;
  }
  const exchange = (token: string, fp: string) =>
    request("/api/admin/staff-app/exchange", {
      json: { token, device: { fingerprint: fp, name: "Testtablet", platform: "android", appVersion: "1.1.0" } },
    });
  const setStatus = (status: "active" | "suspended") =>
    db.update(schema.restaurants).set({ status }).where(eq(schema.restaurants.id, restaurantId));

  it("locked: false for a restaurant that is open, like the session route", async () => {
    const res = await exchange(await pairingCode(), fingerprint());
    expect(res.status, res.body).toBe(200);
    const body = res.json<Exchange>();
    expect(body.restaurant).toEqual({
      id: restaurantId,
      name: world.a1.restaurant.name,
      locked: false,
      // The app draws itself in it without reading the restaurant (R2-02).
      primaryColor: world.a1.restaurant.primaryColor ?? null,
    });
    const session = await request("/api/admin/staff-app/session", { bearer: body.sessionToken });
    expect(session.json<Json>().restaurant.locked).toBe(false);
  });

  it("locked: true for a restaurant the platform locked, also when the exchange is repeated", async () => {
    const code = await pairingCode();
    const fp = fingerprint();
    await setStatus("suspended");
    try {
      const res = await exchange(code, fp);
      expect(res.status, res.body).toBe(200);
      const body = res.json<Exchange>();
      expect(body.restaurant.locked).toBe(true);
      const again = await exchange(code, fp);
      expect(again.status, again.body).toBe(200);
      expect(again.json<Exchange>().restaurant.locked).toBe(true);
      const session = await request("/api/admin/staff-app/session", { bearer: body.sessionToken });
      expect(session.json<Json>().restaurant.locked).toBe(true);
    } finally {
      await setStatus("active");
    }
  });
});
