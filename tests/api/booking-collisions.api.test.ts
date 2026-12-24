/**
 * Two people change the same thing at the same moment. Every test here holds
 * a lock from its own connection, sends the requests, waits until the server
 * is stuck on all of them and lets go: they really overlap, on every run.
 */
import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDaysStr, todayStr, zonedDateTime } from "@/lib/dates";
import { login } from "../helpers/auth";
import { db, resetDb, schema, sql } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Gate = Awaited<ReturnType<typeof sql.reserve>>;

const DATE = addDaysStr(todayStr(), 5);

let home: OwnedRestaurant;
let owner: CookieJar;
let T1: string;
let T2: string;
let T3: string;

async function blockedQueries(): Promise<number> {
  const [row] = await sql<{ n: number }[]>`
    select count(*)::int as n from pg_stat_activity
    where datname = current_database() and wait_event_type = 'Lock'`;
  return row.n;
}

async function untilBlocked(count: number): Promise<void> {
  const until = Date.now() + 10_000;
  while ((await blockedQueries()) < count) {
    if (Date.now() > until) throw new Error("the requests never waited for each other");
    await new Promise((r) => setTimeout(r, 25));
  }
}

/**
 * Sends `calls` while `hold` keeps them waiting; they go on together.
 * `meanwhile` runs when all of them wait.
 */
async function atOnce<T>(
  hold: (gate: Gate) => Promise<unknown>,
  calls: Array<() => Promise<T>>,
  meanwhile?: (gate: Gate) => Promise<unknown>,
): Promise<T[]> {
  const gate = await sql.reserve();
  try {
    await gate`begin`;
    await hold(gate);
    const running = calls.map((call) => call());
    await untilBlocked(calls.length);
    await meanwhile?.(gate);
    await gate`commit`;
    return await Promise.all(running);
  } catch (err) {
    await gate`rollback`.catch(() => {});
    throw err;
  } finally {
    gate.release();
  }
}

const holdReservation = (id: string) => (gate: Gate) => gate`select 1 from reservations where id = ${id} for update`;

const patch = (id: string, json: Json) =>
  request(`/api/admin/reservations/${id}`, { method: "PATCH", jar: owner, json });

async function reservation(values: Partial<typeof schema.reservations.$inferInsert> = {}) {
  const [guest] = await db
    .insert(schema.guests)
    .values({ restaurantId: home.restaurant.id, firstName: "Gast", lastName: "Kollision", email: uniqueEmail("koll"), phone: "" })
    .returning();
  const [row] = await db
    .insert(schema.reservations)
    .values({
      restaurantId: home.restaurant.id,
      guestId: guest.id,
      tableId: T1,
      date: DATE,
      time: "18:00",
      durationMinutes: 90,
      partySize: 2,
      status: "confirmed",
      source: "phone",
      ...values,
    })
    .returning();
  return row;
}

const load = async (id: string) =>
  (await db.select().from(schema.reservations).where(eq(schema.reservations.id, id)))[0];

const occupiedTables = async () =>
  (
    await db
      .select({ id: schema.tables.id })
      .from(schema.tables)
      .where(and(eq(schema.tables.restaurantId, home.restaurant.id), eq(schema.tables.status, "occupied")))
  ).map((t) => t.id);

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant();
  owner = await login(home.owner.email, home.owner.password);
  [T1, T2, T3] = home.tables.map((t) => t.id);
}, 120_000);

beforeEach(async () => {
  await db.delete(schema.reservations).where(eq(schema.reservations.restaurantId, home.restaurant.id));
  await db.update(schema.tables).set({ status: "free" }).where(eq(schema.tables.restaurantId, home.restaurant.id));
});

