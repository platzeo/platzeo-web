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
 *  - WP-S1, the rest: the reservation keeps the language of the form
 *    (`reservations.lang`), so every later mail for it is in it: after the
 *    address was confirmed, when staff confirm, move, cancel or decline it,
 *    when the guest cancels, the reminder and the two other mails of the cron.
 *  - S2ML-01: the same for event sign-ups and activity bookings, including
 *    the mails staff cause and the ones archiving sends.
 *  - S2ML-02: archiving turned an open activity request into a "cancelled
 *    booking" mail. S2ML-03: the small print of a declined activity request
 *    spoke of a booking that was made.
 *
 * Each of them in German and in English. The cron and the archiving step
 * run in the test process (a cron over HTTP has no clock a test could move).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { addDaysStr, todayStr, zonedDateTime } from "@/lib/dates";
// Points the app code that runs in this process at the test database and Mailpit.
import "../helpers/billing";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { guestMailSettled } from "../helpers/events";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";
import { mailLink, mailsTo, waitForMail } from "../helpers/mailpit";

const reminders = await import("@/lib/reminders");
const archiveCancel = await import("@/lib/organisation/archive-cancel");
const { db: appDb } = await import("@/lib/db");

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
    await guestMailSettled();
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
    await guestMailSettled();
    expect(await mailsTo(b.email)).toHaveLength(2);

    // Without a mail when staff say so.
    await patch(germanOwner, b.id, { status: "cancelled", notifyGuest: false });
    const quiet = await patch(germanOwner, b.id, { status: "confirmed", notifyGuest: false });
    expect(quiet.json<Json>().guestNotified).toBe(false);
    await guestMailSettled();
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
    expect(cancelled.html).toContain("has cancelled your booking for");

    const on = await patch(englishOwner, b.id, { status: "confirmed" });
    expect(on.json<Json>().guestNotified).toBe(true);
    const confirmed = await waitForMail({ to: b.email, subject: "Booking confirmed" });
    expect(confirmed.subject).toBe("Booking confirmed – Pool table");
    expect(confirmed.text).toContain("Your booking for Pool table at The Tongue is confirmed.");
    expect(confirmed.html).not.toContain(" Uhr");

    const asked = await booking(english, lane.id, "20:00", "pending");
    const no = await patch(englishOwner, asked.id, { status: "cancelled" });
    expect(no.json<Json>().guestNotified).toBe(true);
    const declined = await waitForMail({ to: asked.email, subject: "Your request" });
    expect(declined.subject).toBe("Your request could not be confirmed – Pool table");
    expect(declined.html).toContain("No booking has been made for you.");
    expect(declined.html).not.toContain("cancelled");
    expect(declined.text).toContain("Unfortunately The Tongue cannot accept your request for Pool table at the time below.");
    expect(declined.html).toContain("20:00–21:00");
  });
});

// ─── The booking keeps the language of its form ─────────────────────

const reservationRow = async (id: string) =>
  (await db.select().from(schema.reservations).where(eq(schema.reservations.id, id)))[0];
const setGerman = (values: Partial<typeof schema.restaurants.$inferInsert>) =>
  db.update(schema.restaurants).set(values).where(eq(schema.restaurants.id, german.restaurant.id));
const patchReservation = (id: string, json: Json) =>
  request(`/api/admin/reservations/${id}`, { method: "PATCH", jar: germanOwner, json });
/** The `token`, `event_token` or `resource_token` of the manage link in a mail. */
function manageLinkOf(mail: { subject: string; links: string[] }) {
  const link = mail.links.find((l) => l.includes("/manage?"));
  if (!link) throw new Error(`Mail "${mail.subject}" has no manage link: ${mail.links.join(" | ")}`);
  return new URL(link);
}

