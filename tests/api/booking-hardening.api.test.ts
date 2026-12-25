// The public booking routes after the hardening pass: what a guest may
// book, what an answer gives away, and the self-service links of every kind
// of booking. Each block names the finding it comes from
// (.full-pass/findings/hardening.md, "Second pass").
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, dayOfWeekStr, todayStr, zonedDateTime } from "@/lib/dates";
import { apiKeyRequest, login } from "../helpers/auth";
import { connectNewsletter } from "../helpers/connections";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail, uniqueId } from "../helpers/env";
import {
  createApiKey,
  createBookableRestaurant,
  createOwnedRestaurant,
  createRestaurant,
  type BookableRestaurant,
} from "../helpers/fixtures";
import { auditOf, guestMailSettled } from "../helpers/events";
import { request, requestUrl, type TestResponse } from "../helpers/http";
import { clearInbox, mailLink, mailsTo, toTestUrl, waitForMail } from "../helpers/mailpit";

// Always bookable: three days from today in Berlin.
const DATE = addDaysStr(todayStr(), 3);
const NEXT = addDaysStr(DATE, 1);
/** Schema weekday (0 = Monday) of a date. */
const weekday = (date: string) => (dayOfWeekStr(date) + 6) % 7;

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

const reserve = (slug: string, body: Record<string, unknown>, ip?: string) =>
  request(`/api/booking/${slug}/reserve`, { json: body, ip });
const code = (res: TestResponse) => res.json<{ code?: string }>().code;
const tokenOf = (url: string, param = "token") => new URL(url).searchParams.get(param)!;

async function reservationOf(restaurantId: string, email: string) {
  const [row] = await db
    .select({ reservation: schema.reservations, guest: schema.guests })
    .from(schema.reservations)
    .innerJoin(schema.guests, eq(schema.guests.id, schema.reservations.guestId))
    .where(and(eq(schema.reservations.restaurantId, restaurantId), eq(schema.guests.email, email)));
  return row;
}

/** One table for 1 to 4, open as given, two hours per visit, no buffer. */
async function oneTableRestaurant(
  shifts: { date: string; start: string; end: string }[],
  overrides: Partial<typeof schema.restaurants.$inferInsert> = {},
) {
  const restaurant = await createRestaurant({
    minAdvanceHours: 0,
    bufferMinutes: 0,
    defaultTurnoverMinutes: 120,
    maxPartySize: 8,
    ...overrides,
  });
  const [table] = await db
    .insert(schema.tables)
    .values({ restaurantId: restaurant.id, name: "T1", minCapacity: 1, maxCapacity: 4 })
    .returning();
  await db.insert(schema.shifts).values(
    shifts.map((s) => ({
      restaurantId: restaurant.id,
      dayOfWeek: weekday(s.date),
      name: "Schicht",
      startTime: s.start,
      endTime: s.end,
    })),
  );
  return { restaurant, table };
}

beforeAll(async () => {
  await resetDb();
  await clearInbox();
});

// ─── api-auth 23, G-08, TT-028 ──────────────────────────────────────

