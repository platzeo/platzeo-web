/**
 * The public API (/api/v1) as an integrator uses it: opening hours of a
 * shift past midnight, free times against the booking page for parties in
 * request mode, `maxGuests`, parameters outside their range, the shape of
 * every error, and what machine answers carry in their headers (findings
 * MA-03, MA-04, MA-08, MA-09, MA-11, MA-12, VG-06, VG-09).
 */
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { apiKeyRequest } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { createApiKey, createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type TestResponse } from "../helpers/http";
import { pairDevice } from "../helpers/roles";
import { addDaysStr, todayStr } from "@/lib/dates";

type Slot = { date: string; time: string; maxGuests: number; request: boolean };
type Availability = { slots: Slot[]; bookingOpen: boolean; partySize: number; count: number };
type PageSlots = { slots: { time: string; available: boolean; requestMode: boolean }[] };
type ApiError = { error: string; code: string; [key: string]: unknown };

let home: OwnedRestaurant;
let key: string;

beforeAll(async () => {
  await resetDb();
  // Tables for 2, 4 and 6; parties above 4 are requests, up to 10 guests.
  home = await createOwnedRestaurant({ maxPartySize: 10, requestModeAbovePartySize: 4 });
  key = await createApiKey(home.owner.user.id, home.restaurant.id);
});

const base = () => `/api/v1/restaurant/${home.restaurant.slug}`;
const availability = (query = "") => apiKeyRequest(key, `${base()}/availability${query ? `?${query}` : ""}`);
const set = (values: Partial<typeof schema.restaurants.$inferInsert>) =>
  db.update(schema.restaurants).set(values).where(eq(schema.restaurants.id, home.restaurant.id));

/** The first `count` free times of the booking page for the next seven days. */
async function pageTimes(partySize: number, count: number) {
  const out: { date: string; time: string; request: boolean }[] = [];
  for (let i = 0; i < 7 && out.length < count; i++) {
    const date = addDaysStr(todayStr(), i);
    const res = await request(`/api/booking/${home.restaurant.slug}/slots?date=${date}&partySize=${partySize}`);
    if (res.status !== 200) continue;
    for (const slot of res.json<PageSlots>().slots) {
      if (slot.available && out.length < count) out.push({ date, time: slot.time, request: slot.requestMode });
    }
  }
  return out;
}

function expectError(res: TestResponse, status: number, code: string): ApiError {
  expect(res.status, res.body).toBe(status);
  expect(res.headers["content-type"]).toContain("application/json");
  const body = res.json<ApiError>();
  expect(body.code).toBe(code);
  expect(typeof body.error).toBe("string");
  expect(body.error.length).toBeGreaterThan(5);
  return body;
}

describe("opening hours", () => {
  it("a shift that ends after midnight is shown with the time a clock shows", async () => {
    await db
      .update(schema.shifts)
      .set({ startTime: "17:00", endTime: "25:00" })
      .where(eq(schema.shifts.id, home.shifts[4].id));
    await db.insert(schema.shifts).values({
      restaurantId: home.restaurant.id,
      dayOfWeek: 5,
      name: "Abend",
      startTime: "23:00",
      endTime: "26:30",
    });
    const res = await apiKeyRequest(key, `${base()}/info`);
    expect(res.status).toBe(200);
    const { hours } = res.json<{ hours: Record<string, string> }>();
    expect(hours.friday).toBe("17:00–01:00");
    expect(hours.saturday).toBe("11:00–22:00, 23:00–02:30");
    expect(hours.monday).toBe("11:00–22:00");
    expect(JSON.stringify(hours)).not.toMatch(/2[4-9]:\d\d/);

    await db.update(schema.shifts).set({ startTime: "11:00", endTime: "22:00" }).where(eq(schema.shifts.id, home.shifts[4].id));
    await db.delete(schema.shifts).where(eq(schema.shifts.name, "Abend"));
  });
});