describe("every later mail of a reservation is in the language it was booked in (WP-S1)", () => {
  const DAY = addDaysStr(todayStr(), 9);
  const book = (time: string, overrides: Json = {}) => reservation({ date: DAY, time, lang: "en", ...overrides });

  it("keeps the language with the reservation, and none for a client that sends none", async () => {
    const english_ = await reserve(german, book("11:00"));
    expect(english_.status, english_.body).toBe(201);
    expect((await reservationRow(english_.json<Json>().id)).lang).toBe("en");

    const none = await reserve(german, book("11:00", { lang: undefined }));
    expect(none.status, none.body).toBe(201);
    expect((await reservationRow(none.json<Json>().id)).lang).toBeNull();

    const unknown = await reserve(german, book("11:00", { lang: "fr", date: addDaysStr(todayStr(), 10) }));
    expect(unknown.status, unknown.body).toBe(201);
    expect((await reservationRow(unknown.json<Json>().id)).lang).toBeNull();

    // The answer of the booking form keeps its shape.
    expect(Object.keys(english_.json<Json>()).sort()).toEqual(
      ["date", "durationMinutes", "guest", "id", "partySize", "status", "time"].sort(),
    );
  });

  it("confirms in English after the guest confirmed the address", async () => {
    await setGerman({ requireEmailVerification: true });
    const body = book("13:00");
    const res = await reserve(german, body);
    await setGerman({ requireEmailVerification: false });
    expect(res.status, res.body).toBe(201);

    const ask = await waitForMail({ to: body.email, subject: "Please confirm your reservation" });
    const link = new URL(mailLink(ask, "/verify?token="));
    // The page behind the link is asked for in the language of the mail.
    expect(link.searchParams.get("lang")).toBe("en");

    const verified = await request(`/api/booking/${german.restaurant.slug}/verify`, {
      json: { token: link.searchParams.get("token") },
    });
    expect(verified.json<Json>(), verified.body).toMatchObject({ valid: true, status: "confirmed" });

    const mail = await waitForMail({ to: body.email, subject: "Reservation confirmed" });
    expect(mail.subject).toBe("Reservation confirmed – Zur Sprache");
    expect(mail.html).toContain("Dear Erika Mustermann,");
    expect(mail.html).not.toContain("Guten Tag");
    expect(mail.text).not.toContain("Reservierung");
    expect(manageLinkOf(mail).searchParams.get("lang")).toBe("en");
    expect((await mailsTo(body.email)).map((m) => m.subject)).not.toContain("Reservierung bestätigt – Zur Sprache");
  });

  it("writes in English when staff confirm, move and cancel it", async () => {
    await setGerman({ confirmationMode: "request" });
    const body = book("15:00");
    const res = await reserve(german, body);
    const second = book("15:00");
    const res2 = await reserve(german, second);
    await setGerman({ confirmationMode: "instant" });
    expect(res.status, res.body).toBe(201);
    expect(res2.status, res2.body).toBe(201);
    const id = res.json<Json>().id as string;

    const confirmed = await patchReservation(id, { status: "confirmed" });
    expect(confirmed.json<Json>(), confirmed.body).toMatchObject({ status: "confirmed", guestNotified: "confirmed" });
    const yes = await waitForMail({ to: body.email, subject: "Reservation confirmed" });
    expect(yes.html).toContain("Dear Erika Mustermann,");
    expect(manageLinkOf(yes).searchParams.get("lang")).toBe("en");

    const moved = await patchReservation(id, { time: "15:30" });
    expect(moved.json<Json>(), moved.body).toMatchObject({ guestNotified: "changed" });
    const change = await waitForMail({ to: body.email, subject: "Reservation changed" });
    expect(change.subject).toBe("Reservation changed – Zur Sprache");
    expect(change.html).not.toContain(" Uhr");
    expect(change.text).toContain("Dear Erika Mustermann,");

    const off = await patchReservation(id, { status: "cancelled" });
    expect(off.json<Json>(), off.body).toMatchObject({ guestNotified: "cancelled" });
    const cancelled = await waitForMail({ to: body.email, subject: "Reservation cancelled" });
    expect(cancelled.html).toContain("Dear Erika Mustermann,");
    expect(cancelled.html).not.toContain("storniert");

    // A request that is turned down, and one that is opened again.
    const id2 = res2.json<Json>().id as string;
    const no = await patchReservation(id2, { status: "cancelled" });
    expect(no.json<Json>(), no.body).toMatchObject({ guestNotified: "declined" });
    const declined = await waitForMail({ to: second.email, subject: "Your request could not be confirmed" });
    expect(declined.html).not.toContain("Guten Tag");
    const again = await patchReservation(id2, { status: "pending" });
    expect(again.json<Json>(), again.body).toMatchObject({ guestNotified: "reopened" });
    const reopened = await waitForMail({ to: second.email, subject: "Your request is open again" });
    expect(reopened.html).not.toContain("Guten Tag");

    for (const address of [body.email, second.email]) {
      const all = await mailsTo(address);
      expect(all.map((m) => m.subject).filter((s) => /Reservierung|Anfrage/.test(s))).toEqual([]);
    }
  });

  it("writes in English when the guest cancels through the link, and in German without a language", async () => {
    const body = book("18:00");
    expect((await reserve(german, body)).status).toBe(201);
    const first = await waitForMail({ to: body.email, subject: "Reservation confirmed" });
    const link = manageLinkOf(first);
    expect(link.searchParams.get("lang")).toBe("en");
    const cancel = await request(`/api/booking/${german.restaurant.slug}/manage`, {
      json: { token: link.searchParams.get("token"), action: "cancel" },
    });
    expect(cancel.status, cancel.body).toBe(200);
    const mail = await waitForMail({ to: body.email, subject: "Reservation cancelled" });
    expect(mail.html).toContain("Dear Erika Mustermann,");
    // A second try is refused in English, too.
    const twice = await request(`/api/booking/${german.restaurant.slug}/manage`, {
      json: { token: link.searchParams.get("token"), action: "cancel" },
    });
    expect(twice.json<Json>().code).toBe("ALREADY_CANCELLED");
    expect(twice.json<Json>().error).not.toMatch(/storniert|bereits/i);

    // No language with the booking: the restaurant's, and a link without `lang`.
    const plain = book("19:30", { lang: undefined });
    const made = await reserve(german, plain);
    expect(made.status, made.body).toBe(201);
    const confirmation = await waitForMail({ to: plain.email, subject: "Reservierung bestätigt" });
    expect(manageLinkOf(confirmation).searchParams.has("lang")).toBe(false);
    const off = await patchReservation(made.json<Json>().id, { status: "cancelled" });
    expect(off.json<Json>(), off.body).toMatchObject({ guestNotified: "cancelled" });
    const german_ = await waitForMail({ to: plain.email, subject: "Reservierung storniert" });
    expect(german_.html).toContain("Guten Tag Erika Mustermann,");
  });
});