describe("what a booking gives away and what it changes", () => {
  let home: BookableRestaurant;
  beforeAll(async () => {
    home = await createBookableRestaurant({ newsletterEnabled: true });
    await connectNewsletter(home.restaurant.id);
  });

  it("answers with what the confirmation screen needs and nothing internal", async () => {
    const body = guest();
    const res = await reserve(home.restaurant.slug, body);
    expect(res.status, res.body).toBe(201);
    const answer = res.json<Record<string, unknown>>();
    expect(Object.keys(answer).sort()).toEqual(
      ["date", "durationMinutes", "guest", "id", "partySize", "status", "time"].sort(),
    );
    expect(answer).toMatchObject({ status: "confirmed", date: DATE, time: "18:00", partySize: 2 });
    for (const internal of ["restaurantId", "guestId", "tableId", "source", "createdAt"]) {
      expect(res.body).not.toContain(internal);
    }
  });

  it("does not reveal the name stored for an address, and books under the name that was typed", async () => {
    const email = uniqueEmail("stamm");
    const first = await reserve(home.restaurant.slug, guest({ email, firstName: "Erika", lastName: "Echtname", phone: "+49 30 1234567" }));
    expect(first.status, first.body).toBe(201);

    const second = await reserve(
      home.restaurant.slug,
      guest({ email, date: NEXT, firstName: "Wegwerf", lastName: "Name" }),
    );
    expect(second.status, second.body).toBe(201);
    expect(second.body).not.toContain("Erika");
    expect(second.body).not.toContain("Echtname");
    expect(second.json<{ guest: unknown }>().guest).toEqual({ firstName: "Wegwerf", lastName: "Name", email });

    const [row] = await db
      .select()
      .from(schema.guests)
      .where(and(eq(schema.guests.restaurantId, home.restaurant.id), eq(schema.guests.email, email)));
    // The reservation shows who is coming; a number that was not typed again stays.
    expect(row).toMatchObject({ firstName: "Wegwerf", lastName: "Name", phone: "+49 30 1234567" });
    // Two confirmations go to this address; the second one greets the name typed.
    let greeted = false;
    for (let i = 0; i < 40 && !greeted; i++) {
      greeted = (await mailsTo(email)).some((m) => m.html.includes("Wegwerf Name"));
      if (!greeted) await new Promise((r) => setTimeout(r, 250));
    }
    expect(greeted).toBe(true);
  });

  it("sets marketing consent for a new guest and never switches it on for a known address", async () => {
    const fresh = uniqueEmail("neu");
    expect(
      (await reserve(home.restaurant.slug, guest({ email: fresh, time: "14:00", newsletterOptIn: true }))).status,
    ).toBe(201);
    const known = uniqueEmail("alt");
    expect((await reserve(home.restaurant.slug, guest({ email: known, time: "12:00" }))).status).toBe(201);
    expect(
      (await reserve(home.restaurant.slug, guest({ email: known, date: NEXT, time: "14:00", newsletterOptIn: true })))
        .status,
    ).toBe(201);

    const consent = async (email: string) =>
      (
        await db
          .select({ marketingConsent: schema.guests.marketingConsent })
          .from(schema.guests)
          .where(and(eq(schema.guests.restaurantId, home.restaurant.id), eq(schema.guests.email, email)))
      )[0].marketingConsent;
    expect(await consent(fresh)).toBe(true);
    expect(await consent(known)).toBe(false);
    // The known guest's wish is not lost: it is on record for the restaurant (H2-03).
    const wishes = (await auditOf(home.restaurant.id, "guest.updated")).filter((e) => e.summary.includes("Newsletter"));
    expect(wishes).toHaveLength(1);
    expect(wishes[0].actorKind).toBe("guest");
  });

  // G-11, G-25
  it("names wrong fields by code, with a text in the language of the booking page", async () => {
    const english = await createBookableRestaurant({ bookingLanguage: "en" });
    const bad = { firstName: " ", lastName: "x".repeat(140), email: "nope", phone: "abc!!! keine nummer" };
    const de = await reserve(home.restaurant.slug, guest(bad));
    const en = await reserve(english.restaurant.slug, guest(bad));
    expect(de.status).toBe(400);
    expect(code(de)).toBe("VALIDATION_FAILED");
    type Answer = { errors: Record<string, string>; fieldErrors: Record<string, { code: string }> };
    expect(de.json<Answer>().fieldErrors).toMatchObject({
      firstName: { code: "REQUIRED" },
      lastName: { code: "TOO_LONG", params: { max: 100 } },
      email: { code: "INVALID_EMAIL" },
      phone: { code: "INVALID_PHONE" },
    });
    expect(de.json<Answer>().errors.lastName).toBe("Höchstens 100 Zeichen");
    expect(en.json<Answer>().errors.lastName).toBe("No more than 100 characters");
    expect(en.json<Answer>().errors.firstName).toBe("Please fill in this field");
    for (const res of [de, en]) expect(res.body).not.toMatch(/Too big|expected string|is required/);
  });
});

// ─── api-auth 25 ────────────────────────────────────────────────────

describe("the limit per restaurant", () => {
  it("is not used up by requests that book nothing", async () => {
    const { restaurant } = await createBookableRestaurant();
    // Each from its own address, as an attacker would send them.
    const junk = await Promise.all(Array.from({ length: 70 }, () => reserve(restaurant.slug, {})));
    expect(junk.every((r) => r.status === 400)).toBe(true);
    const real = await reserve(restaurant.slug, guest());
    expect(real.status, real.body).toBe(201);
  });
});

// ─── TT-011, api-auth 50 ────────────────────────────────────────────

describe("input that makes no sense", () => {
  let home: BookableRestaurant;
  beforeAll(async () => {
    home = await createBookableRestaurant({ maxAdvanceDays: 400 });
  });

  it("answers 400 to a calendar date that does not exist", async () => {
    const slug = home.restaurant.slug;
    const year = Number(todayStr().slice(0, 4)) + 1;
    for (const date of [`${year}-02-30`, `${year}-11-31`, `${year}-13-01`, `${year}-00-10`]) {
      const booked = await reserve(slug, guest({ date }));
      expect(booked.status, `${date}: ${booked.body}`).toBe(400);
      const slots = await request(`/api/booking/${slug}/slots?date=${date}&partySize=2`);
      expect(slots.status, `${date}: ${slots.body}`).toBe(400);
      expect(code(slots)).toBe("INVALID_DATE");
    }
  });

  it("answers 400 or 404 to junk in the other public routes", async () => {
    const slug = home.restaurant.slug;
    const cases: [string, number][] = [
      [`/api/booking/${slug}/slots?date=${DATE}&partySize=zwei`, 400],
      [`/api/booking/${slug}/slots?date=${DATE}&partySize=99999999999999999999`, 400],
      [`/api/booking/${slug}/availability?year=2026&month=13&partySize=2`, 400],
      [`/api/booking/${slug}/availability?year=x&month=1&partySize=2`, 400],
      [`/api/booking/${slug}/resources/abc/slots?date=${DATE}&partySize=2&durationMinutes=60`, 404],
      [`/api/booking/${slug}/resources/${uniqueId()}/slots?date=2026-11-31&partySize=2&durationMinutes=60`, 400],
      [`/api/booking/${slug}/manage?token=${"x".repeat(600)}`, 400],
      [`/api/booking/${slug}/manage?event_token=abc.def`, 404],
    ];
    for (const [path, status] of cases) {
      const res = await request(path);
      expect(res.status, `${path}: ${res.body.slice(0, 120)}`).toBe(status);
    }
    for (const body of ["null", "[]", '"text"', "{"]) {
      const res = await request(`/api/booking/${slug}/manage`, {
        method: "POST",
        body,
        headers: { "content-type": "application/json" },
      });
      expect(res.status, body).toBe(400);
      const booked = await request(`/api/booking/${slug}/reserve`, {
        method: "POST",
        body,
        headers: { "content-type": "application/json" },
      });
      expect(booked.status, body).toBe(400);
    }
  });
});

