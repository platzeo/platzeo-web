/** Reservations that repeat (lib/series). */
import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr } from "@/lib/dates";
import { createOrg, lockWaiters } from "../helpers/billing";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { guestMailSettled } from "../helpers/events";
import { createOwnedRestaurant, createUser, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";
import { mailsTo } from "../helpers/mailpit";
import { addMember } from "../helpers/roles";

// The job in this process, on the database of the test server.
const { continueSeries } = await import("@/lib/series");

type Outcome = {
  count: number;
  closed: string[];
  withoutTable: string[];
  otherTable: { date: string; table: string }[];
  kept: string[];
};
type World = { home: OwnedRestaurant; jar: CookieJar; email: string };

/** The Sunday on which the clocks go forward next, at least two weeks away. */
function summerTimeStarts(): string {
  for (let year = Number(todayStr().slice(0, 4)); ; year++) {
    const last = new Date(Date.UTC(year, 2, 31));
    const sunday = addDaysStr(`${year}-03-31`, -last.getUTCDay());
    if (sunday > addDaysStr(todayStr(), 14)) return sunday;
  }
}

async function world(): Promise<World> {
  const home = await createOwnedRestaurant();
  return { home, jar: await login(home.owner.email, home.owner.password), email: uniqueEmail("stamm") };
}

async function start({ jar, email }: World, date: string, values: object = {}) {
  const res = await request("/api/admin/reservation-series", {
    jar,
    json: { date, time: "19:00", partySize: 4, intervalWeeks: 1, guestFirstName: "Rolf", guestLastName: "Stamm", guestEmail: email, ...values },
  });
  expect(res.status, res.body).toBe(201);
  return res.json<{ seriesId: string; outcome: Outcome }>();
}

const datesOf = (seriesId: string) =>
  db.select().from(schema.reservations).where(eq(schema.reservations.seriesId, seriesId)).orderBy(asc(schema.reservations.date));

const change = (jar: CookieJar, seriesId: string, json: object) =>
  request(`/api/admin/reservation-series/${seriesId}`, { method: "PATCH", jar, json });

/** As if the series had been made up to the day before `date` only. */
async function forget(seriesId: string, date: string) {
  const rows = (await datesOf(seriesId)).filter((r) => r.date >= date);
  for (const r of rows) await db.delete(schema.reservations).where(eq(schema.reservations.id, r.id));
  await db.update(schema.reservationSeries).set({ generatedUntil: addDaysStr(date, -1) }).where(eq(schema.reservationSeries.id, seriesId));
}

/** Somebody else sits at `tables` on this evening. */
async function occupy(home: OwnedRestaurant, date: string, tables: { id: string }[]) {
  const [guest] = await db
    .insert(schema.guests)
    .values({ restaurantId: home.restaurant.id, firstName: "Eva", lastName: "Andere", email: uniqueEmail("eva") })
    .returning();
  await db.insert(schema.reservations).values(
    tables.map((t) => ({ restaurantId: home.restaurant.id, guestId: guest.id, tableId: t.id, date, time: "19:00", partySize: 2, status: "confirmed" as const })),
  );
}

beforeAll(async () => {
  await resetDb();
});

describe("a reservation that repeats", () => {
  it("runs over a closed day and into summer time, says what is different, and writes one mail", async () => {
    const w = await world();
    const { home, email } = w;
    const first = addDaysStr(summerTimeStarts(), -12);
    const day = (n: number) => addDaysStr(first, n * 7);
    await db.insert(schema.restaurantClosures).values({ restaurantId: home.restaurant.id, startDate: day(1), endDate: day(1), note: "Umbau" });
    // T2 is the table for four, T3 takes four as well.
    await occupy(home, day(3), [home.tables[1]]);
    await occupy(home, day(4), home.tables);
    // Open that day, but only at noon.
    await db.insert(schema.restaurantClosures).values({
      restaurantId: home.restaurant.id,
      startDate: day(7),
      endDate: day(7),
      hours: [{ name: "Mittag", startTime: "11:00", endTime: "15:00" }],
    });

    const { seriesId, outcome } = await start(w, first, { until: day(7), tableId: home.tables[1].id });
    expect(outcome).toEqual({
      count: 6,
      closed: [day(1), day(7)],
      withoutTable: [day(4)],
      otherTable: [{ date: day(3), table: "T3" }],
      kept: [],
    });
    const rows = await datesOf(seriesId);
    expect(rows.map((r) => r.date)).toEqual([0, 2, 3, 4, 5, 6].map(day));
    expect(new Set(rows.map((r) => r.time))).toEqual(new Set(["19:00:00"]));
    expect(rows.map((r) => r.tableId)).toEqual([1, 1, 2, null, 1, 1].map((i) => (i === null ? null : home.tables[i].id)));

    await guestMailSettled();
    const mails = await mailsTo(email);
    expect(mails).toHaveLength(1);
    for (const n of [1, 7]) expect(mails[0].html).toContain(day(n).split("-").reverse().map(Number).join("."));
    const pushed = await db.select().from(schema.pushOutbox).where(eq(schema.pushOutbox.restaurantId, home.restaurant.id));
    expect(pushed).toHaveLength(1);
  });

  it("starts on the first day that is open, and refuses a weekday that never is", async () => {
    const w = await world();
    const first = addDaysStr(todayStr(), 3);
    await db.insert(schema.restaurantClosures).values({ restaurantId: w.home.restaurant.id, startDate: first, endDate: first });
    const { seriesId, outcome } = await start(w, first, { until: addDaysStr(first, 14) });
    expect(outcome.closed).toEqual([first]);
    expect((await datesOf(seriesId)).map((r) => r.date)).toEqual([7, 14].map((n) => addDaysStr(first, n)));

    const weekday = (new Date(`${first}T12:00:00Z`).getUTCDay() + 6) % 7;
    await db
      .delete(schema.shifts)
      .where(and(eq(schema.shifts.restaurantId, w.home.restaurant.id), eq(schema.shifts.dayOfWeek, weekday)));
    const res = await request("/api/admin/reservation-series", {
      jar: w.jar,
      json: { date: first, time: "19:00", partySize: 2, intervalWeeks: 1, guestFirstName: "Rolf", guestPhone: "0611 12345" },
    });
    expect(res.status).toBe(400);
    expect(res.json<{ error: string }>().error).toContain("An keinem dieser Tage");
  });

  it("has half a year without an end, and the nightly job goes on and says what it could not do", async () => {
    const w = await world();
    // Today and 13 times two weeks: 182 days.
    const { seriesId, outcome } = await start(w, todayStr(), { intervalWeeks: 2 });
    expect(outcome.count).toBe(14);
    const rows = await datesOf(seriesId);
    await forget(seriesId, rows[11].date);
    await occupy(w.home, rows[12].date, w.home.tables);

    // Two servers at once make each date once.
    await Promise.all([continueSeries(), continueSeries()]);
    expect((await datesOf(seriesId)).map((r) => r.date)).toEqual(rows.map((r) => r.date));
    expect((await continueSeries()).created).toEqual([]);
    const told = await db
      .select()
      .from(schema.restaurantMailOutbox)
      .where(and(eq(schema.restaurantMailOutbox.entityId, seriesId), eq(schema.restaurantMailOutbox.kind, "series.gaps")));
    expect(told.map((m) => m.payload)).toEqual([{ closed: [], withoutTable: [rows[12].date], otherTable: [] }]);
  });

  it("is not continued for a restaurant that is archived at that moment, or paused for long", async () => {
    const w = await world();
    const { seriesId } = await start(w, todayStr());
    const rows = await datesOf(seriesId);
    await forget(seriesId, rows[20].date);
    const { id } = w.home.restaurant;

    // Somebody is archiving it: the job has seen it open, and waits.
    let running: ReturnType<typeof continueSeries> | undefined;
    await db.transaction(async (tx) => {
      await tx.update(schema.restaurants).set({ status: "archived" }).where(eq(schema.restaurants.id, id));
      running = continueSeries();
      await expect.poll(lockWaiters, { timeout: 10_000 }).toBeGreaterThan(0);
    });
    await running;
    expect(await datesOf(seriesId)).toHaveLength(20);

    const org = await createOrg({ billingStatus: "cancelled", pausedAt: new Date(Date.now() - 20 * 86_400_000) });
    await db.update(schema.restaurants).set({ status: "active", orgId: org.id }).where(eq(schema.restaurants.id, id));
    await continueSeries();
    expect(await datesOf(seriesId)).toHaveLength(20);
    await db.update(schema.restaurants).set({ orgId: null }).where(eq(schema.restaurants.id, id));
    await continueSeries();
    expect((await datesOf(seriesId)).length).toBeGreaterThan(20);
  });

  it("goes with the guest when two records become one", async () => {
    const w = await world();
    const { seriesId } = await start(w, addDaysStr(todayStr(), 1), { until: addDaysStr(todayStr(), 30) });
    const [kept] = await db
      .insert(schema.guests)
      .values({ restaurantId: w.home.restaurant.id, firstName: "Rolf", lastName: "Stamm", email: uniqueEmail("rolf") })
      .returning();
    const [series] = await db.select().from(schema.reservationSeries).where(eq(schema.reservationSeries.id, seriesId));
    const res = await request(`/api/admin/guests/${kept.id}/merge`, { jar: w.jar, json: { otherId: series.guestId } });
    expect(res.status, res.body).toBe(200);
    const [after] = await db.select().from(schema.reservationSeries).where(eq(schema.reservationSeries.id, seriesId));
    expect(after?.guestId).toBe(kept.id);
  });
});

describe("this one and all that follow", () => {
  it("changes them and the ones still to come, and leaves what was changed on its own", async () => {
    const w = await world();
    const { seriesId } = await start(w, addDaysStr(todayStr(), 2));
    const rows = await datesOf(seriesId);
    const one = (id: string, json: object) => request(`/api/admin/reservations/${id}`, { method: "PATCH", jar: w.jar, json });
    // Staff cancel one, and the guest moves one by the link in the mail.
    expect((await one(rows[5].id, { status: "cancelled" })).status).toBe(200);
    const token = randomBytes(24).toString("base64url");
    await db
      .insert(schema.reservationManageTokens)
      .values({ reservationId: rows[6].id, token: createHash("sha256").update(token).digest("hex") });
    const byGuest = await request(`/api/booking/${w.home.restaurant.slug}/manage`, {
      json: { token, action: "change", date: rows[6].date, time: "12:00", partySize: 4 },
    });
    expect(byGuest.status, byGuest.body).toBe(200);
    // That one alone: its neighbours and what the series makes next stay.
    expect((await datesOf(seriesId)).filter((r) => r.time === "12:00:00").map((r) => r.id)).toEqual([rows[6].id]);
    const [series] = await db.select().from(schema.reservationSeries).where(eq(schema.reservationSeries.id, seriesId));
    expect(series.time).toBe("19:00:00");
    await occupy(w.home, addDaysStr(rows[4].date, 1), w.home.tables);

    // From the fourth date on a day later, at half past seven, at T3.
    const res = await change(w.jar, seriesId, {
      from: rows[3].id,
      revision: rows[3].revision,
      date: addDaysStr(rows[3].date, 1),
      time: "19:30",
      tableId: w.home.tables[2].id,
    });
    expect(res.status, res.body).toBe(200);
    expect(res.json<{ outcome: Outcome }>().outcome).toMatchObject({
      withoutTable: [addDaysStr(rows[4].date, 1)],
      kept: [rows[6].date],
    });

    const after = new Map((await datesOf(seriesId)).map((r) => [r.id, r]));
    expect(after.size).toBe(rows.length);
    rows.forEach((before, i) => {
      const now = after.get(before.id)!;
      const moves = i >= 3 && i !== 5 && i !== 6;
      const expected = moves ? [addDaysStr(before.date, 1), "19:30:00"] : [before.date, i === 6 ? "12:00:00" : "19:00:00"];
      expect([now.date, now.time], `date ${i}`).toEqual(expected);
    });

    // The next one the job makes follows the change.
    const last = [...after.values()].map((r) => r.date).filter((date) => date <= addDaysStr(todayStr(), 182)).sort().at(-1)!;
    await forget(seriesId, last);
    await continueSeries();
    const [made] = (await datesOf(seriesId)).filter((r) => r.date === last);
    expect(made).toMatchObject({ time: "19:30:00", tableId: w.home.tables[2].id, status: "confirmed" });
  });

  it("starts from no date that is over or cancelled, or that somebody changed meanwhile", async () => {
    const w = await world();
    const { seriesId } = await start(w, addDaysStr(todayStr(), 2), { until: addDaysStr(todayStr(), 40) });
    const [first, second, third] = await datesOf(seriesId);
    await db.update(schema.reservations).set({ date: addDaysStr(todayStr(), -5) }).where(eq(schema.reservations.id, first.id));
    await db.update(schema.reservations).set({ status: "cancelled" }).where(eq(schema.reservations.id, second.id));
    await db.update(schema.reservations).set({ time: "18:00" }).where(eq(schema.reservations.id, third.id));
    const code = async (json: object) => {
      const res = await change(w.jar, seriesId, { time: "20:00", ...json });
      expect(res.status, res.body).toBe(409);
      return res.json<{ code: string }>().code;
    };
    expect(await code({ from: first.id })).toBe("SERIES_DATE_OVER");
    expect(await code({ from: second.id })).toBe("SERIES_DATE_OVER");
    expect(await code({ from: third.id, revision: third.revision })).toBe("RESERVATION_CHANGED");
    expect((await datesOf(seriesId)).filter((r) => r.time === "20:00:00")).toEqual([]);
  });

  it("needs the right to do each step, and does none without it", async () => {
    const w = await world();
    const { id } = w.home.restaurant;
    const { seriesId } = await start(w, addDaysStr(todayStr(), 2), { until: addDaysStr(todayStr(), 40) });
    const rows = await datesOf(seriesId);
    // A day later the third one would fall on a closed day.
    const closed = addDaysStr(rows[2].date, 1);
    await db.insert(schema.restaurantClosures).values({ restaurantId: id, startDate: closed, endDate: closed });
    const as = async (name: string, permissions: string[]) => {
      const [role] = await db.insert(schema.customRoles).values({ restaurantId: id, name, permissions }).returning();
      const user = await createUser({ role: "service" });
      await addMember(user.user.id, id, "service", { customRoleId: role.id });
      return login(user.email, user.password);
    };
    const all = ["reservations.read", "reservations.read_all", "reservations.update"];
    const onlyToday = await as("Nur heute", ["reservations.read", "reservations.update", "reservations.cancel"]);
    const noCancel = await as("Ohne Storno", all);
    const later = { from: rows[0].id, date: addDaysStr(rows[0].date, 1) };
    for (const [jar, json] of [
      [onlyToday, { from: rows[0].id, partySize: 3 }],
      [onlyToday, { from: rows[0].id, status: "cancelled" }],
      [noCancel, later],
    ] as const) {
      const res = await change(jar, seriesId, json);
      expect(res.status, res.body).toBe(403);
      expect(res.json<{ error: string }>().error).toContain("Es wurde nichts geändert");
    }
    expect((await datesOf(seriesId)).map((r) => r.revision)).toEqual(rows.map((r) => r.revision));

    const allowed = await change(await as("Alles", [...all, "reservations.cancel"]), seriesId, later);
    expect(allowed.json<{ outcome: Outcome }>().outcome.closed).toEqual([closed]);
  });

  it("cancels them with one mail, and the job makes no more", async () => {
    const w = await world();
    const { seriesId } = await start(w, addDaysStr(todayStr(), 2));
    await guestMailSettled();
    const rows = await datesOf(seriesId);
    const res = await change(w.jar, seriesId, { from: rows[2].id, status: "cancelled" });
    expect(res.status, res.body).toBe(200);
    expect((await datesOf(seriesId)).map((r) => r.status)).toEqual(rows.map((_, i) => (i < 2 ? "confirmed" : "cancelled")));
    await db
      .update(schema.reservationSeries)
      .set({ generatedUntil: rows[2].date })
      .where(eq(schema.reservationSeries.id, seriesId));
    await continueSeries();
    expect(await datesOf(seriesId)).toHaveLength(rows.length);
    await guestMailSettled();
    expect(await mailsTo(w.email)).toHaveLength(2);
  });
});