describe("sign-ups and activity bookings follow the language of the form (S2ML-01)", () => {
  const slug = () => german.restaurant.slug;

  async function event(title: string): Promise<Json> {
    const day = addDaysStr(todayStr(), 14);
    const created = await request("/api/admin/events", {
      method: "POST",
      jar: germanOwner,
      json: {
        title,
        slug: title.toLowerCase().replace(/[^a-z]+/g, "-"),
        description: "",
        imageUrl: null,
        startsAt: zonedDateTime(day, "19:00").toISOString(),
        endsAt: zonedDateTime(day, "22:00").toISOString(),
        published: true,
        signupEnabled: true,
        signupCapacity: 20,
        signupClosesAt: null,
        signupPriceCents: null,
        blockEnabled: false,
        blockWholeHouse: false,
        blockedTableIds: [],
      },
    });
    expect(created.status, created.body).toBe(201);
    return created.json<Json>();
  }
  const signUp = (ev: Json, overrides: Json = {}) => {
    const body = { firstName: "Emma", lastName: "Guest", email: uniqueEmail("signup-lang"), partySize: 2, ...overrides };
    return request(`/api/booking/${slug()}/events/${ev.slug}/signup`, { json: body }).then((res) => ({ res, body }));
  };
  const signupRow = async (id: string) =>
    (await db.select().from(schema.eventSignups).where(eq(schema.eventSignups.id, id)))[0];

  it("a sign-up in the English form of a German restaurant is answered in English, by the form and by staff", async () => {
    const ev = await event("Jazz Night");
    const { res, body } = await signUp(ev, { lang: "en" });
    expect(res.status, res.body).toBe(200);
    const id = res.json<Json>().signup.id as string;
    expect((await signupRow(id)).lang).toBe("en");

    const first = await waitForMail({ to: body.email, subject: "Sign-up confirmed" });
    expect(first.subject).toBe("Sign-up confirmed – Jazz Night");
    expect(first.html).toContain("is confirmed.");
    expect(first.html).not.toContain(" Uhr");
    expect(first.text).not.toContain("Anmeldung");
    expect(manageLinkOf(first).searchParams.get("lang")).toBe("en");

    const put = (json: Json) =>
      request(`/api/admin/events/${ev.id}/signups/${id}`, { method: "PUT", jar: germanOwner, json });
    expect((await put({ status: "cancelled" })).json<Json>()).toMatchObject({ guestNotified: true });
    const off = await waitForMail({ to: body.email, subject: "Your sign-up was cancelled" });
    expect(off.html).toContain("has cancelled your sign-up");

    expect((await put({ status: "confirmed" })).json<Json>()).toMatchObject({ guestNotified: true });
    await guestMailSettled();
    const all = await mailsTo(body.email);
    expect(all.map((m) => m.subject).sort()).toEqual([
      "Sign-up confirmed – Jazz Night",
      "Sign-up confirmed – Jazz Night",
      "Your sign-up was cancelled – Jazz Night",
    ]);
    // The mail staff cause carries the language to the page as well.
    expect(manageLinkOf(all[0]).searchParams.get("lang")).toBe("en");

    // The guest cancels through the link.
    const cancel = await request(`/api/booking/${slug()}/manage`, {
      json: { event_token: manageLinkOf(first).searchParams.get("event_token"), action: "cancel" },
    });
    expect(cancel.status, cancel.body).toBe(200);
    await waitForMail({ to: body.email, subject: "Sign-up cancelled – Jazz Night" });
  });

  it("a sign-up without a language, or with one the product does not have, is answered in the restaurant's", async () => {
    const ev = await event("Liederabend");
    const plain = await signUp(ev);
    expect(plain.res.status, plain.res.body).toBe(200);
    expect((await signupRow(plain.res.json<Json>().signup.id)).lang).toBeNull();
    const mail = await waitForMail({ to: plain.body.email, subject: "Anmeldung bestätigt" });
    expect(manageLinkOf(mail).searchParams.has("lang")).toBe(false);

    const french = await signUp(ev, { lang: "fr" });
    expect(french.res.status, french.res.body).toBe(200);
    await waitForMail({ to: french.body.email, subject: "Anmeldung bestätigt" });

    // A refused sign-up is refused in the language of the form.
    const tooMany = await signUp(ev, { lang: "en", partySize: 50 });
    expect(tooMany.res.status).toBe(400);
    expect(tooMany.res.json<Json>().error).not.toMatch(/Personen|Gäste|höchstens/i);
  });

  it("an event that is deleted is called off in each guest's language", async () => {
    const ev = await event("Quiz Night");
    const inEnglish = await signUp(ev, { lang: "en" });
    const inGerman = await signUp(ev);
    expect(inEnglish.res.status).toBe(200);
    expect(inGerman.res.status).toBe(200);
    const gone = await request(`/api/admin/events/${ev.id}?force=1`, { method: "DELETE", jar: germanOwner });
    expect(gone.status, gone.body).toBe(200);
    const en = await waitForMail({ to: inEnglish.body.email, subject: "Event cancelled" });
    expect(en.subject).toBe("Event cancelled – Quiz Night");
    expect(en.html).toContain("will not take place");
    const de = await waitForMail({ to: inGerman.body.email, subject: "Veranstaltung abgesagt" });
    expect(de.html).not.toContain("will not take place");
  });

  async function activity(name: string, confirmationMode: "instant" | "request" = "instant"): Promise<Json> {
    const res = await request("/api/admin/resources", {
      method: "POST",
      jar: germanOwner,
      json: {
        name,
        quantity: 2,
        maxPartySize: 4,
        minDurationMinutes: 60,
        maxDurationMinutes: 120,
        slotIntervalMinutes: 30,
        maxAdvanceDays: 60,
        confirmationMode,
        useRestaurantHours: false,
        hours: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, startTime: "10:00", endTime: "22:00" })),
      },
    });
    expect(res.status, res.body).toBe(201);
    return res.json<Json>();
  }
  const bookActivity = (resource: Json, time: string, overrides: Json = {}) => {
    const startsAt = zonedDateTime(addDaysStr(todayStr(), 7), time);
    const body = {
      resourceId: resource.id,
      startsAt: startsAt.toISOString(),
      endsAt: new Date(startsAt.getTime() + 3_600_000).toISOString(),
      partySize: 2,
      firstName: "Emma",
      lastName: "Guest",
      email: uniqueEmail("activity-lang"),
      ...overrides,
    };
    return request(`/api/booking/${slug()}/resources/book`, { json: body }).then((res) => ({ res, body }));
  };
  const bookingRow = async (id: string) =>
    (await db.select().from(schema.resourceBookings).where(eq(schema.resourceBookings.id, id)))[0];
  const patchBooking = (id: string, json: Json) =>
    request(`/api/admin/resource-bookings/${id}`, { method: "PATCH", jar: germanOwner, json });

  it("an activity booked in the English form is answered in English, by the form and by staff", async () => {
    const lane = await activity("Bowling lane");
    const { res, body } = await bookActivity(lane, "17:00", { lang: "en" });
    expect(res.status, res.body).toBe(201);
    const id = res.json<Json>().booking.id as string;
    expect((await bookingRow(id)).lang).toBe("en");
    // The answer of the form keeps its shape.
    expect(Object.keys(res.json<Json>().booking).sort()).toEqual(["endsAt", "id", "priceCents", "startsAt", "status"]);

    const first = await waitForMail({ to: body.email, subject: "Booking confirmed" });
    expect(first.subject).toBe("Booking confirmed – Bowling lane");
    expect(first.html).not.toContain(" Uhr");
    expect(first.html).not.toContain("Guten Tag");
    expect(manageLinkOf(first).searchParams.get("lang")).toBe("en");

    expect((await patchBooking(id, { status: "cancelled" })).json<Json>()).toMatchObject({ guestNotified: true });
    const off = await waitForMail({ to: body.email, subject: "Your booking has been cancelled" });
    expect(off.html).toContain("has cancelled your booking for");

    expect((await patchBooking(id, { status: "confirmed" })).json<Json>()).toMatchObject({ guestNotified: true });
    await guestMailSettled();
    const all = await mailsTo(body.email);
    expect(all.map((m) => m.subject).sort()).toEqual([
      "Booking confirmed – Bowling lane",
      "Booking confirmed – Bowling lane",
      "Your booking has been cancelled – Bowling lane",
    ]);
    expect(manageLinkOf(all[0]).searchParams.get("lang")).toBe("en");

    // The guest cancels through the link of the first mail.
    const cancel = await request(`/api/booking/${slug()}/manage`, {
      json: { resource_token: manageLinkOf(first).searchParams.get("resource_token"), action: "cancel" },
    });
    expect(cancel.status, cancel.body).toBe(200);
    await waitForMail({ to: body.email, subject: "Booking cancelled – Bowling lane" });
  });

  it("a request made in English is turned down in English, with small print that fits a request (S2ML-03)", async () => {
    const court = await activity("Tennis court", "request");
    const { res, body } = await bookActivity(court, "17:00", { lang: "en" });
    expect(res.status, res.body).toBe(201);
    expect(res.json<Json>().booking.status).toBe("pending");
    await waitForMail({ to: body.email, subject: "Request received – Tennis court" });

    const no = await patchBooking(res.json<Json>().booking.id, { status: "cancelled" });
    expect(no.json<Json>(), no.body).toMatchObject({ guestNotified: true });
    const declined = await waitForMail({ to: body.email, subject: "Your request could not be confirmed" });
    expect(declined.html).toContain("No booking has been made for you.");
    expect(declined.html).toContain("because a booking was requested in your name");
    expect(declined.html).not.toContain("was made in your name");
    expect(declined.text).toContain("because a booking was requested in your name");

    // The same request in German, and deleted with the activity.
    const german_ = await bookActivity(court, "19:00");
    expect(german_.res.status, german_.res.body).toBe(201);
    expect((await bookingRow(german_.res.json<Json>().booking.id)).lang).toBeNull();
    const second = await bookActivity(court, "20:30", { lang: "en" });
    expect(second.res.status, second.res.body).toBe(201);
    const gone = await request(`/api/admin/resources/${court.id}?force=1`, { method: "DELETE", jar: germanOwner });
    expect(gone.status, gone.body).toBe(200);
    const de = await waitForMail({ to: german_.body.email, subject: "Ihre Anfrage konnte nicht bestätigt werden" });
    expect(de.html).toContain("weil in Ihrem Namen eine Buchung angefragt wurde");
    expect(de.html).not.toContain("in Ihrem Namen erstellt wurde");
    await waitForMail({ to: second.body.email, subject: "Your request could not be confirmed – Tennis court" });
  });
});