// ─── TT-012 and the shared rule for a free table ────────────────────

describe("a table across midnight", () => {
  it("is not given to a second party while the first one still sits, in either order", async () => {
    const shifts = [
      { date: DATE, start: "18:00", end: "26:00" },
      { date: NEXT, start: "00:00", end: "03:00" },
    ];
    const a = await oneTableRestaurant(shifts);
    expect((await reserve(a.restaurant.slug, guest({ time: "23:30" }))).status).toBe(201);
    // 00:30 the next day: the first party sits until 01:30.
    const slots = await request(`/api/booking/${a.restaurant.slug}/slots?date=${NEXT}&partySize=2`);
    const early = slots.json<{ slots: { time: string; available: boolean }[] }>().slots;
    expect(early.filter((s) => s.time < "01:30").every((s) => !s.available), slots.body).toBe(true);
    const after = await reserve(a.restaurant.slug, guest({ date: NEXT, time: "00:30" }));
    expect(after.status, after.body).toBe(409);

    const b = await oneTableRestaurant(shifts);
    expect((await reserve(b.restaurant.slug, guest({ date: NEXT, time: "00:30" }))).status).toBe(201);
    const late = await request(`/api/booking/${b.restaurant.slug}/slots?date=${DATE}&partySize=2`);
    const lateSlots = late.json<{ slots: { time: string; available: boolean }[] }>().slots;
    expect(lateSlots.find((s) => s.time === "23:30")?.available).toBe(false);
    expect(lateSlots.find((s) => s.time === "22:00")?.available).toBe(true);
    const before = await reserve(b.restaurant.slug, guest({ time: "23:30" }));
    expect(before.status, before.body).toBe(409);
  });

  it("is checked the same way when staff enter the reservation", async () => {
    const home = await createOwnedRestaurant({ bufferMinutes: 0 });
    const jar = await login(home.owner.email, home.owner.password);
    const table = home.tables[1];
    const entry = (date: string, time: string) =>
      request("/api/admin/reservations", {
        method: "POST",
        jar,
        json: {
          date,
          time,
          partySize: 2,
          guestFirstName: "Nora",
          guestLastName: "Nacht",
          guestEmail: uniqueEmail("nacht"),
          tableId: table.id,
          durationMinutes: 120,
          source: "phone",
          status: "confirmed",
          notifyGuest: false,
        },
      });
    const late = await entry(DATE, "23:30");
    expect(late.status, late.body).toBe(201);
    const afterMidnight = await entry(NEXT, "00:30");
    expect(afterMidnight.status, afterMidnight.body).toBe(409);
    const later = await entry(NEXT, "01:30");
    expect(later.status, later.body).toBe(201);

    const picker = await request(
      `/api/admin/tables/availability?date=${NEXT}&time=00:30&partySize=2&durationMinutes=60`,
      { jar },
    );
    expect(picker.status, picker.body).toBe(200);
    const row = picker
      .json<{ tables: { id: string; isBooked: boolean; blockedReason: string | null; bookedTime: string | null }[] }>()
      .tables.find((t) => t.id === table.id);
    expect(row).toMatchObject({ isBooked: true, blockedReason: "booked", bookedTime: "23:30" });
  });

  // lib/table-state.ts: a party that has left holds nothing.
  it("counts only reservations that still hold the table", async () => {
    const { restaurant, table } = await oneTableRestaurant([{ date: DATE, start: "11:00", end: "22:00" }]);
    const [someone] = await db
      .insert(schema.guests)
      .values({ restaurantId: restaurant.id, firstName: "Vor", lastName: "Gänger", email: uniqueEmail("vor"), phone: "" })
      .returning();
    for (const status of ["completed", "no_show", "cancelled"] as const) {
      await db.insert(schema.reservations).values({
        restaurantId: restaurant.id,
        guestId: someone.id,
        tableId: table.id,
        date: DATE,
        time: "18:00",
        partySize: 2,
        durationMinutes: 120,
        status,
        source: "phone",
      });
    }
    const res = await reserve(restaurant.slug, guest({ time: "18:30" }));
    expect(res.status, res.body).toBe(201);
    // …and a seated party does.
    await db
      .update(schema.reservations)
      .set({ status: "seated" })
      .where(and(eq(schema.reservations.restaurantId, restaurant.id), eq(schema.reservations.status, "confirmed")));
    const second = await reserve(restaurant.slug, guest({ time: "19:00" }));
    expect(second.status, second.body).toBe(409);
  });
});

// ─── G-10 ───────────────────────────────────────────────────────────

