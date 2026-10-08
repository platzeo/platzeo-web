/**
 * Guest mails that said the wrong thing or came in the wrong language:
 *
 *  - WP-S1: a booking made in the English form of a German restaurant
 *    (`?lang=en`, the plugin's language setting) was confirmed in German. The
 *    reserve route takes `lang` now and writes its mail in it.
 *  - AC-205: an activity booking that was cancelled and confirmed again sent
 *    nothing; the guest kept the cancellation.
 *  - V2A-502: a request for an activity that the restaurant turned down was
 *    mailed as "Ihre Buchung wurde storniert".
 *  - V2A-504: the mail for a sign-up confirmed by staff said the sign-up
 *    "ist eingegangen" and left out when the event ends.
 *
 * Each of them in German and in English.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { addDaysStr, todayStr, zonedDateTime } from "@/lib/dates";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";
import { mailsTo, waitForMail } from "../helpers/mailpit";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

let german: OwnedRestaurant;
let english: OwnedRestaurant;
let germanOwner: CookieJar;
let englishOwner: CookieJar;

const DATE = addDaysStr(todayStr(), 5);
let minute = 0;
/** A booking at a time of its own, so that no two of them want the same table. */
function reservation(overrides: Json = {}) {
  const time = `${11 + Math.floor(minute / 2)}:${minute % 2 ? "30" : "00"}`;
  minute += 1;
  return {
    date: DATE,
    time,
    partySize: 2,
    firstName: "Erika",
    lastName: "Mustermann",
    email: uniqueEmail("lang"),
    phone: "0611 123456",
    ...overrides,
  };
}
const reserve = (r: OwnedRestaurant, body: Json) =>
  request(`/api/booking/${r.restaurant.slug}/reserve`, { json: body });

beforeAll(async () => {
  await resetDb();
  german = await createOwnedRestaurant({ name: "Zur Sprache", phone: "+49 40 123456" });
  english = await createOwnedRestaurant({ name: "The Tongue", phone: "+44 20 7946 0000", bookingLanguage: "en" });
  germanOwner = await login(german.owner.email, german.owner.password);
  englishOwner = await login(english.owner.email, english.owner.password);
}, 120_000);

describe("the confirmation follows the language of the form (WP-S1)", () => {
  it("is English for a booking made in the English form of a German restaurant", async () => {
    const body = reservation({ lang: "en" });
    const res = await reserve(german, body);
    expect(res.status, res.body).toBe(201);
    const mail = await waitForMail({ to: body.email, subject: "Reservation confirmed" });
    expect(mail.subject).toBe("Reservation confirmed – Zur Sprache");
    expect(mail.html).toContain("Dear Erika Mustermann,");
    expect(mail.html).not.toContain("Guten Tag");
    expect(mail.html).not.toContain(" Uhr");
    expect(mail.text).toContain("Dear Erika Mustermann,");
    expect(mail.text).not.toContain("Reservierung");
    expect(await mailsTo(body.email)).toHaveLength(1);
  });

  it("is German for a booking made in the German form of an English restaurant", async () => {
    const body = reservation({ lang: "de" });
    const res = await reserve(english, body);
    expect(res.status, res.body).toBe(201);
    const mail = await waitForMail({ to: body.email, subject: "Reservierung bestätigt" });
    expect(mail.html).toContain("Guten Tag Erika Mustermann,");
    expect(mail.text).toContain("Guten Tag Erika Mustermann,");
    expect(mail.html).not.toContain("Dear ");
  });

  it("is the restaurant's language for a client that sends none, and for one that sends an unknown one", async () => {
    const plain = reservation();
    expect((await reserve(german, plain)).status).toBe(201);
    await waitForMail({ to: plain.email, subject: "Reservierung bestätigt" });

    const french = reservation({ lang: "fr" });
    const res = await reserve(german, french);
    expect(res.status, res.body).toBe(201);
    await waitForMail({ to: french.email, subject: "Reservierung bestätigt" });

    const atEnglish = reservation();
    expect((await reserve(english, atEnglish)).status).toBe(201);
    await waitForMail({ to: atEnglish.email, subject: "Reservation confirmed" });
  });

  it("covers the request mail and the mail that asks to confirm the address", async () => {
    await db
      .update(schema.restaurants)
      .set({ confirmationMode: "request" })
      .where(eq(schema.restaurants.id, german.restaurant.id));
    const asked = reservation({ lang: "en" });
    expect((await reserve(german, asked)).status).toBe(201);
    const request_ = await waitForMail({ to: asked.email, subject: "Reservation request" });
    expect(request_.html).toContain("Dear Erika Mustermann,");

    await db
      .update(schema.restaurants)
      .set({ confirmationMode: "instant", requireEmailVerification: true })
      .where(eq(schema.restaurants.id, german.restaurant.id));
    const unverified = reservation({ lang: "en" });
    const res = await reserve(german, unverified);
    expect(res.status, res.body).toBe(201);
    expect(res.json<Json>().verificationRequired).toBe(true);
    const verify = await waitForMail({ to: unverified.email, subject: "Please confirm your reservation" });
    expect(verify.html).not.toContain("Guten Tag");

    await db
      .update(schema.restaurants)
      .set({ requireEmailVerification: false })
      .where(eq(schema.restaurants.id, german.restaurant.id));
  });

  it("answers a refused booking in the language of the form", async () => {
    const res = await reserve(german, reservation({ lang: "en", partySize: 50 }));
    expect(res.status, res.body).toBe(400);
    const body = res.json<Json>();
    expect(body.code).toBe("PARTY_SIZE_TOO_LARGE");
    expect(body.error).not.toMatch(/Personen|Gäste|höchstens/i);
  });
});