describe("the cron and archiving write in the language of the booking", () => {
  const HOUR = 3_600_000;

  async function guestOf(restaurantId: string, name: string) {
    const [guest] = await db
      .insert(schema.guests)
      .values({ restaurantId, firstName: "Emma", lastName: name, email: uniqueEmail(name), phone: "" })
      .returning();
    return guest;
  }

  it("reminder, unanswered request and expired confirmation (WP-S1)", async () => {
    // The evening before a visit, two days from now.
    const now = zonedDateTime(addDaysStr(todayStr(), 2), "19:00");
    const tomorrow = addDaysStr(todayStr(), 3);
    const made = async (name: string, values: Partial<typeof schema.reservations.$inferInsert>) => {
      const guest = await guestOf(german.restaurant.id, name);
      const [row] = await db
        .insert(schema.reservations)
        .values({
          restaurantId: german.restaurant.id,
          guestId: guest.id,
          date: tomorrow,
          time: "18:30",
          partySize: 2,
          status: "confirmed",
          source: "online",
          createdAt: new Date(now.getTime() - 72 * HOUR),
          ...values,
        })
        .returning();
      return { id: row.id, email: guest.email };
    };
    const reminded = await made("reminded", { lang: "en" });
    await db.insert(schema.reservationManageTokens).values({ reservationId: reminded.id, token: `t-${reminded.id}` });
    const remindedGerman = await made("erinnert", {});
    const unanswered = await made("unanswered", { lang: "en", status: "pending" });
    const expired = await made("expired", { lang: "en", status: "pending", time: "17:00" });
    await db.insert(schema.bookingVerifications).values({
      reservationId: expired.id,
      token: `v-${expired.id}`,
      expiresAt: new Date(now.getTime() - 2 * HOUR),
    });

    await reminders.runReminderJobs(now);

    const reminder = await waitForMail({ to: reminded.email, subject: "Reminder: your reservation tomorrow" });
    expect(reminder.subject).toBe("Reminder: your reservation tomorrow – Zur Sprache");
    expect(reminder.html).not.toContain("Guten Tag");
    expect(manageLinkOf(reminder).searchParams.get("lang")).toBe("en");
    await waitForMail({ to: remindedGerman.email, subject: "Erinnerung: Reservierung morgen" });
    await waitForMail({ to: unanswered.email, subject: "Your request for tomorrow is not confirmed yet" });
    await waitForMail({ to: expired.email, subject: "Reservation expired" });
  });

  it("everything that archiving cancels, and an open activity request is declined, not cancelled (S2ML-02)", async () => {
    const closing = await createOwnedRestaurant({ name: "Letzte Runde", phone: "+49 40 654321" });
    const id = closing.restaurant.id;
    const day = addDaysStr(todayStr(), 4);

    const table = async (name: string, status: "confirmed" | "pending", lang: string | null) => {
      const guest = await guestOf(id, name);
      await db.insert(schema.reservations).values({
        restaurantId: id,
        guestId: guest.id,
        date: day,
        time: "19:00",
        partySize: 2,
        status,
        source: "online",
        lang,
      });
      return guest.email;
    };
    const tableEn = await table("table-en", "confirmed", "en");
    const requestEn = await table("request-en", "pending", "en");
    const tableDe = await table("tisch-de", "confirmed", null);

    const [ev] = await db
      .insert(schema.events)
      .values({
        restaurantId: id,
        title: "Last Supper",
        slug: "last-supper",
        startsAt: zonedDateTime(day, "19:00"),
        endsAt: zonedDateTime(day, "22:00"),
        published: true,
        signupEnabled: true,
      })
      .returning();
    const signupEn = uniqueEmail("signup-en");
    await db.insert(schema.eventSignups).values({
      eventId: ev.id,
      firstName: "Emma",
      lastName: "Guest",
      email: signupEn,
      partySize: 2,
      status: "confirmed",
      lang: "en",
    });

    const [resource] = await db
      .insert(schema.resources)
      .values({ restaurantId: id, name: "Skittle alley" })
      .returning();
    const activityOf = async (name: string, status: "confirmed" | "pending", lang: string | null, time: string) => {
      const guest = await guestOf(id, name);
      const startsAt = zonedDateTime(day, time);
      await db.insert(schema.resourceBookings).values({
        restaurantId: id,
        resourceId: resource.id,
        guestId: guest.id,
        startsAt,
        endsAt: new Date(startsAt.getTime() + HOUR),
        partySize: 2,
        status,
        lang,
      });
      return guest.email;
    };
    const bookingEn = await activityOf("booking-en", "confirmed", "en", "15:00");
    const askedEn = await activityOf("asked-en", "pending", "en", "16:00");
    const askedDe = await activityOf("anfrage-de", "pending", null, "17:00");
    const bookingDe = await activityOf("buchung-de", "confirmed", null, "18:00");

    const cancelled = await appDb.transaction((tx) =>
      archiveCancel.cancelBookingsAhead(tx, { system: "system" }, closing.restaurant),
    );
    const report = archiveCancel.announceCancelledAhead(closing.restaurant, cancelled);
    await guestMailSettled();
    expect(report).toMatchObject({ reservations: 3, eventSignups: 1, activityBookings: 4, guestsMailed: 8 });

    const only = async (to: string) => (await mailsTo(to)).map((m) => m.subject);
    expect(await only(tableEn)).toEqual(["Reservation cancelled – Letzte Runde"]);
    expect(await only(requestEn)).toEqual(["Your request could not be confirmed – Letzte Runde"]);
    expect(await only(tableDe)).toEqual(["Reservierung storniert – Letzte Runde"]);
    expect(await only(signupEn)).toEqual(["Your sign-up was cancelled – Last Supper"]);
    expect(await only(bookingEn)).toEqual(["Your booking has been cancelled – Skittle alley"]);
    expect(await only(bookingDe)).toEqual(["Ihre Buchung wurde storniert – Skittle alley"]);
    // A request that was still open never was a booking.
    expect(await only(askedEn)).toEqual(["Your request could not be confirmed – Skittle alley"]);
    expect(await only(askedDe)).toEqual(["Ihre Anfrage konnte nicht bestätigt werden – Skittle alley"]);
    const [declined] = await mailsTo(askedDe);
    expect(declined.html).toContain("Es wurde keine Buchung für Sie eingetragen.");
    expect(declined.html).not.toContain("storniert");
  });
});