describe("a request for a party larger than any table", () => {
  it("is taken while the free tables together have the seats, and stored without a table", async () => {
    // T1 seats 2, T2 4, T3 6: twelve seats, parties up to 12, requests above 6.
    const { restaurant } = await createBookableRestaurant({ maxPartySize: 12, requestModeAbovePartySize: 6 });
    const slug = restaurant.slug;

    const slots = await request(`/api/booking/${slug}/slots?date=${DATE}&partySize=9`);
    const offered = slots.json<{ slots: { time: string; available: boolean; requestMode: boolean }[] }>().slots;
    expect(offered.find((s) => s.time === "18:00"), slots.body).toMatchObject({ available: true, requestMode: true });
    const [year, month] = DATE.split("-").map(Number);
    const days = await request(`/api/booking/${slug}/availability?year=${year}&month=${month}&partySize=9`);
    expect(days.json<{ availableDays: string[] }>().availableDays).toContain(DATE);

    const body = guest({ partySize: 9 });
    const res = await reserve(slug, body);
    expect(res.status, res.body).toBe(201);
    expect(res.json()).toMatchObject({ status: "pending", partySize: 9 });
    const stored = await reservationOf(restaurant.id, body.email);
    expect(stored.reservation).toMatchObject({ status: "pending", tableId: null, partySize: 9 });
    await waitForMail({ to: body.email, subject: "Reservierungsanfrage" });

    // Nine of twelve seats are spoken for: a second large party does not fit,
    // a table for two still does.
    const second = await reserve(slug, guest({ partySize: 8 }));
    expect(second.status, second.body).toBe(409);
    expect((await reserve(slug, guest({ partySize: 2 }))).status).toBe(201);
    // Without request mode nothing changes: no single table, no booking.
    const plain = await createBookableRestaurant({ maxPartySize: 12 });
    expect((await reserve(plain.restaurant.slug, guest({ partySize: 9 }))).status).toBe(409);
  });
});

// ─── api-auth 26, 28, 47, G-02, G-03, G-06 ──────────────────────────