describe("free times", () => {
  it("are the booking page's, also for a party that is taken as a request at several tables", async () => {
    for (const partySize of [2, 4, 5, 6, 8, 10]) {
      const res = await availability(`count=10&partySize=${partySize}`);
      expect(res.status, res.body).toBe(200);
      const body = res.json<Availability>();
      expect(body).toMatchObject({ bookingOpen: true, partySize, count: 10 });
      const page = await pageTimes(partySize, 10);
      expect(page.length, `party of ${partySize}`).toBe(10);
      expect(
        body.slots.map(({ date, time, request }) => ({ date, time, request })),
        `party of ${partySize}`,
      ).toEqual(page);
      // Above four guests the booking is a request, and the answer says so.
      expect(body.slots.every((s) => s.request === partySize > 4), `party of ${partySize}`).toBe(true);
    }
  });

  it("a party of eight is offered only while the free tables together seat it", async () => {
    // No single table seats eight; the three together seat twelve.
    const before = (await availability("count=1&partySize=8")).json<Availability>().slots[0];
    expect(before).toMatchObject({ request: true });
    // The table for six is taken at that time: six seats are left.
    const [guest] = await db
      .insert(schema.guests)
      .values({ restaurantId: home.restaurant.id, firstName: "Greta", lastName: "Gast", email: "greta@platzeo-test.example" })
      .returning();
    const [taken] = await db
      .insert(schema.reservations)
      .values({
        restaurantId: home.restaurant.id,
        guestId: guest.id,
        tableId: home.tables[2].id,
        date: before.date,
        time: before.time,
        partySize: 6,
        durationMinutes: 90,
        status: "confirmed",
        source: "phone",
      })
      .returning();
    const after = (await availability("count=10&partySize=8")).json<Availability>().slots;
    expect(after.some((s) => s.date === before.date && s.time === before.time)).toBe(false);
    expect(after.map(({ date, time }) => ({ date, time }))).toEqual(
      (await pageTimes(8, 10)).map(({ date, time }) => ({ date, time })),
    );
    // Six still fit there (two plus four), and that is what maxGuests says.
    const six = (await availability("count=10&partySize=6")).json<Availability>().slots;
    expect(six.find((s) => s.date === before.date && s.time === before.time)).toMatchObject({ maxGuests: 6 });
    await db.delete(schema.reservations).where(eq(schema.reservations.id, taken.id));
  });

  it("maxGuests is one value per time, whatever party size was asked for", async () => {
    const forTwo = (await availability("count=10&partySize=2")).json<Availability>().slots;
    const forFour = (await availability("count=10&partySize=4")).json<Availability>().slots;
    expect(forTwo).toEqual(forFour);
    // Nothing is booked: the largest party the page takes is its maximum.
    expect(forTwo.every((s) => s.maxGuests === 10)).toBe(true);

    // Without request mode the largest single table is the limit.
    await set({ requestModeAbovePartySize: null });
    const plain = (await availability("count=3&partySize=2")).json<Availability>().slots;
    expect(plain.every((s) => s.maxGuests === 6 && s.request === false)).toBe(true);
    expect((await availability("count=3&partySize=8")).json<Availability>()).toMatchObject({ slots: [], bookingOpen: true });
    await set({ requestModeAbovePartySize: 4 });
  });

  it("a restaurant that confirms every booking by hand marks every time as a request", async () => {
    await set({ confirmationMode: "request" });
    const slots = (await availability("count=3&partySize=2")).json<Availability>().slots;
    expect(slots).toHaveLength(3);
    expect(slots.every((s) => s.request)).toBe(true);
    // The booking page is told the same, so its button says "Anfrage senden" (V2A-207).
    const page = await pageTimes(2, 3);
    expect(page).toHaveLength(3);
    expect(page.every((s) => s.request)).toBe(true);
    await set({ confirmationMode: "instant" });
    expect((await pageTimes(2, 3)).every((s) => !s.request)).toBe(true);
  });

  it("without parameters the answer is for three times and two guests, and says so", async () => {
    const body = (await availability()).json<Availability>();
    expect(body).toMatchObject({ partySize: 2, count: 3, bookingOpen: true });
    expect(body.slots).toHaveLength(3);
    expect(body.slots[0].time).toMatch(/^\d\d:\d\d$/);
  });
});

