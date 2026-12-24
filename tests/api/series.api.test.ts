/** Reservations that repeat (lib/series). */
import { and, asc, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr } from "@/lib/dates";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { CRON_SECRET, guestMailSettled } from "../helpers/events";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";
import { mailsTo } from "../helpers/mailpit";

type Outcome = {
  count: number;
  closed: string[];
  withoutTable: string[];
  otherTable: { date: string; table: string }[];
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

const nightly = async () => {
  const res = await request("/api/cron/events?job=prune", { bearer: CRON_SECRET });
  expect(res.status, res.body).toBe(200);
  return res.json<{ series: { created: number } | null }>().series;
};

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

    const { seriesId, outcome } = await start(w, first, { until: day(6), tableId: home.tables[1].id });
    expect(outcome).toEqual({ count: 6, closed: [day(1)], withoutTable: [day(4)], otherTable: [{ date: day(3), table: "T3" }] });
    const rows = await datesOf(seriesId);
    expect(rows.map((r) => r.date)).toEqual([0, 2, 3, 4, 5, 6].map(day));
    expect(new Set(rows.map((r) => r.time))).toEqual(new Set(["19:00:00"]));
    expect(rows.map((r) => r.tableId)).toEqual([1, 1, 2, null, 1, 1].map((i) => (i === null ? null : home.tables[i].id)));

    await guestMailSettled();
    const mails = await mailsTo(email);
    expect(mails).toHaveLength(1);
    const pushed = await db.select().from(schema.pushOutbox).where(eq(schema.pushOutbox.restaurantId, home.restaurant.id));
    expect(pushed).toHaveLength(1);
  });

  it("has half a year without an end, and the nightly job goes on from there", async () => {
    const w = await world();
    // Today and 13 times two weeks: 182 days.
    const { seriesId, outcome } = await start(w, todayStr(), { intervalWeeks: 2 });
    expect(outcome.count).toBe(14);
    // As if three intervals had not been made yet.
    const rows = await datesOf(seriesId);
    const missing = rows.slice(-3).map((r) => r.date);
    for (const r of rows.slice(-3)) await db.delete(schema.reservations).where(eq(schema.reservations.id, r.id));
    await db
      .update(schema.reservationSeries)
      .set({ generatedUntil: addDaysStr(missing[0], -1) })
      .where(eq(schema.reservationSeries.id, seriesId));

    await Promise.all([nightly(), nightly()]);
    const after = await datesOf(seriesId);
    expect(after.map((r) => r.date)).toEqual(rows.map((r) => r.date));
    expect(await nightly()).toEqual({ created: 0 });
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
  it("changes them and the ones still to come, and leaves the earlier and the cancelled ones", async () => {
    const w = await world();
    const first = addDaysStr(todayStr(), 2);
    const { seriesId } = await start(w, first);
    const rows = await datesOf(seriesId);
    await db.update(schema.reservations).set({ status: "cancelled" }).where(eq(schema.reservations.id, rows[5].id));
    // T3 is taken at the new time: this date gets another table or none.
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
    expect(res.json<{ outcome: Outcome }>().outcome.withoutTable).toEqual([addDaysStr(rows[4].date, 1)]);

    const after = new Map((await datesOf(seriesId)).map((r) => [r.id, r]));
    expect(after.size).toBe(rows.length);
    rows.forEach((before, i) => {
      const now = after.get(before.id)!;
      const moves = i >= 3 && i !== 5;
      expect([now.date, now.time], `date ${i}`).toEqual(moves ? [addDaysStr(before.date, 1), "19:30:00"] : [before.date, "19:00:00"]);
      if (moves && i !== 4) expect(now.tableId).toBe(w.home.tables[2].id);
    });

    // The next one the job makes follows the change.
    const last = [...after.values()].map((r) => r.date).filter((date) => date <= addDaysStr(todayStr(), 182)).sort().at(-1)!;
    const [gone] = [...after.values()].filter((r) => r.date === last);
    await db.delete(schema.reservations).where(eq(schema.reservations.id, gone.id));
    await db.update(schema.reservationSeries).set({ generatedUntil: addDaysStr(last, -1) }).where(eq(schema.reservationSeries.id, seriesId));
    await nightly();
    const [made] = await db
      .select()
      .from(schema.reservations)
      .where(and(eq(schema.reservations.seriesId, seriesId), eq(schema.reservations.date, last)));
    expect(made).toMatchObject({ time: "19:30:00", tableId: w.home.tables[2].id, status: "confirmed" });
  });

  it("refuses a change that builds on an old state, and changes nothing", async () => {
    const w = await world();
    const { seriesId } = await start(w, addDaysStr(todayStr(), 2), { until: addDaysStr(todayStr(), 40) });
    const [, second] = await datesOf(seriesId);
    await db.update(schema.reservations).set({ time: "18:00" }).where(eq(schema.reservations.id, second.id));
    const res = await change(w.jar, seriesId, { from: second.id, revision: second.revision, time: "20:00" });
    expect(res.status).toBe(409);
    expect(res.json<{ code: string }>().code).toBe("RESERVATION_CHANGED");
    expect((await datesOf(seriesId)).filter((r) => r.time === "20:00:00")).toEqual([]);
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
    await nightly();
    expect(await datesOf(seriesId)).toHaveLength(rows.length);
    await guestMailSettled();
    expect(await mailsTo(w.email)).toHaveLength(2);
  });
});