describe("verification and self-service links", () => {
  it("does not bring back a reservation that staff cancelled before the guest confirmed", async () => {
    const { restaurant } = await createBookableRestaurant({ requireEmailVerification: true });
    const body = guest();
    expect((await reserve(restaurant.slug, body)).status).toBe(201);
    const mail = await waitForMail({ to: body.email, subject: "Reservierung bestätigen" });
    const token = tokenOf(toTestUrl(mailLink(mail, "/verify?token=")));

    await db
      .update(schema.reservations)
      .set({ status: "cancelled" })
      .where(eq(schema.reservations.restaurantId, restaurant.id));

    const res = await request(`/api/booking/${restaurant.slug}/verify?token=${encodeURIComponent(token)}`);
    expect(res.json()).toMatchObject({ valid: false, code: "ALREADY_CANCELLED" });
    expect((await reservationOf(restaurant.id, body.email)).reservation.status).toBe("cancelled");
    await new Promise((r) => setTimeout(r, 1500));
    await guestMailSettled();
    const subjects = (await mailsTo(body.email)).map((m) => m.subject);
    expect(subjects.some((s) => s.startsWith("Reservierung bestätigt")), subjects.join(" | ")).toBe(false);
  });

  it("confirms once, and the confirmation carries a manage link that works", async () => {
    const { restaurant } = await createBookableRestaurant({ requireEmailVerification: true });
    const slug = restaurant.slug;
    const body = guest();
    expect((await reserve(slug, body)).status).toBe(201);
    const first = await waitForMail({ to: body.email, subject: "Reservierung bestätigen" });
    const token = tokenOf(toTestUrl(mailLink(first, "/verify?token=")));

    // Opening the link only shows the booking; the click on the page (a
    // POST) confirms. Two clicks at once confirm once.
    const both = await Promise.all([
      request(`/api/booking/${slug}/verify`, { json: { token } }),
      request(`/api/booking/${slug}/verify`, { json: { token } }),
    ]);
    expect(both.map((r) => r.json<{ valid: boolean }>().valid).sort()).toEqual([false, true]);

    const confirmed = await waitForMail({ to: body.email, subject: "Reservierung bestätigt" });
    const manageUrl = toTestUrl(mailLink(confirmed, "/manage?token="));
    const details = await request(
      `/api/booking/${slug}/manage?token=${encodeURIComponent(tokenOf(manageUrl))}`,
    );
    expect(details.status, details.body).toBe(200);
    expect(details.json()).toMatchObject({
      kind: "reservation",
      canCancel: true,
      reservation: { status: "confirmed", time: "18:00" },
    });
    await guestMailSettled();
    const all = (await mailsTo(body.email)).filter((m) => m.subject.startsWith("Reservierung bestätigt –"));
    expect(all).toHaveLength(1);
  });

  it("lets a guest look at and cancel an activity booking through the link in the mail", async () => {
    const { restaurant } = await createBookableRestaurant();
    const slug = restaurant.slug;
    const [resource] = await db
      .insert(schema.resources)
      .values({
        restaurantId: restaurant.id,
        name: "Kegelbahn",
        maxPartySize: 8,
        minDurationMinutes: 60,
        maxDurationMinutes: 120,
        slotIntervalMinutes: 30,
        minAdvanceHours: 0,
        maxAdvanceDays: 60,
        bufferMinutes: 0,
        cancellationHours: 24,
      })
      .returning();
    const startsAt = zonedDateTime(DATE, "15:00");
    const book = (overrides: Record<string, unknown> = {}) =>
      request(`/api/booking/${slug}/resources/book`, {
        json: {
          resourceId: resource.id,
          startsAt: startsAt.toISOString(),
          endsAt: new Date(startsAt.getTime() + 3_600_000).toISOString(),
          partySize: 2,
          firstName: "Karl",
          lastName: "Kegler",
          email: uniqueEmail("kegel"),
          ...overrides,
        },
      });

    // api-auth 27, G-05: only what the slots route offers.
    const at = (time: string, date = DATE) => {
      const start = zonedDateTime(date, time);
      return { startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 3_600_000).toISOString() };
    };
    const night = await book(at("04:00"));
    expect([night.status, code(night)]).toEqual([400, "RESOURCE_OUTSIDE_HOURS"]);
    const offGrid = await book(at("12:07"));
    expect([offGrid.status, code(offGrid)]).toEqual([400, "RESOURCE_OUTSIDE_HOURS"]);
    const tooLong = await book(at("21:30"));
    expect([tooLong.status, code(tooLong)]).toEqual([400, "RESOURCE_OUTSIDE_HOURS"]);
    await db.insert(schema.restaurantClosures).values({
      restaurantId: restaurant.id,
      startDate: NEXT,
      endDate: NEXT,
      note: "Betriebsferien",
    });
    const closedDay = await book(at("15:00", NEXT));
    expect([closedDay.status, code(closedDay)]).toEqual([400, "RESOURCE_CLOSED"]);

    const email = uniqueEmail("kegel");
    const res = await book({ email });
    expect(res.status, res.body).toBe(201);
    const mail = await waitForMail({ to: email, subject: "Buchung bestätigt" });
    const link = toTestUrl(mailLink(mail, "/manage?resource_token="));
    const page = await requestUrl(link, { followRedirects: true });
    expect(page.status, link).toBe(200);
    const token = tokenOf(link, "resource_token");

    const details = await request(`/api/booking/${slug}/manage?resource_token=${encodeURIComponent(token)}`);
    expect(details.status, details.body).toBe(200);
    expect(details.json()).toMatchObject({
      kind: "resource",
      canCancel: true,
      booking: { resourceName: "Kegelbahn", time: "15:00", endTime: "16:00", status: "confirmed" },
      guest: { firstName: "Karl" },
    });
    // The token of one kind opens nothing of another kind.
    expect((await request(`/api/booking/${slug}/manage?token=${encodeURIComponent(token)}`)).status).toBe(404);

    const cancel = () =>
      request(`/api/booking/${slug}/manage`, { json: { token, kind: "resource", action: "cancel" } });
    const cancelled = await cancel();
    expect(cancelled.status, cancelled.body).toBe(200);
    expect(cancelled.json()).toEqual({ status: "cancelled", booking: { id: expect.any(String), status: "cancelled" }, ticket: null });
    expect(code(await cancel())).toBe("ALREADY_CANCELLED");
    await waitForMail({ to: email, subject: "Buchung storniert" });
    // The time is free again.
    expect((await book()).status).toBe(201);

    // The activity's own deadline: 24 hours before the start.
    const soon = uniqueEmail("kegel");
    expect((await book({ email: soon, ...at("17:00") })).status).toBe(201);
    await db
      .update(schema.resourceBookings)
      .set({ startsAt: new Date(Date.now() + 2 * 3_600_000), endsAt: new Date(Date.now() + 3 * 3_600_000) })
      .where(
        and(eq(schema.resourceBookings.restaurantId, restaurant.id), eq(schema.resourceBookings.status, "confirmed")),
      );
    const soonMail = await waitForMail({ to: soon, subject: "Buchung bestätigt" });
    const soonToken = tokenOf(toTestUrl(mailLink(soonMail, "/manage?resource_token=")), "resource_token");
    const late = await request(`/api/booking/${slug}/manage`, {
      json: { token: soonToken, kind: "resource", action: "cancel" },
    });
    expect([late.status, code(late)]).toEqual([400, "CANCELLATION_TOO_LATE"]);
    expect(late.json<{ params: unknown }>().params).toEqual({ hours: 24 });
  });

  it("lets a guest look at and cancel an event sign-up, and keeps sign-ups within bounds", async () => {
    const { restaurant } = await createBookableRestaurant({ maxPartySize: 6 });
    const slug = restaurant.slug;
    const [event] = await db
      .insert(schema.events)
      .values({
        restaurantId: restaurant.id,
        title: "Weinabend",
        slug: "weinabend",
        startsAt: zonedDateTime(DATE, "19:00"),
        endsAt: zonedDateTime(DATE, "22:00"),
        published: true,
        signupEnabled: true,
        signupCapacity: 10,
        signupPriceCents: 4900,
      })
      .returning();
    const signup = (overrides: Record<string, unknown> = {}) =>
      request(`/api/booking/${slug}/events/weinabend/signup`, {
        json: { firstName: "Vera", lastName: "Wein", email: uniqueEmail("wein"), partySize: 2, ...overrides },
      });
    const seats = async () =>
      (await db.select().from(schema.eventSignups).where(eq(schema.eventSignups.eventId, event.id)))
        .filter((s) => s.status !== "cancelled")
        .reduce((n, s) => n + s.partySize, 0);

    // api-auth 27: one sign-up is one party of the size the restaurant takes.
    const huge = await signup({ partySize: 50 });
    expect([huge.status, code(huge)]).toEqual([400, "PARTY_SIZE_TOO_LARGE"]);
    const spaces = await signup({ firstName: " " });
    expect([spaces.status, code(spaces)]).toEqual([400, "VALIDATION_FAILED"]);

    const email = uniqueEmail("wein");
    const firstAt = Date.now();
    const first = await signup({ email });
    const firstTook = Date.now() - firstAt;
    expect(first.status, first.body).toBe(200);
    // The same address again: answered like the first, nothing added.
    const againAt = Date.now();
    const again = await signup({ email, partySize: 4, firstName: "Jemand", lastName: "Anders" });
    const againTook = Date.now() - againAt;
    expect(again.status, again.body).toBe(200);
    expect(again.body).not.toContain("Vera");
    expect(await seats()).toBe(2);
    // S2CD-1: nothing in the answer tells the repeat from a first sign-up.
    // It used to say `id: null`; both carry a uuid now, the same fields and
    // the same headers, and neither comes back before the route's floor.
    type Answer = { success: boolean; signup: Record<string, unknown> };
    const shape = (res: typeof first) => ({
      keys: Object.keys(res.json<Answer>().signup),
      id: /^[0-9a-f-]{36}$/.test(String(res.json<Answer>().signup.id)),
      headers: Object.keys(res.headers).filter((h) => h !== "date").sort(),
    });
    expect(shape(again)).toEqual(shape(first));
    expect(shape(again).id).toBe(true);
    expect(again.json<Answer>().signup).toMatchObject({ firstName: "Jemand", lastName: "Anders", partySize: 4, status: "confirmed" });
    expect(firstTook).toBeGreaterThanOrEqual(240);
    expect(againTook).toBeGreaterThanOrEqual(240);
    // S2GU-02: the answer cannot say so, the mail does: the first sign-up
    // stands with its two persons. One such mail, however often it is tried.
    const told = await waitForMail({ to: email, subject: "Sie sind bereits angemeldet" });
    expect(told.html).toMatch(/gilt unver(ä|&auml;)ndert weiter/);
    expect(told.html).toMatch(/Personen[\s\S]{0,200}>\s*2\s*</);
    expect((await signup({ email, partySize: 3 })).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await guestMailSettled();
    expect((await mailsTo(email)).filter((m) => m.subject.startsWith("Sie sind bereits angemeldet"))).toHaveLength(1);
    expect(await seats()).toBe(2);

    // G-38: eight seats are left; a party of six fits, the next one does not.
    expect((await signup({ partySize: 6 })).status).toBe(200);
    const tooMany = await signup({ partySize: 3 });
    expect([tooMany.status, code(tooMany)]).toEqual([409, "EVENT_NOT_ENOUGH_SEATS"]);
    expect(tooMany.json<{ params: unknown }>().params).toEqual({ seats: 2 });
    // S2CD-1: an address that is on the list is told what a stranger is
    // told, also when the event has no room (it used to get a 200 there).
    const listed = await signup({ email, partySize: 3 });
    expect([listed.status, listed.body]).toEqual([409, tooMany.body]);
    expect((await signup({ email, partySize: 2 })).status).toBe(200);
    expect(await seats()).toBe(8);

    const mail = await waitForMail({ to: email, subject: "Anmeldung bestätigt" });
    expect(mail.html).toContain("49,00");
    const link = toTestUrl(mailLink(mail, "/manage?event_token="));
    expect((await requestUrl(link, { followRedirects: true })).status).toBe(200);
    const token = tokenOf(link, "event_token");
    const details = await request(`/api/booking/${slug}/manage?event_token=${encodeURIComponent(token)}`);
    expect(details.status, details.body).toBe(200);
    expect(details.json()).toMatchObject({
      kind: "event",
      canCancel: true,
      signup: { eventTitle: "Weinabend", time: "19:00", partySize: 2, status: "confirmed" },
    });

    // A token cannot be made up for another sign-up.
    const [other] = await db
      .select()
      .from(schema.eventSignups)
      .where(and(eq(schema.eventSignups.eventId, event.id), eq(schema.eventSignups.partySize, 6)));
    const forged = `${other.id}.${token.split(".")[1]}`;
    expect((await request(`/api/booking/${slug}/manage?event_token=${encodeURIComponent(forged)}`)).status).toBe(404);
    // …and it only works under the restaurant it belongs to.
    const elsewhere = await createBookableRestaurant();
    expect(
      (await request(`/api/booking/${elsewhere.restaurant.slug}/manage?event_token=${encodeURIComponent(token)}`)).status,
    ).toBe(404);

    const cancelled = await request(`/api/booking/${slug}/manage`, { json: { token, kind: "event", action: "cancel" } });
    expect(cancelled.status, cancelled.body).toBe(200);
    expect(await seats()).toBe(6);
    await waitForMail({ to: email, subject: "Anmeldung storniert" });
    // The address can sign up again afterwards.
    expect((await signup({ email })).status).toBe(200);
    expect(await seats()).toBe(8);
  });

  // api-auth 47
  it("stops cancelling at the start of the visit and stops showing the booking two days after it", async () => {
    const { restaurant } = await createBookableRestaurant();
    const slug = restaurant.slug;
    const body = guest();
    expect((await reserve(slug, body)).status).toBe(201);
    const mail = await waitForMail({ to: body.email, subject: "Reservierung bestätigt" });
    const token = tokenOf(toTestUrl(mailLink(mail, "/manage?token=")));
    const open = () => request(`/api/booking/${slug}/manage?token=${encodeURIComponent(token)}`);
    const cancel = () => request(`/api/booking/${slug}/manage`, { json: { token, action: "cancel" } });
    const moveTo = (date: string, time = "18:00") =>
      db.update(schema.reservations).set({ date, time }).where(eq(schema.reservations.restaurantId, restaurant.id));

    expect((await open()).json()).toMatchObject({ canCancel: true });

    // Today, started a minute after midnight: over, but still to be seen.
    await moveTo(todayStr(), "00:01");
    const started = await open();
    expect(started.status, started.body).toBe(200);
    expect(started.json()).toMatchObject({ canCancel: false, reservation: { status: "confirmed" } });
    const refused = await cancel();
    expect([refused.status, code(refused)]).toEqual([400, "CANCELLATION_TOO_LATE"]);
    expect((await reservationOf(restaurant.id, body.email)).reservation.status).toBe("confirmed");

    await moveTo(addDaysStr(todayStr(), -2));
    expect((await open()).status).toBe(200);
    await moveTo(addDaysStr(todayStr(), -3));
    const old = await open();
    expect([old.status, code(old)]).toEqual([410, "TOKEN_EXPIRED"]);
    expect(old.body).not.toContain(body.email);
    expect((await cancel()).status).toBe(410);
  });

  it("answers a cancellation with the new status and not with the row", async () => {
    const { restaurant } = await createBookableRestaurant();
    const body = guest();
    expect((await reserve(restaurant.slug, body)).status).toBe(201);
    const mail = await waitForMail({ to: body.email, subject: "Reservierung bestätigt" });
    const token = tokenOf(toTestUrl(mailLink(mail, "/manage?token=")));
    const res = await request(`/api/booking/${restaurant.slug}/manage`, { json: { token, action: "cancel" } });
    expect(res.status, res.body).toBe(200);
    expect(res.json()).toEqual({ status: "cancelled", reservation: { id: expect.any(String), status: "cancelled" }, payment: null });
    const cancelMail = await waitForMail({ to: body.email, subject: "Reservierung storniert" });
    // G-14: "18:00 Uhr", not "18:00:00 Uhr".
    expect(cancelMail.html).toContain("18:00 Uhr");
    expect(cancelMail.html).not.toContain("18:00:00");
  });
});

