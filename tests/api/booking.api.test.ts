import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, dayOfWeekStr, todayStr } from "@/lib/dates";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import {
  createBookableRestaurant,
  createOwnedRestaurant,
  createRestaurant,
  type BookableRestaurant,
} from "../helpers/fixtures";
import { request, requestUrl, tenantRequest } from "../helpers/http";
import { clearInbox, mailLink, toTestUrl, waitForMail } from "../helpers/mailpit";

// A date that is always bookable: three days from today in Berlin.
const DATE = addDaysStr(todayStr(), 3);

function guest(overrides: Record<string, unknown> = {}) {
  return {
    date: DATE,
    time: "18:00",
    partySize: 2,
    firstName: "Jonas",
    lastName: "Becker",
    email: uniqueEmail("guest"),
    ...overrides,
  };
}

function reserve(slug: string, body: Record<string, unknown>) {
  return request(`/api/booking/${slug}/reserve`, { json: body });
}

/** The table a booking got; the answer to the guest does not name it. */
async function tableOf(res: { json<T>(): T }): Promise<string | null> {
  const { id } = res.json<{ id: string }>();
  const [row] = await db
    .select({ tableId: schema.reservations.tableId })
    .from(schema.reservations)
    .where(eq(schema.reservations.id, id));
  return row?.tableId ?? null;
}

beforeAll(async () => {
  await resetDb();
  await clearInbox();
});

