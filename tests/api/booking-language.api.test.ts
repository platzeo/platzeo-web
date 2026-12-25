/**
 * The public booking routes answer in the language the caller asks for
 * (WP-S2): `?lang=de|en` sets the language of their error sentences, and
 * without it they keep answering in the restaurant's booking language. Also
 * the words of `/api/v1/restaurant/<slug>/info` (WP-S4): a closed day is
 * "Geschlossen" or "Closed", a kitchen "Italienisch" or "Italian".
 */
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { apiKeyRequest } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { createApiKey, createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type TestResponse } from "../helpers/http";
import { bookingErrorMessage, type BookingErrorCode } from "@/lib/booking-errors";
import { addDaysStr, todayStr } from "@/lib/dates";

let german: OwnedRestaurant;
let english: OwnedRestaurant;
let germanKey: string;
let englishKey: string;

beforeAll(async () => {
  await resetDb();
  german = await createOwnedRestaurant({ name: "Zur Sprache" });
  english = await createOwnedRestaurant({ name: "The Tongue", bookingLanguage: "en" });
  germanKey = await createApiKey(german.owner.user.id, german.restaurant.id);
  englishKey = await createApiKey(english.owner.user.id, english.restaurant.id);
  // Sunday has no active shift in both: a closed day in the opening hours.
  for (const r of [german, english]) {
    await db.update(schema.shifts).set({ isActive: false }).where(eq(schema.shifts.id, r.shifts[6].id));
  }
}, 120_000);

function expectSentence(res: TestResponse, status: number, code: BookingErrorCode, lang: "de" | "en", params?: Record<string, number>) {
  expect(res.status, res.body).toBe(status);
  const body = res.json<{ error: string; code: string }>();
  expect(body.code).toBe(code);
  expect(body.error).toBe(bookingErrorMessage(code, lang, params));
}

const past = () => addDaysStr(todayStr(), -2);
/** Three days ahead, or four when that is the closed Sunday. */
const openDay = () => {
  const day = addDaysStr(todayStr(), 3);
  return new Date(`${day}T12:00:00Z`).getUTCDay() === 0 ? addDaysStr(day, 1) : day;
};

describe("public booking routes", () => {
  it("answer in the restaurant's language without lang, as before", async () => {
    expectSentence(await request(`/api/booking/${german.restaurant.slug}/slots?date=${past()}&partySize=2`), 400, "DATE_IN_PAST", "de");
    expectSentence(await request(`/api/booking/${english.restaurant.slug}/slots?date=${past()}&partySize=2`), 400, "DATE_IN_PAST", "en");
  });

  it("answer in the language asked for, either way round", async () => {
    expectSentence(await request(`/api/booking/${german.restaurant.slug}/slots?date=${past()}&partySize=2&lang=en`), 400, "DATE_IN_PAST", "en");
    expectSentence(await request(`/api/booking/${english.restaurant.slug}/slots?date=${past()}&partySize=2&lang=de`), 400, "DATE_IN_PAST", "de");
    expectSentence(await request(`/api/booking/${german.restaurant.slug}/availability?year=2026&month=10&partySize=99&lang=EN`), 400, "PARTY_SIZE_TOO_LARGE", "en", { max: 6 });
  });

  it("use it before the restaurant is known", async () => {
    expectSentence(await request(`/api/booking/${german.restaurant.slug}/availability?lang=en`), 400, "MISSING_PARAMETERS", "en");
    expectSentence(await request(`/api/booking/gibt-es-nicht/slots?date=${addDaysStr(todayStr(), 2)}&partySize=2&lang=en`), 404, "RESTAURANT_NOT_FOUND", "en");
    expectSentence(await request(`/api/booking/gibt-es-nicht?lang=en`), 404, "RESTAURANT_NOT_FOUND", "en");
    expectSentence(await request(`/api/booking/gibt-es-nicht`), 404, "RESTAURANT_NOT_FOUND", "de");
    expectSentence(await request(`/api/booking/${german.restaurant.slug}/manage?token=${"x".repeat(43)}&lang=en`), 404, "TOKEN_INVALID", "en");
    expectSentence(await request(`/api/booking/${german.restaurant.slug}/manage?token=${"x".repeat(43)}`), 404, "TOKEN_INVALID", "de");
  });

  it("take it on a booking, also for the mail, when the form does not send its own", async () => {
    const res = await request(`/api/booking/${german.restaurant.slug}/reserve?lang=en`, { json: { date: openDay() } });
    expect(res.status, res.body).toBe(400);
    expect(res.json<{ code: string; error: string }>()).toMatchObject({ code: "VALIDATION_FAILED", error: bookingErrorMessage("VALIDATION_FAILED", "en") });

    const booked = await request(`/api/booking/${german.restaurant.slug}/reserve?lang=en`, {
      json: {
        date: openDay(),
        time: "18:00",
        partySize: 2,
        firstName: "Erika",
        lastName: "Mustermann",
        email: `booking-language-${Date.now()}@platzeo-test.example`,
      },
    });
    expect(booked.status, booked.body).toBe(201);
    const [row] = await db
      .select({ lang: schema.reservations.lang })
      .from(schema.reservations)
      .where(eq(schema.reservations.restaurantId, german.restaurant.id));
    expect(row.lang).toBe("en");
  });

  it("ignore a language they do not have", async () => {
    expectSentence(await request(`/api/booking/${german.restaurant.slug}/slots?date=${past()}&partySize=2&lang=fr`), 400, "DATE_IN_PAST", "de");
  });
});

describe("restaurant info of the public API", () => {
  const info = (r: OwnedRestaurant, key: string, query = "") =>
    apiKeyRequest(key, `/api/v1/restaurant/${r.restaurant.slug}/info${query}`);
  type Info = { hours: Record<string, string>; cuisine: unknown[] };

  it("names a closed day in the restaurant's language without lang", async () => {
    const de = await info(german, germanKey);
    expect(de.status, de.body).toBe(200);
    expect(de.json<Info>().hours.sunday).toBe("Geschlossen");
    expect(de.json<Info>().hours.monday).toBe("11:00–22:00");
    expect((await info(english, englishKey)).json<Info>().hours.sunday).toBe("Closed");
  });

  it("names it in the language asked for", async () => {
    expect((await info(german, germanKey, "?lang=en")).json<Info>().hours.sunday).toBe("Closed");
    expect((await info(english, englishKey, "?lang=de")).json<Info>().hours.sunday).toBe("Geschlossen");
  });

  it("refuses a language it does not have", async () => {
    const res = await info(german, germanKey, "?lang=fr");
    expect(res.status, res.body).toBe(400);
    expect(res.json<{ code: string; parameter: string }>()).toMatchObject({ code: "INVALID_PARAMETER", parameter: "lang" });
  });

  it("names the kitchens chosen for the directory", async () => {
    expect((await info(german, germanKey)).json<Info>().cuisine).toEqual([]);
    await db.update(schema.restaurants).set({ cuisines: ["italian", "vegan"] }).where(eq(schema.restaurants.id, german.restaurant.id));
    expect((await info(german, germanKey)).json<Info>().cuisine).toEqual(["Italienisch", "Vegan"]);
    expect((await info(german, germanKey, "?lang=en")).json<Info>().cuisine).toEqual(["Italian", "Vegan"]);
  });
});