// ─── api-auth 49, G-15 ──────────────────────────────────────────────

describe("a restaurant that is not live", () => {
  it("offers nothing while it is in setup", async () => {
    const { restaurant } = await createBookableRestaurant({ status: "setup" });
    const slug = restaurant.slug;
    await db.insert(schema.events).values({
      restaurantId: restaurant.id,
      title: "Eröffnung",
      slug: "eroeffnung",
      startsAt: zonedDateTime(DATE, "19:00"),
      endsAt: zonedDateTime(DATE, "22:00"),
      published: true,
      signupEnabled: true,
    });

    const info = await request(`/api/booking/${slug}`);
    expect(info.status).toBe(200);
    expect(info.json()).toMatchObject({ bookingOpen: false, extrasBookingOpen: false, bookingPageActive: false });
    const slots = await request(`/api/booking/${slug}/slots?date=${DATE}&partySize=2`);
    expect(slots.json()).toMatchObject({ slots: [], bookingOpen: false });
    const [year, month] = DATE.split("-").map(Number);
    const days = await request(`/api/booking/${slug}/availability?year=${year}&month=${month}&partySize=2`);
    expect(days.json()).toMatchObject({ availableDays: [], bookingOpen: false });
    const booked = await reserve(slug, guest());
    expect([booked.status, code(booked)]).toEqual([403, "BOOKING_DISABLED"]);
    expect((await request(`/api/booking/${slug}/events`)).json()).toEqual({ events: [], bookingOpen: false });
    expect((await request(`/api/booking/${slug}/resources`)).json()).toMatchObject({ resources: [], bookingOpen: false });
    const signup = await request(`/api/booking/${slug}/events/eroeffnung/signup`, {
      json: { firstName: "A", lastName: "B", email: uniqueEmail("x") },
    });
    expect([signup.status, code(signup)]).toEqual([403, "BOOKING_DISABLED"]);
  });

  // The events of a locked restaurant stay listed with sign-up closed; that
  // is covered in tests/api/billing-quota.api.test.ts.

  // TT-028, G-30
  it("hands out opening hours without the rows behind them", async () => {
    const { restaurant } = await createBookableRestaurant({ email: "kontakt@intern.example" });
    const info = await request(`/api/booking/${restaurant.slug}`);
    type Info = { openingHours: Record<string, { open: boolean; shifts: Record<string, unknown>[] }> };
    const monday = info.json<Info>().openingHours.monday;
    expect(monday.open).toBe(true);
    expect(Object.keys(monday.shifts[0]).sort()).toEqual(["dayOfWeek", "endTime", "name", "startTime"]);
    expect(info.body).not.toContain("kontakt@intern.example");
    expect(info.body).not.toContain("capacity");
  });
});