describe("parameters", () => {
  it("a value outside the documented range is refused, never replaced by another one", async () => {
    for (const query of ["count=0", "count=11", "count=abc", "count=", "count=1.5", "count=-1", "count=2&count=3"]) {
      expect(expectError(await availability(query), 400, "INVALID_PARAMETER"), query).toMatchObject({
        parameter: "count",
        min: 1,
        max: 10,
      });
    }
    for (const query of ["partySize=0", "partySize=abc", "partySize=", "partySize=2e1", "partySize=99999999"]) {
      expect(expectError(await availability(query), 400, "INVALID_PARAMETER"), query).toMatchObject({
        parameter: "partySize",
      });
    }
    for (const size of [11, 999]) {
      expect(expectError(await availability(`partySize=${size}`), 400, "PARTY_SIZE_TOO_LARGE")).toMatchObject({
        max: 10,
        parameter: "partySize",
      });
    }
    // The booking page refuses the same size.
    expect((await request(`/api/booking/${home.restaurant.slug}/slots?date=${todayStr()}&partySize=11`)).status).toBe(400);

    for (const query of ["date=2026-12-24", "count=3&party_size=4", "partysize=4"]) {
      const body = expectError(await availability(query), 400, "UNKNOWN_PARAMETER");
      expect(body.parameter, query).toBe(query.split("&").pop()!.split("=")[0]);
    }
    expect((await availability("count=10&partySize=10")).status).toBe(200);
    expect((await availability("count=1&partySize=1")).status).toBe(200);
  });
});

describe("errors and headers", () => {
  it("every error is JSON with a German sentence and a code", async () => {
    expectError(await apiKeyRequest(key, "/api/v1/restaurant/gibt-es-nicht/info"), 404, "NOT_FOUND");
    expectError(await apiKeyRequest(key, "/api/v1/restaurant/gibt-es-nicht/availability"), 404, "NOT_FOUND");
    expectError(await apiKeyRequest(key, "/api/v1/reservations"), 404, "NOT_FOUND");
    expectError(await apiKeyRequest(key, "/api/v1"), 404, "NOT_FOUND");
    expectError(await request("/api/v1/restaurants/etwas"), 404, "NOT_FOUND");
    expectError(await request("/api/v1/restaurants"), 401, "UNAUTHENTICATED");
    const narrow = await createApiKey(home.owner.user.id, home.restaurant.id, ["api.restaurants.read"]);
    expect(expectError(await apiKeyRequest(narrow, `${base()}/availability`), 403, "FORBIDDEN").permission).toBe(
      "api.availability.read",
    );

    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const res = await apiKeyRequest(key, "/api/v1/restaurants", { method });
      expectError(res, 405, "METHOD_NOT_ALLOWED");
      expect(res.headers.allow, method).toBe("GET, HEAD");
    }
  });

  it("a slug with a NUL byte or a broken escape is a 400 or 404, never a 500", async () => {
    for (const path of [
      "/api/v1/restaurant/a%00b/info",
      "/api/v1/restaurant/a%00b/availability",
      "/api/v1/restaurant/%E0%A4%A/info",
    ]) {
      const res = await apiKeyRequest(key, path);
      expect([400, 404], `${path} -> ${res.status}`).toContain(res.status);
    }
    const long = await apiKeyRequest(key, `/api/v1/restaurant/${"a".repeat(300)}/info`);
    expectError(long, 404, "NOT_FOUND");
  });

  it("the 101st request in a minute is told in German when to come back", async () => {
    const limited = await createApiKey(home.owner.user.id, home.restaurant.id);
    let last: TestResponse | null = null;
    for (let i = 0; i < 101; i++) last = await apiKeyRequest(limited, "/api/v1/restaurants");
    const body = expectError(last!, 429, "RATE_LIMITED");
    expect(body.error).toMatch(/Zu viele Anfragen/);
    expect(Number(last!.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("machine answers set no login cookies and are never stored on the way", async () => {
    const device = await pairDevice(home.owner.user.id, home.restaurant.id);
    const answers: [string, TestResponse][] = [
      ["v1 restaurants", await apiKeyRequest(key, "/api/v1/restaurants")],
      ["v1 info", await apiKeyRequest(key, `${base()}/info`)],
      ["v1 availability", await availability()],
      ["v1 without a key", await request("/api/v1/restaurants")],
      ["v1 unknown endpoint", await request("/api/v1/nichts")],
      ["token endpoint", await request("/api/oauth/token", { method: "POST", form: { grant_type: "refresh_token" } })],
      ["revoke endpoint", await request("/api/oauth/revoke", { method: "POST" })],
      ["cron without a secret", await request("/api/cron/reminders")],
      [
        "a device reading the day",
        await request(`/api/admin/reservations?date=${todayStr()}`, { bearer: device.token }),
      ],
      ["a device with a wrong token", await request("/api/admin/reservations", { bearer: "plz_staff_falsch" })],
    ];
    for (const [name, res] of answers) {
      expect(res.setCookies, name).toEqual([]);
      expect(res.headers["cache-control"], name).toContain("no-store");
    }
    expect((await request("/api/health")).setCookies).toEqual([]);
  });
});