describe("two changes of reservations at the same time", () => {
  it("one moves the time, the other the table: no table is given away twice", async () => {
    const moved = await reservation();
    // T2 is free at 18:00 and taken at 20:00: each change alone is fine.
    await reservation({ tableId: T2, time: "20:00" });

    const answers = await atOnce(holdReservation(moved.id), [
      () => patch(moved.id, { time: "20:00" }),
      () => patch(moved.id, { tableId: T2 }),
    ]);

    const now = await load(moved.id);
    expect([now.time, now.tableId]).not.toEqual(["20:00:00", T2]);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
  });

  it("both move a seated party: only the table it sits at stays occupied", async () => {
    const party = await reservation({ status: "seated", date: todayStr() });
    await db.update(schema.tables).set({ status: "occupied" }).where(eq(schema.tables.id, T1));

    await atOnce(holdReservation(party.id), [
      () => patch(party.id, { tableId: T2 }),
      () => patch(party.id, { tableId: T3 }),
    ]);

    expect(await occupiedTables()).toEqual([(await load(party.id)).tableId]);
  });

  it("two parties of different days are not both seated at one table", async () => {
    const one = await reservation({ date: todayStr() });
    const two = await reservation({ date: DATE });

    const answers = await atOnce(
      (gate) => gate`select 1 from tables where id = ${T1} for update`,
      [one, two].map((r) => () => patch(r.id, { status: "seated" })),
    );

    expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
    const seated = await db
      .select()
      .from(schema.reservations)
      .where(and(inArray(schema.reservations.id, [one.id, two.id]), eq(schema.reservations.status, "seated")));
    expect(seated).toHaveLength(1);
  });

  it("both press No-Show: the guest gets one", async () => {
    const missed = await reservation();

    const answers = await atOnce(holdReservation(missed.id), [
      () => patch(missed.id, { status: "no_show" }),
      () => patch(missed.id, { status: "no_show" }),
    ]);

    expect(answers.map((a) => a.status)).toEqual([200, 200]);
    const [guest] = await db.select().from(schema.guests).where(eq(schema.guests.id, missed.guestId));
    expect(guest.noShowCount).toBe(1);
  });
});

describe("a table is only given to one party", () => {
  const enter = (json: Json) =>
    request("/api/admin/reservations", {
      method: "POST",
      jar: owner,
      json: { date: DATE, time: "18:00", partySize: 2, guestFirstName: "Neu", source: "walkin", ...json },
    });

  it("also when the table is not named among the joined ones", async () => {
    await reservation({ tableId: T1 });
    const res = await enter({ tableId: T1, combinedTableIds: [T2, T3] });
    expect(res.status, res.body).toBe(409);
  });

  it("a party seated without a choice of table gets one where nobody sits now", async () => {
    await reservation({ tableId: T1, date: addDaysStr(todayStr(), -1), status: "seated" });
    await db.update(schema.tables).set({ status: "occupied" }).where(eq(schema.tables.id, T1));
    const res = await enter({ status: "seated" });
    expect(res.status, res.body).toBe(201);
    expect(res.json<Json>().tableId).toBe(T2);
  });

  it("setting a table free together with another field completes the visit", async () => {
    const party = await reservation({ status: "seated", date: todayStr() });
    await db.update(schema.tables).set({ status: "occupied" }).where(eq(schema.tables.id, T1));
    const res = await request(`/api/admin/tables/${T1}`, { method: "PUT", jar: owner, json: { sortOrder: 1, status: "free" } });
    expect(res.status, res.body).toBe(200);
    expect((await load(party.id)).status).toBe("completed");
  });

  it("a no-show entered as one counts, and undoing it leaves nothing", async () => {
    const guestEmail = uniqueEmail("gleich-weg");
    const made = await enter({ source: "phone", guestEmail, status: "no_show" });
    const count = async () =>
      (await db.select().from(schema.guests).where(eq(schema.guests.email, guestEmail)))[0].noShowCount;
    expect(await count()).toBe(1);
    await patch(made.json<Json>().id, { status: "confirmed", notifyGuest: false });
    expect(await count()).toBe(0);
  });

  it("a no-show locks the guest before the reservation, as deleting a guest does", async () => {
    const missed = await reservation();
    const [answer] = await atOnce(
      (gate) => gate`select 1 from guests where id = ${missed.guestId} for update`,
      [() => patch(missed.id, { status: "no_show" })],
      // Refused at once when the waiting request already has the reservation.
      (gate) => gate`select 1 from reservations where id = ${missed.id} for update nowait`,
    );
    expect(answer.status).toBe(200);
  });
});