// ─── api-auth 32, billing-build ─────────────────────────────────────

describe("/api/v1 availability", () => {
  it("lists what the booking page offers and nothing while booking is closed", async () => {
    const home = await createOwnedRestaurant({ minAdvanceHours: 0 });
    const key = await createApiKey(home.owner.user.id, home.restaurant.id);
    const slug = home.restaurant.slug;
    type Slots = { slots: { date: string; time: string; maxGuests: number }[]; bookingOpen: boolean };
    const v1 = async (query = "count=10") =>
      (await apiKeyRequest(key, `/api/v1/restaurant/${slug}/availability?${query}`)).json<Slots>();
    const set = (values: Partial<typeof schema.restaurants.$inferInsert>) =>
      db.update(schema.restaurants).set(values).where(eq(schema.restaurants.id, home.restaurant.id));

    const open = await v1();
    expect(open.bookingOpen).toBe(true);
    expect(open.slots.length).toBe(10);
    // Every slot is one the booking page offers on that day.
    const first = open.slots[0];
    const page = await request(`/api/booking/${slug}/slots?date=${first.date}&partySize=2`);
    const offered = page.json<{ slots: { time: string; available: boolean }[] }>().slots;
    expect(offered.find((s) => s.time === first.time)?.available).toBe(true);
    expect(first.date >= todayStr()).toBe(true);
    // The largest party the page takes at that time: six, at T3 (MA-08).
    expect(first.maxGuests).toBe(6);

    await set({ minAdvanceHours: 30 });
    const lead = await v1("count=1");
    expect(zonedDateTime(lead.slots[0].date, lead.slots[0].time).getTime()).toBeGreaterThanOrEqual(
      Date.now() + 30 * 3_600_000 - 60_000,
    );
    await set({ minAdvanceHours: 0 });

    for (const closed of [{ bookingPageActive: false }, { status: "setup" as const }, { status: "suspended" as const }]) {
      await set(closed);
      const res = await apiKeyRequest(key, `/api/v1/restaurant/${slug}/availability?count=10`);
      // A locked restaurant's key may be refused altogether; it must not list slots.
      if (res.status === 200) expect(res.json<Slots>(), JSON.stringify(closed)).toMatchObject({ slots: [], bookingOpen: false });
      else expect([401, 403]).toContain(res.status);
      await set({ bookingPageActive: true, status: "active" });
    }

    // A whole-house event blocks the days it covers.
    await db.insert(schema.events).values({
      restaurantId: home.restaurant.id,
      title: "Geschlossene Gesellschaft",
      slug: "gg",
      startsAt: new Date(Date.now() - 3_600_000),
      endsAt: new Date(Date.now() + 9 * 86_400_000),
      published: true,
      blockEnabled: true,
      blockWholeHouse: true,
    });
    expect((await v1()).slots).toEqual([]);
  });
});