describe("a sign-up that staff confirm (V2A-504)", () => {
  async function confirmedAgain(r: OwnedRestaurant, jar: CookieJar) {
    const startsAt = zonedDateTime(addDaysStr(todayStr(), 12), "19:00");
    const endsAt = zonedDateTime(addDaysStr(todayStr(), 12), "22:00");
    const created = await request("/api/admin/events", {
      method: "POST",
      jar,
      json: {
        title: "Wine & Dine",
        slug: `wine-dine-${r.restaurant.slug}`,
        description: "",
        imageUrl: null,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        published: true,
        signupEnabled: true,
        signupCapacity: 10,
        signupClosesAt: null,
        signupPriceCents: null,
        blockEnabled: false,
        blockWholeHouse: false,
        blockedTableIds: [],
      },
    });
    expect(created.status, created.body).toBe(201);
    const event = created.json<Json>();
    const [signup] = await db
      .insert(schema.eventSignups)
      .values({
        eventId: event.id,
        firstName: "Greta",
        lastName: "Gast",
        email: uniqueEmail("signup"),
        phone: "",
        partySize: 2,
        status: "cancelled",
      })
      .returning();
    const res = await request(`/api/admin/events/${event.id}/signups/${signup.id}`, {
      method: "PUT",
      jar,
      json: { status: "confirmed" },
    });
    expect(res.status, res.body).toBe(200);
    expect(res.json<Json>().guestNotified).toBe(true);
    return signup.email;
  }

  it("says in German that it is confirmed, with start and end", async () => {
    const mail = await waitForMail({ to: await confirmedAgain(german, germanOwner), subject: "Anmeldung bestätigt" });
    expect(mail.html).toContain("19:00–22:00 Uhr");
    expect(mail.html).toContain("ist best&auml;tigt.");
    expect(mail.html).not.toContain("eingegangen");
    expect(mail.text).toContain("19:00–22:00 Uhr");
    expect(mail.text).toContain("ist bestätigt.");
  });

  it("says the same in English", async () => {
    const mail = await waitForMail({ to: await confirmedAgain(english, englishOwner), subject: "Sign-up confirmed" });
    expect(mail.html).toContain("19:00–22:00");
    expect(mail.html).not.toContain(" Uhr");
    expect(mail.html).toContain("is confirmed.");
    expect(mail.html).not.toContain("has been received");
    expect(mail.text).toContain("is confirmed.");
  });
});