describe("guest booking through the public API", () => {
  let home: BookableRestaurant;

  beforeAll(async () => {
    home = await createBookableRestaurant({ name: "Zum Goldenen Hirsch" });
  });

  it("offers the day and its slots", async () => {
    const slug = home.restaurant.slug;
    const slots = await request(`/api/booking/${slug}/slots?date=${DATE}&partySize=2`);
    expect(slots.status, slots.body).toBe(200);
    expect(slots.body).toContain("18:00");
  });

  it("confirms a booking, stores it and mails the guest a manage link", async () => {
    const slug = home.restaurant.slug;
    const body = guest();
    const res = await reserve(slug, body);
    expect(res.status, res.body).toBe(201);
    const created = res.json<{ id: string; status: string; date: string }>();
    expect(created).toMatchObject({ status: "confirmed", date: DATE });

    const [row] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, created.id));
    expect(row).toMatchObject({ restaurantId: home.restaurant.id, partySize: 2, source: "online", time: "18:00:00" });
    // Smallest fitting table first. The table is not part of the answer.
    expect(row.tableId).toBe(home.tables[0].id);

    const mail = await waitForMail({ to: body.email, subject: "Reservierung bestätigt" });
    expect(mail.subject).toContain("Zum Goldenen Hirsch");
    const manageUrl = toTestUrl(mailLink(mail, "/manage?token="));
    const page = await requestUrl(manageUrl, { followRedirects: true });
    expect(page.status, manageUrl).toBe(200);

    const token = new URL(manageUrl).searchParams.get("token")!;
    const details = await tenantRequest(slug, `/api/booking/${slug}/manage?token=${encodeURIComponent(token)}`);
    expect(details.status, details.body).toBe(200);
    // The first name and nothing else of the guest: a link gets passed on.
    expect(details.json<{ guest: unknown }>().guest).toEqual({ firstName: "Jonas" });
  });

  it("gives the second party at the same time the next table and refuses when none is left", async () => {
    const { restaurant, tables } = await createBookableRestaurant();
    const first = await reserve(restaurant.slug, guest({ partySize: 2 }));
    const second = await reserve(restaurant.slug, guest({ partySize: 2 }));
    const third = await reserve(restaurant.slug, guest({ partySize: 2 }));
    expect(await tableOf(first)).toBe(tables[0].id);
    expect(await tableOf(second)).toBe(tables[1].id);
    // T3 seats 4 to 6, so a party of two has nowhere left to sit.
    expect(third.status, third.body).toBe(409);
  });

  it("books concurrent requests for the last table only once", async () => {
    const { restaurant } = await createBookableRestaurant();
    const results = await Promise.all(
      Array.from({ length: 6 }, () => reserve(restaurant.slug, guest({ partySize: 5 }))),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409, 409, 409, 409, 409]);
  });

  it("explains why a request cannot be booked", async () => {
    const slug = home.restaurant.slug;
    const cases: [Record<string, unknown>, number, string][] = [
      [{ partySize: 7 }, 400, "PARTY_SIZE_TOO_LARGE"],
      [{ date: addDaysStr(todayStr(), -1) }, 400, "DATE_IN_PAST"],
      [{ date: addDaysStr(todayStr(), 61) }, 400, "TOO_FAR_AHEAD"],
      [{ time: "09:00" }, 400, "OUTSIDE_OPENING_HOURS"],
      [{ time: "18:10" }, 400, "OUTSIDE_OPENING_HOURS"],
      [{ time: "25:00" }, 400, "VALIDATION_FAILED"],
      [{ email: "keine-adresse" }, 400, "VALIDATION_FAILED"],
      [{ firstName: "" }, 400, "VALIDATION_FAILED"],
    ];
    for (const [override, status, code] of cases) {
      const res = await reserve(slug, guest(override));
      expect(res.status, JSON.stringify(override)).toBe(status);
      expect(res.json<{ code: string }>().code, JSON.stringify(override)).toBe(code);
    }
    expect((await reserve("gibt-es-nicht", guest())).status).toBe(404);
  });

  // Trial, subscription and quota close online booking through the billing
  // gate of the organisation; tests/api/billing-quota.api.test.ts covers those.
  it("refuses bookings for a switched-off booking page and a suspended restaurant", async () => {
    const paused = await createBookableRestaurant({ bookingPageActive: false });
    const suspended = await createBookableRestaurant({ status: "suspended" });
    for (const { restaurant } of [paused, suspended]) {
      const res = await reserve(restaurant.slug, guest());
      expect(res.status, restaurant.status).toBe(403);
      expect(res.json<{ code: string }>().code).toBe("BOOKING_DISABLED");
    }
  });

  it("answers in English for an English booking page", async () => {
    const { restaurant } = await createBookableRestaurant({ bookingLanguage: "en" });
    const body = guest();
    expect((await reserve(restaurant.slug, body)).status).toBe(201);
    const mail = await waitForMail({ to: body.email });
    expect(mail.subject).toContain("Reservation confirmed");
  });

  it("holds a booking as pending until the guest confirms the address, when the restaurant asks for that", async () => {
    const { restaurant } = await createBookableRestaurant({ requireEmailVerification: true });
    const body = guest();
    const res = await reserve(restaurant.slug, body);
    expect(res.status, res.body).toBe(201);
    expect(res.json()).toMatchObject({ status: "pending", verificationRequired: true });

    const mail = await waitForMail({ to: body.email, subject: "Reservierung bestätigen" });
    const verifyUrl = toTestUrl(mailLink(mail, "/verify?token="));
    const page = await requestUrl(verifyUrl, { followRedirects: true });
    expect(page.status, verifyUrl).toBe(200);
  });

  it("limits one address to ten booking attempts per minute", async () => {
    const { restaurant } = await createBookableRestaurant();
    const ip = "203.0.113.50";
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const res = await request(`/api/booking/${restaurant.slug}/reserve`, { json: guest({ time: "09:00" }), ip });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 400)).toBe(true);
    expect(statuses.slice(10)).toEqual([429, 429]);
  });

  // TT-011: "2026-11-31" passed the date pattern, was treated as 1 December
  // for the opening hours and then failed in Postgres.
  it("answers 400 to a calendar date that does not exist", async () => {
    // Day 31 of the next month that has fewer days.
    let [year, month] = todayStr().split("-").map(Number);
    do {
      month += 1;
      if (month > 12) [year, month] = [year + 1, 1];
    } while (new Date(Date.UTC(year, month, 0)).getUTCDate() === 31);
    const impossible = `${year}-${String(month).padStart(2, "0")}-31`;
    const { restaurant } = await createBookableRestaurant({ maxAdvanceDays: 120 });
    const res = await reserve(restaurant.slug, guest({ date: impossible }));
    expect(res.status, `${impossible}: ${res.body}`).toBe(400);
  });

  // TT-012: conflicts were checked against reservations of the same calendar
  // date only, so a table that was still occupied from late the evening
  // before was handed out again right after midnight.
  it("does not seat a party at a table that is still occupied from before midnight", async () => {
    const restaurant = await createRestaurant({ minAdvanceHours: 0, bufferMinutes: 0, defaultTurnoverMinutes: 120 });
    const [onlyTable] = await db
      .insert(schema.tables)
      .values({ restaurantId: restaurant.id, name: "T1", minCapacity: 1, maxCapacity: 4 })
      .returning();
    const nextDay = addDaysStr(DATE, 1);
    const weekday = (date: string) => (dayOfWeekStr(date) + 6) % 7; // schema: 0 = Monday
    await db.insert(schema.shifts).values([
      { restaurantId: restaurant.id, dayOfWeek: weekday(DATE), name: "Abend", startTime: "18:00", endTime: "26:00" },
      { restaurantId: restaurant.id, dayOfWeek: weekday(nextDay), name: "Nacht", startTime: "00:00", endTime: "03:00" },
    ]);

    const late = await reserve(restaurant.slug, guest({ time: "23:30" }));
    expect(late.status, late.body).toBe(201);
    expect(await tableOf(late)).toBe(onlyTable.id);

    // 00:30 the next day: the first party sits until 01:30.
    const afterMidnight = await reserve(restaurant.slug, guest({ date: nextDay, time: "00:30" }));
    expect(afterMidnight.status, afterMidnight.body).toBe(409);
  });
});

describe("booking page settings", () => {
  // The font name is written into a <style> element on the public booking
  // page. The settings API accepts any string for it.
  it("a font name set by a restaurant cannot inject markup into its booking page", async () => {
    const home = await createOwnedRestaurant();
    const jar = await login(home.owner.email, home.owner.password);
    const marker = "</style><script>window.__tt003=1</script>";
    // The column holds 50 characters; the payload fits.
    const saved = await request("/api/admin/restaurant", {
      method: "PUT",
      jar,
      json: { fontFamily: `x"}${marker}` },
    });
    const page = await tenantRequest(home.restaurant.slug, "/");
    expect(page.status).toBe(200);
    expect([saved.status, page.body.includes(marker)]).not.toEqual([200, true]);
  });
});