// ─── api-auth 33 ────────────────────────────────────────────────────

describe("the tracking endpoint", () => {
  it("stores a small event and refuses a large or nested one", async () => {
    const { restaurant } = await createBookableRestaurant();
    const track = (meta: unknown, extra: Record<string, unknown> = {}) =>
      request(`/api/booking/${restaurant.slug}/track`, {
        json: { sessionId: `s_${uniqueId().replace(/-/g, "")}`.slice(0, 40), event: "view", meta, ...extra },
      });
    expect((await track({ status: "confirmed", newsletterOptIn: true })).status).toBe(202);
    expect((await track({ blob: "x".repeat(200_000) })).status).toBe(413);
    expect((await track({ nested: { a: { b: 1 } } })).status).toBe(400);
    expect((await track(Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`k${i}`, i])))).status).toBe(400);
    expect((await track({}, { date: "2026-11-31" })).status).toBe(400);
    const stored = await db
      .select({ meta: schema.bookingEvents.meta })
      .from(schema.bookingEvents)
      .where(eq(schema.bookingEvents.restaurantId, restaurant.id));
    expect(stored).toHaveLength(1);
    expect(JSON.stringify(stored[0].meta).length).toBeLessThan(2000);
    // Junk does not use up the restaurant's allowance.
    const junk = await Promise.all(
      Array.from({ length: 30 }, () =>
        request(`/api/booking/${restaurant.slug}/track`, { json: { event: "nope" } }),
      ),
    );
    expect(junk.every((r) => r.status === 400)).toBe(true);
  });
});

// G-18, G-31: checked on the mail a guest gets most often.
describe("the confirmation mail", () => {
  it("fits a phone, links the phone number without spaces and names the city once", async () => {
    const { restaurant } = await createBookableRestaurant({
      address: "Mühlgasse 12, 60311 Frankfurt am Main",
      city: "Frankfurt am Main",
      phone: "+49 69 1234560",
    });
    const body = guest();
    expect((await reserve(restaurant.slug, body)).status).toBe(201);
    const mail = await waitForMail({ to: body.email, subject: "Reservierung bestätigt" });
    expect(mail.html).not.toMatch(/width="600"(?![^>]*role="presentation"><tr><td><!\[endif\])/);
    expect(mail.html).toContain("max-width:576px");
    expect(mail.html).toContain('href="tel:+49691234560"');
    expect(mail.html).not.toContain("Frankfurt am Main, Frankfurt am Main");
    expect(mail.html).not.toContain("text-transform:uppercase");
  });
});