describe("activity bookings the restaurant confirms again or turns down (AC-205, V2A-502)", () => {
  async function activity(jar: CookieJar, name: string): Promise<Json> {
    const res = await request("/api/admin/resources", {
      method: "POST",
      jar,
      json: {
        name,
        quantity: 2,
        maxPartySize: 4,
        minDurationMinutes: 60,
        maxDurationMinutes: 120,
        slotIntervalMinutes: 30,
        maxAdvanceDays: 60,
        useRestaurantHours: false,
        hours: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, startTime: "10:00", endTime: "22:00" })),
      },
    });
    expect(res.status, res.body).toBe(201);
    return res.json<Json>();
  }

  async function booking(r: OwnedRestaurant, resourceId: string, time: string, status: "pending" | "confirmed") {
    const email = uniqueEmail("activity");
    const [guest] = await db
      .insert(schema.guests)
      .values({ restaurantId: r.restaurant.id, firstName: "Greta", lastName: "Gast", email, phone: "" })
      .returning();
    const startsAt = zonedDateTime(addDaysStr(todayStr(), 6), time);
    const [row] = await db
      .insert(schema.resourceBookings)
      .values({
        restaurantId: r.restaurant.id,
        resourceId,
        guestId: guest.id,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 3_600_000),
        partySize: 2,
        status,
      })
      .returning();
    return { id: row.id, email };
  }

  const patch = (jar: CookieJar, id: string, json: Json) =>
    request(`/api/admin/resource-bookings/${id}`, { method: "PATCH", jar, json });

  it("German: cancelled, then confirmed again, sends the confirmation a second time", async () => {
    const lane = await activity(germanOwner, "Kegelbahn");
    const b = await booking(german, lane.id, "18:00", "confirmed");

    const off = await patch(germanOwner, b.id, { status: "cancelled" });
    expect(off.json<Json>()).toMatchObject({ status: "cancelled", guestNotified: true });
    const cancelled = await waitForMail({ to: b.email, subject: "Ihre Buchung wurde storniert" });
    expect(cancelled.html).toContain("hat Ihre Buchung von");

    const on = await patch(germanOwner, b.id, { status: "confirmed" });
    expect(on.json<Json>()).toMatchObject({ status: "confirmed", guestNotified: true });
    const confirmed = await waitForMail({ to: b.email, subject: "Buchung bestätigt" });
    expect(confirmed.subject).toBe("Buchung bestätigt – Kegelbahn");
    expect(confirmed.html).toContain("18:00–19:00 Uhr");
    expect(confirmed.text).toContain("Ihre Buchung von Kegelbahn bei Zur Sprache ist bestätigt.");
    expect(await mailsTo(b.email)).toHaveLength(2);

    // Without a mail when staff say so.
    await patch(germanOwner, b.id, { status: "cancelled", notifyGuest: false });
    const quiet = await patch(germanOwner, b.id, { status: "confirmed", notifyGuest: false });
    expect(quiet.json<Json>().guestNotified).toBe(false);
    expect(await mailsTo(b.email)).toHaveLength(2);
  });

  it("German: a request that is turned down is not called a cancelled booking", async () => {
    const lane = await activity(germanOwner, "Dartscheibe");
    const b = await booking(german, lane.id, "18:00", "pending");

    const res = await patch(germanOwner, b.id, { status: "cancelled" });
    expect(res.json<Json>()).toMatchObject({ status: "cancelled", guestNotified: true });
    const mail = await waitForMail({ to: b.email, subject: "Ihre Anfrage" });
    expect(mail.subject).toBe("Ihre Anfrage konnte nicht bestätigt werden – Dartscheibe");
    expect(mail.html).toContain("Ihre Anfrage konnte nicht bestätigt werden");
    expect(mail.html).toContain("Es wurde keine Buchung für Sie eingetragen.");
    expect(mail.html).not.toContain("storniert");
    expect(mail.text).toContain("leider kann Zur Sprache Ihre Anfrage für Dartscheibe zum folgenden Termin nicht annehmen.");
    expect(mail.text).not.toContain("storniert");
    expect(mail.html).toContain("18:00–19:00 Uhr");

    // A request that staff delete is turned down as well.
    const second = await booking(german, lane.id, "20:00", "pending");
    const gone = await request(`/api/admin/resource-bookings/${second.id}`, { method: "DELETE", jar: germanOwner });
    expect(gone.json<Json>()).toMatchObject({ success: true, guestNotified: true });
    await waitForMail({ to: second.email, subject: "Ihre Anfrage konnte nicht bestätigt werden" });
  });

  it("English: the same three mails", async () => {
    const lane = await activity(englishOwner, "Pool table");
    const b = await booking(english, lane.id, "18:00", "confirmed");

    await patch(englishOwner, b.id, { status: "cancelled" });
    const cancelled = await waitForMail({ to: b.email, subject: "Your booking has been cancelled" });
    expect(cancelled.html).toContain("has cancelled your booking of");

    const on = await patch(englishOwner, b.id, { status: "confirmed" });
    expect(on.json<Json>().guestNotified).toBe(true);
    const confirmed = await waitForMail({ to: b.email, subject: "Booking confirmed" });
    expect(confirmed.subject).toBe("Booking confirmed – Pool table");
    expect(confirmed.text).toContain("your booking of Pool table at The Tongue is confirmed.");
    expect(confirmed.html).not.toContain(" Uhr");

    const asked = await booking(english, lane.id, "20:00", "pending");
    const no = await patch(englishOwner, asked.id, { status: "cancelled" });
    expect(no.json<Json>().guestNotified).toBe(true);
    const declined = await waitForMail({ to: asked.email, subject: "Your request" });
    expect(declined.subject).toBe("Your request could not be confirmed – Pool table");
    expect(declined.html).toContain("No booking has been made for you.");
    expect(declined.html).not.toContain("cancelled");
    expect(declined.text).toContain("unfortunately The Tongue cannot accept your request for Pool table at the time below.");
    expect(declined.html).toContain("20:00–21:00");
  });
});
