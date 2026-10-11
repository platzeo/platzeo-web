// G-27: a guest who sends the same booking twice (a double click, a reload
// after a slow answer, the back button) got two reservations. An exact
// repeat (same restaurant, same address ignoring case, same day, time and
// party size, while the first is still active) now creates nothing. The
// answer looks like a first booking's in status, body and timing, so it
// tells nobody whether an address has a booking; the address hears again
// what stands, at most once an hour.
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr } from "@/lib/dates";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createBookableRestaurant } from "../helpers/fixtures";
import { request, requestUrl, type TestResponse } from "../helpers/http";
import { mailLink, mailsTo, toTestUrl, waitForMail } from "../helpers/mailpit";

const DATE = addDaysStr(todayStr(), 3);
let ipCounter = 0;
// The route allows ten bookings a minute per address; every call gets its own.
const nextIp = () => `198.51.100.${(ipCounter++ % 200) + 1}`;

function guest(overrides: Record<string, unknown> = {}) {
  return {
    date: DATE,
    time: "18:00",
    partySize: 2,
    firstName: "Jonas",
    lastName: "Becker",
    email: uniqueEmail("repeat"),
    ...overrides,
  };
}

async function timed(slug: string, body: Record<string, unknown>): Promise<{ res: TestResponse; took: number }> {
  const started = Date.now();
  const res = await request(`/api/booking/${slug}/reserve`, { json: body, ip: nextIp() });
  return { res, took: Date.now() - started };
}

async function reservationsOf(restaurantId: string, email: string) {
  return db
    .select({ reservation: schema.reservations })
    .from(schema.reservations)
    .innerJoin(schema.guests, eq(schema.guests.id, schema.reservations.guestId))
    .where(and(eq(schema.reservations.restaurantId, restaurantId), eq(schema.guests.email, email)));
}

const shape = (res: TestResponse) => ({
  status: res.status,
  keys: Object.keys(res.json<Record<string, unknown>>()).sort(),
  guestKeys: Object.keys(res.json<{ guest: Record<string, unknown> }>().guest).sort(),
  headers: Object.keys(res.headers)
    .filter((h) => h !== "date" && h !== "content-length")
    .sort(),
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 1500));

beforeAll(async () => {
  await resetDb();
}, 120_000);

describe("an exact repeat of a booking", () => {
  it("creates no second reservation and answers like a first booking", async () => {
    const { restaurant } = await createBookableRestaurant();
    const slug = restaurant.slug;
    const body = guest();

    const first = await timed(slug, body);
    expect(first.res.status, first.res.body).toBe(201);
    await waitForMail({ to: body.email, subject: "Reservierung bestätigt" });

    // Another hand, another spelling of the address, other names.
    const again = await timed(slug, { ...body, email: body.email.toUpperCase(), firstName: "Jemand", lastName: "Anders" });
    expect(again.res.status, again.res.body).toBe(201);
    expect(shape(again.res)).toEqual(shape(first.res));
    expect(again.res.json()).toMatchObject({
      status: "confirmed",
      date: DATE,
      time: "18:00",
      partySize: 2,
      guest: { firstName: "Jemand", lastName: "Anders" },
    });
    expect(first.took).toBeGreaterThanOrEqual(290);
    expect(again.took).toBeGreaterThanOrEqual(290);

    const rows = await reservationsOf(restaurant.id, body.email);
    expect(rows).toHaveLength(1);
    expect(again.res.json<{ id: string }>().id).toBe(rows[0].reservation.id);

    // The address hears what stands, with a manage link that works; once an
    // hour however often it is tried.
    await settle();
    let confirmations = (await mailsTo(body.email)).filter((m) => m.subject.startsWith("Reservierung bestätigt"));
    expect(confirmations).toHaveLength(2);
    expect((await timed(slug, body)).res.status).toBe(201);
    await settle();
    confirmations = (await mailsTo(body.email)).filter((m) => m.subject.startsWith("Reservierung bestätigt"));
    expect(confirmations).toHaveLength(2);
    const link = toTestUrl(mailLink(confirmations[0], "/manage?token="));
    const token = new URL(link).searchParams.get("token")!;
    const details = await request(`/api/booking/${slug}/manage?token=${encodeURIComponent(token)}`);
    expect(details.status, details.body).toBe(200);
    expect((await requestUrl(link, { followRedirects: true })).status).toBe(200);
  });

  it("is a new booking with another party size or time, or once the first is cancelled", async () => {
    const { restaurant } = await createBookableRestaurant();
    const slug = restaurant.slug;
    const body = guest();
    expect((await timed(slug, body)).res.status).toBe(201);
    expect((await timed(slug, { ...body, partySize: 3 })).res.status).toBe(201);
    expect((await timed(slug, { ...body, time: "12:00" })).res.status).toBe(201);
    expect(await reservationsOf(restaurant.id, body.email)).toHaveLength(3);

    await db
      .update(schema.reservations)
      .set({ status: "cancelled" })
      .where(and(eq(schema.reservations.restaurantId, restaurant.id), eq(schema.reservations.partySize, 2)));
    expect((await timed(slug, body)).res.status).toBe(201);
    expect(await reservationsOf(restaurant.id, body.email)).toHaveLength(4);
  });

  it("answers with what a first request gets, whatever the restaurant did with the first", async () => {
    const { restaurant } = await createBookableRestaurant({ confirmationMode: "request" });
    const slug = restaurant.slug;
    const body = guest();
    const first = await timed(slug, body);
    expect(first.res.json()).toMatchObject({ status: "pending" });
    await waitForMail({ to: body.email, subject: "Reservierungsanfrage" });
    // Staff confirmed it; a stranger must not learn that.
    await db.update(schema.reservations).set({ status: "confirmed" }).where(eq(schema.reservations.restaurantId, restaurant.id));
    const again = await timed(slug, body);
    expect(again.res.status).toBe(201);
    expect(again.res.json()).toMatchObject({ status: "pending" });
    expect(await reservationsOf(restaurant.id, body.email)).toHaveLength(1);
    // The mail says what stands: confirmed.
    await waitForMail({ to: body.email, subject: "Reservierung bestätigt" });
  });

  it("sends a new confirmation link to an address that has not confirmed yet", async () => {
    const { restaurant } = await createBookableRestaurant({ requireEmailVerification: true });
    const slug = restaurant.slug;
    const body = guest();
    const first = await timed(slug, body);
    expect(first.res.json()).toMatchObject({ status: "pending", verificationRequired: true });
    await waitForMail({ to: body.email, subject: "Reservierung bestätigen" });
    const again = await timed(slug, body);
    expect(shape(again.res)).toEqual(shape(first.res));
    expect(await reservationsOf(restaurant.id, body.email)).toHaveLength(1);

    await settle();
    const mails = (await mailsTo(body.email)).filter((m) => m.subject.startsWith("Reservierung bestätigen"));
    expect(mails).toHaveLength(2);
    // Mailpit lists the newest first: its link confirms the booking.
    const token = new URL(toTestUrl(mailLink(mails[0], "/verify?token="))).searchParams.get("token")!;
    const confirmed = await request(`/api/booking/${slug}/verify`, { json: { token } });
    expect(confirmed.status, confirmed.body).toBe(200);
  });
});