describe("the link in the confirmation mail", () => {
  it("used just before it ran out, a second click does not cancel the request", async () => {
    const request_ = await createOwnedRestaurant({ requireEmailVerification: true, confirmationMode: "request" });
    const { restaurant } = request_;
    const [guest] = await db
      .insert(schema.guests)
      .values({ restaurantId: restaurant.id, firstName: "Zwei", lastName: "Klicks", email: uniqueEmail("klick"), phone: "" })
      .returning();
    const [row] = await db
      .insert(schema.reservations)
      .values({ restaurantId: restaurant.id, guestId: guest.id, date: DATE, time: "18:00", partySize: 2, status: "pending" })
      .returning();
    const token = `klick-${row.id}`;
    const expires = (seconds: number) => new Date(Date.now() + seconds * 1000);
    await db.insert(schema.bookingVerifications).values({
      reservationId: row.id,
      token: createHash("sha256").update(token).digest("hex"),
      expiresAt: expires(60),
    });
    const click = () => request(`/api/booking/${restaurant.slug}/verify`, { json: { token } });

    let second: ReturnType<typeof click> | null = null;
    await atOnce(holdReservation(row.id), [click], async () => {
      await db
        .update(schema.bookingVerifications)
        .set({ expiresAt: expires(-1) })
        .where(eq(schema.bookingVerifications.reservationId, row.id));
      second = click();
      await untilBlocked(2);
    });
    expect((await second!).json<Json>().code).toBe("ALREADY_VERIFIED");
    expect((await load(row.id)).status).toBe("pending");
  });
});

describe("a change that says which revision was on the screen", () => {
  const get = async (id: string) => (await request(`/api/admin/reservations/${id}`, { jar: owner })).json<Json>();

  it("is refused when somebody else changed the slot, with the reservation as it is now", async () => {
    const seen = await get((await reservation()).id);
    expect(seen.revision).toBe(1);
    expect((await patch(seen.id, { time: "19:00", revision: seen.revision })).json<Json>().revision).toBe(2);

    const late = await patch(seen.id, { tableId: T2, revision: seen.revision });
    expect(late.status, late.body).toBe(409);
    expect(late.json<Json>()).toMatchObject({
      code: "RESERVATION_CHANGED",
      changed: ["time"],
      reservation: { id: seen.id, time: "19:00:00", tableId: T1, revision: 2, guest: { lastName: "Kollision" } },
    });
    expect((await load(seen.id)).tableId).toBe(T1);

    const again = await patch(seen.id, { tableId: T2, revision: 2 });
    expect(again.status, again.body).toBe(200);
  });

  it("goes through when it is about something else, or asks for what is there already", async () => {
    const { id } = await reservation();
    expect((await patch(id, { time: "19:00", revision: 1 })).status).toBe(200);
    expect((await patch(id, { notes: "Hochstuhl", revision: 1 })).status).toBe(200);
    expect((await patch(id, { time: "19:00", revision: 1 })).status).toBe(200);
    expect(await load(id)).toMatchObject({ time: "19:00:00", notes: "Hochstuhl", revision: 3 });
  });

  it("without a revision the reservation as it is now decides", async () => {
    const { id } = await reservation();
    await patch(id, { status: "cancelled", notifyGuest: false });
    const late = await patch(id, { status: "seated" });
    expect(late.status).toBe(409);
    expect(late.json<Json>().code).toBe("INVALID_STATUS_CHANGE");
    expect((await patch(id, { notes: "ruft zurück" })).status).toBe(200);
  });
});

