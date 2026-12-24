// Hours for single dates and the limits for online booking: what the slots
// route offers can be booked, and what it leaves out is refused.
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr } from "@/lib/dates";
import { holidayName, holidaysOfYear } from "@/lib/holidays";
import { apiKeyRequest, login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createApiKey, createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";

const TODAY = todayStr();
const DATE = addDaysStr(TODAY, 3);

let home: OwnedRestaurant;
let owner: CookieJar;

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant({ city: "80331 München", maxAdvanceDays: 700 });
  owner = await login(home.owner.email, home.owner.password);
});

const set = (values: Partial<typeof schema.restaurants.$inferInsert>) =>
  db.update(schema.restaurants).set(values).where(eq(schema.restaurants.id, home.restaurant.id));

async function slots(date: string, partySize = 2, lang = "de") {
  const res = await request(`/api/booking/${home.restaurant.slug}/slots?date=${date}&partySize=${partySize}&lang=${lang}`);
  const body = res.json<{ slots?: { time: string; available: boolean }[]; code?: string; message?: string }>();
  return { ...body, status: res.status, times: (body.slots ?? []).filter((s) => s.available).map((s) => s.time) };
}

async function reserve(date: string, time: string, partySize = 2) {
  const res = await request(`/api/booking/${home.restaurant.slug}/reserve`, {
    json: { date, time, partySize, firstName: "Ida", lastName: "Kern", email: uniqueEmail("limit") },
  });
  return { status: res.status, code: res.json<{ code?: string }>().code };
}

async function month(date: string) {
  const [year, m] = date.split("-").map(Number);
  const res = await request(`/api/booking/${home.restaurant.slug}/availability?year=${year}&month=${m}&partySize=2`);
  return res.json<{ availableDays: string[]; closedHolidays: { date: string; holiday: string }[] }>();
}

const special = (method: string, query: string, json?: unknown) =>
  request(`/api/admin/shifts/closures${query}`, { method, jar: owner, json });

describe("slots and reserve agree", () => {
  it("on a date with hours of its own, and staff can change and remove them", async () => {
    const created = await special("POST", "", {
      startDate: DATE,
      hours: [{ startTime: "10:00", endTime: "12:30" }],
      note: "Matinee",
    });
    expect(created.status, created.body).toBe(201);
    const { id } = created.json<{ id: string }>();
    // 90 minutes per visit: the last one ends with the hours.
    expect((await slots(DATE)).times).toEqual(["10:00", "10:30", "11:00"]);
    expect((await reserve(DATE, "11:00")).status).toBe(201);
    expect(await reserve(DATE, "18:00")).toEqual({ status: 400, code: "OUTSIDE_OPENING_HOURS" });
    expect((await month(DATE)).availableDays).toContain(DATE);

    // One entry per date.
    expect((await special("POST", "", { startDate: DATE })).status).toBe(400);
    const overlapping = [{ startTime: "10:00", endTime: "12:00" }, { startTime: "11:00", endTime: "13:00" }];
    expect((await special("PUT", `?id=${id}`, { startDate: DATE, hours: overlapping })).status).toBe(400);

    expect((await special("PUT", `?id=${id}`, { startDate: DATE })).json()).toMatchObject({ hours: null, note: null });
    expect(await slots(DATE)).toMatchObject({ times: [], code: "RESTAURANT_CLOSED" });
    expect(await reserve(DATE, "18:00")).toEqual({ status: 400, code: "RESTAURANT_CLOSED" });
    expect((await special("DELETE", `?id=${id}`)).status).toBe(200);
    expect((await slots(DATE)).times).toContain("18:00");
  });

  it("on a closed public holiday, which says its name", async () => {
    const year = Number(TODAY.slice(0, 4));
    const holiday = holidaysOfYear(year + 1, "BY").find((h) => h.key === "corpus_christi")!;
    expect((await special("POST", "", { startDate: holiday.date })).status).toBe(201);
    expect((await slots(holiday.date)).message).toContain(holidayName(holiday.key, "de"));
    expect((await slots(holiday.date, 2, "en")).message).toContain(holidayName(holiday.key, "en"));
    expect((await month(holiday.date)).closedHolidays).toContainEqual({ date: holiday.date, holiday: holiday.key });
    expect(await reserve(holiday.date, "18:00")).toEqual({ status: 400, code: "RESTAURANT_CLOSED" });
  });

  it("after the last hour for bookings of the same day", async () => {
    await set({ sameDayCutoff: "00:00" });
    expect(await slots(TODAY)).toMatchObject({ status: 200, times: [], code: "SAME_DAY_CLOSED" });
    expect(await reserve(TODAY, "20:00")).toEqual({ status: 400, code: "SAME_DAY_CLOSED" });
    expect((await month(TODAY)).availableDays).not.toContain(TODAY);
    expect((await slots(DATE)).times).toContain("20:00");
    await set({ sameDayCutoff: null });
  });

  it("below the smallest party", async () => {
    await set({ minPartySize: 3 });
    expect(await slots(DATE, 2)).toMatchObject({ status: 400, code: "PARTY_SIZE_TOO_SMALL" });
    expect(await reserve(DATE, "20:00", 2)).toEqual({ status: 400, code: "PARTY_SIZE_TOO_SMALL" });
    const key = await createApiKey(home.owner.user.id, home.restaurant.id);
    const api = await apiKeyRequest(key, `/api/v1/restaurant/${home.restaurant.slug}/availability?partySize=2`);
    expect(api.json()).toMatchObject({ code: "PARTY_SIZE_TOO_SMALL", min: 3 });
    expect((await slots(DATE, 3)).times).toContain("20:00");
    const tooLow = await request("/api/admin/restaurant", { method: "PUT", jar: owner, json: { maxPartySize: 2 } });
    expect(tooLow.status, tooLow.body).toBe(400);
    // Both at once: one of them is refused, whichever comes first.
    const change = (json: object) => request("/api/admin/restaurant", { method: "PUT", jar: owner, json });
    const both = await Promise.all([change({ minPartySize: 5 }), change({ maxPartySize: 4 })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
    await set({ maxPartySize: 6 });
    await set({ minPartySize: 1 });
  });

  it("at a start time that has as many guests as the shift allows", async () => {
    const date = addDaysStr(DATE, 2);
    await db.update(schema.shifts).set({ guestsPerStart: 5 }).where(eq(schema.shifts.restaurantId, home.restaurant.id));
    expect((await reserve(date, "19:00", 4)).status).toBe(201);
    // Two of three tables are free; the start time is not.
    expect((await slots(date)).times).not.toContain("19:00");
    expect(await reserve(date, "19:00")).toEqual({ status: 409, code: "SLOT_NOT_AVAILABLE" });
    expect((await slots(date)).times).toContain("19:30");
    expect((await reserve(date, "19:30")).status).toBe(201);
    // Staff see the limit and may go over it.
    const hint = await request(`/api/admin/tables/availability?date=${date}&time=19:00&partySize=2`, { jar: owner });
    expect(hint.json()).toMatchObject({ startLimit: { time: "19:00", limit: 5, guests: 4 } });
    const byHand = await request("/api/admin/reservations", {
      jar: owner,
      json: { date, time: "19:00", partySize: 4, guestFirstName: "Tom", guestLastName: "Alt", guestEmail: uniqueEmail("hand"), source: "phone", status: "confirmed" },
    });
    expect(byHand.status, byHand.body).toBe(201);
  });
});