describe("a reservation that is moved after its reminder", () => {
  const sent = new Date();
  it.each([
    ["another time", { time: "19:30" }, true],
    ["the same time and a note", { time: "18:00", notes: "Fenster" }, false],
  ])("to %s", async (_, change, due) => {
    const { id } = await reservation({ reminderSentAt: sent });
    expect((await patch(id, { ...change, notifyGuest: false })).status).toBe(200);
    expect((await load(id)).reminderSentAt).toEqual(due ? null : sent);
  });
});

describe("activities", () => {
  const at = (date: string, time: string) => zonedDateTime(date, time).toISOString();

  async function activity(quantity: number) {
    const res = await request("/api/admin/resources", {
      method: "POST",
      jar: owner,
      json: {
        name: "Bahn",
        quantity,
        maxPartySize: 6,
        minDurationMinutes: 60,
        maxDurationMinutes: 120,
        slotIntervalMinutes: 30,
        maxAdvanceDays: 60,
        useRestaurantHours: false,
        hours: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, startTime: "10:00", endTime: "26:00" })),
      },
    });
    expect(res.status, res.body).toBe(201);
    return res.json<{ id: string }>().id;
  }

  const book = (resourceId: string, startsAt: string, endsAt: string) =>
    request(`/api/booking/${home.restaurant.slug}/resources/book`, {
      json: { resourceId, startsAt, endsAt, partySize: 2, firstName: "Kai", lastName: "Kegler", email: uniqueEmail("kegeln") },
    });

  it("two bookings on both sides of midnight do not get the same unit", async () => {
    const lane = await activity(1);
    const next = addDaysStr(DATE, 1);

    const answers = await atOnce(
      (gate) => gate`lock table guests in share mode`,
      [
        () => book(lane, at(DATE, "23:30"), at(next, "00:30")),
        () => book(lane, at(next, "00:00"), at(next, "01:00")),
      ],
    );

    expect(answers.map((a) => a.status).sort(), answers.map((a) => a.body).join("\n")).toEqual([201, 409]);
  });

  it("a booking cancelled and replaced meanwhile is not confirmed on top of the new one", async () => {
    const lane = await activity(1);
    const first = (await book(lane, at(DATE, "18:00"), at(DATE, "19:00"))).json<Json>().booking.id as string;
    await db.update(schema.resourceBookings).set({ status: "pending" }).where(eq(schema.resourceBookings.id, first));

    // The guest cancels and somebody else books, while staff press "Bestätigen".
    const [confirm] = await atOnce(
      async (gate) => {
        await gate`update resource_bookings set status = 'cancelled' where id = ${first}`;
        await gate`
          insert into resource_bookings (restaurant_id, resource_id, guest_id, starts_at, ends_at, party_size, status)
          select restaurant_id, resource_id, guest_id, starts_at, ends_at, party_size, 'confirmed'
          from resource_bookings where id = ${first}`;
      },
      [() => request(`/api/admin/resource-bookings/${first}`, { method: "PATCH", jar: owner, json: { status: "confirmed" } })],
    );
    expect(confirm.status, confirm.body).toBe(409);
  });

  it("two bookings one after the other leave the second unit free for one across both", async () => {
    const lane = await activity(2);
    expect((await book(lane, at(DATE, "14:00"), at(DATE, "15:00"))).status).toBe(201);
    expect((await book(lane, at(DATE, "15:00"), at(DATE, "16:00"))).status).toBe(201);

    const slots = await request(
      `/api/booking/${home.restaurant.slug}/resources/${lane}/slots?date=${DATE}&partySize=2&durationMinutes=120`,
    );
    expect(slots.json<Json>().slots).toContainEqual(expect.objectContaining({ time: "14:00", available: true }));
    const across = await book(lane, at(DATE, "14:00"), at(DATE, "16:00"));
    expect(across.status, across.body).toBe(201);
    // Now both units are in use from 14:00 to 16:00.
    expect((await book(lane, at(DATE, "14:30"), at(DATE, "15:30"))).status).toBe(409);
    expect((await book(lane, at(DATE, "16:00"), at(DATE, "17:00"))).status).toBe(201);
  });
});
