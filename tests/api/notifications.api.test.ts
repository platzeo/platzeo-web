/**
 * E-mail to the restaurant about what guests do online (lib/events/mail), the
 * settings for it, the links in those mails, and the confirmation of a
 * booking by one click instead of by opening a link.
 *
 * Most of it runs over HTTP against the test server and reads the mails in
 * Mailpit. Where a mail server has to fail, or the clock has to say "seven
 * in the morning", the drain is called in the test process with a stand-in
 * transport, as the push tests do.
 */
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr, zonedDateTime } from "@/lib/dates";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { MAILPIT_URL, uniqueEmail } from "../helpers/env";
import { auditOf, CRON_SECRET } from "../helpers/events";
import { createOwnedRestaurant, createUser, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar, type TestResponse } from "../helpers/http";
import { mailLink, mailsTo, toTestUrl, waitForMail, type Mail } from "../helpers/mailpit";

// Always bookable: three days from today in Berlin.
const DATE = addDaysStr(todayStr(), 3);

let requesting: OwnedRestaurant; // every booking is a request
let instant: OwnedRestaurant; // confirmed at once
let strict: OwnedRestaurant; // the guest confirms the address first
let requestingJar: CookieJar;
let instantJar: CookieJar;

type OutboxRow = typeof schema.restaurantMailOutbox.$inferSelect;

function guest(overrides: Record<string, unknown> = {}) {
  return {
    date: DATE,
    time: "18:00",
    partySize: 4,
    firstName: "Erika",
    lastName: "Mustermann",
    email: uniqueEmail("guest"),
    phone: "0611 123456",
    ...overrides,
  };
}

const reserve = (slug: string, body: Record<string, unknown>) =>
  request(`/api/booking/${slug}/reserve`, { json: body });
const tokenOf = (url: string, param = "token") => new URL(url).searchParams.get(param)!;

/** What the cron does every minute: send whatever is still waiting. */
async function cron(): Promise<Record<string, number>> {
  const res = await request("/api/cron/events?job=push", { bearer: CRON_SECRET });
  expect(res.status, res.body).toBe(200);
  return res.json<{ mail: Record<string, number> }>().mail;
}

async function outbox(restaurantId: string): Promise<OutboxRow[]> {
  return db
    .select()
    .from(schema.restaurantMailOutbox)
    .where(eq(schema.restaurantMailOutbox.restaurantId, restaurantId))
    .orderBy(asc(schema.restaurantMailOutbox.id));
}

/** The outbox of a restaurant once nothing in it is waiting any more. */
async function settled(restaurantId: string): Promise<OutboxRow[]> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    await cron();
    const rows = await outbox(restaurantId);
    if (rows.every((r) => r.status !== "pending") || Date.now() > deadline) return rows;
    await new Promise((r) => setTimeout(r, 150));
  }
}

/** Mails to an address whose subject starts with one of the notice subjects. */
async function notices(to: string, subject: string): Promise<Mail[]> {
  return (await mailsTo(to)).filter((m) => m.subject.startsWith(subject));
}

async function replyToOf(mail: Mail): Promise<string[]> {
  const res = await fetch(`${MAILPIT_URL}/api/v1/message/${mail.id}`);
  const message = (await res.json()) as { ReplyTo?: { Address: string }[] | null };
  return (message.ReplyTo ?? []).map((r) => r.Address);
}

async function setSettings(jar: CookieJar, body: Record<string, unknown>): Promise<TestResponse> {
  return request("/api/admin/settings/notifications", { method: "PUT", jar, json: body });
}

beforeAll(async () => {
  await resetDb();
  requesting = await createOwnedRestaurant({ confirmationMode: "request", name: "Weinstube Probe" });
  instant = await createOwnedRestaurant({ name: "Mühle Probe" });
  strict = await createOwnedRestaurant({ requireEmailVerification: true });
  requestingJar = await login(requesting.owner.email, requesting.owner.password);
  instantJar = await login(instant.owner.email, instant.owner.password);
}, 120_000);

// ── Reservations ────────────────────────────────────────────────────

describe("a guest books online", () => {
  it("a request: one mail to the restaurant with what staff need and a link to the request", async () => {
    const body = guest({ notes: "Ein Kinderstuhl, bitte." });
    const res = await reserve(requesting.restaurant.slug, body);
    expect(res.status, res.body).toBe(201);
    const reservationId = res.json<{ id: string }>().id;

    const rows = await settled(requesting.restaurant.id);
    expect(rows.map((r) => [r.kind, r.entityId, r.status, r.recipientCount])).toEqual([
      ["reservation.request", reservationId, "sent", 1],
    ]);
    // Names and contact data are not stored in the queue.
    expect(JSON.stringify(rows)).not.toContain("Mustermann");

    const mail = await waitForMail({ to: requesting.restaurant.email!, subject: "Neue Anfrage" });
    expect(mail.subject).toMatch(/^Neue Anfrage: \w\w\., \d\d\.\d\d\., 18:00 Uhr, 4 Personen – Erika Mustermann$/);
    expect(mail.html).toContain("Neue Reservierungsanfrage");
    expect(mail.html).toContain("0611 123456");
    expect(mail.html).toContain(body.email);
    expect(mail.html).toContain("Ein Kinderstuhl, bitte.");
    // A text part as well, with the same facts.
    expect(mail.text).toContain("Neue Reservierungsanfrage");
    expect(mail.text).toContain("Erika Mustermann");
    expect(mail.text).not.toMatch(/<\/?(p|td|table)\b/);
    // An answer goes to the guest.
    expect(await replyToOf(mail)).toEqual([body.email]);

    const link = mailLink(mail, "/admin/open?");
    const query = new URL(link).searchParams;
    expect(query.get("r")).toBe(requesting.restaurant.id);
    expect(query.get("reservation")).toBe(reservationId);

    // Draining again sends nothing again.
    await cron();
    await cron();
    expect(await notices(requesting.restaurant.email!, "Neue Anfrage")).toHaveLength(1);

    // The guest got their own mail, and an answer to it goes to the restaurant.
    const toGuest = await waitForMail({ to: body.email, subject: "Reservierungsanfrage" });
    expect(await replyToOf(toGuest)).toEqual([requesting.restaurant.email]);
    expect(toGuest.text).toContain("Ihre Reservierungsanfrage liegt vor");
  });

  it("a reservation that is confirmed at once: one mail that says nothing has to be done", async () => {
    const body = guest({ time: "19:00", partySize: 2, lastName: "Sofort" });
    const res = await reserve(instant.restaurant.slug, body);
    expect(res.status, res.body).toBe(201);

    const rows = await settled(instant.restaurant.id);
    expect(rows.map((r) => [r.kind, r.status])).toEqual([["reservation.confirmed", "sent"]]);
    const mail = await waitForMail({ to: instant.restaurant.email!, subject: "Neue Reservierung" });
    expect(mail.subject).toContain("19:00 Uhr, 2 Personen – Erika Sofort");
    expect(mail.html).toContain("Sie m&uuml;ssen nichts tun");
    expect(mail.from).toContain("@");
  });

  it("the guest cancels through the manage link: the restaurant hears it once", async () => {
    const body = guest({ time: "20:00", partySize: 3, lastName: "Absage" });
    expect((await reserve(instant.restaurant.slug, body)).status).toBe(201);
    const confirmation = await waitForMail({ to: body.email, subject: "Reservierung bestätigt" });
    const token = tokenOf(toTestUrl(mailLink(confirmation, "/manage?token=")));

    const cancel = await request(`/api/booking/${instant.restaurant.slug}/manage`, { json: { token, action: "cancel" } });
    expect(cancel.status, cancel.body).toBe(200);
    // A second click cancels nothing more and mails nothing more.
    await request(`/api/booking/${instant.restaurant.slug}/manage`, { json: { token, action: "cancel" } });

    const rows = (await settled(instant.restaurant.id)).filter((r) => r.kind === "reservation.cancelled");
    expect(rows.map((r) => r.status)).toEqual(["sent"]);
    const mails = await notices(instant.restaurant.email!, "Storniert");
    expect(mails).toHaveLength(1);
    expect(mails[0].subject).toContain("20:00 Uhr, 3 Personen – Erika Absage");
    expect(mails[0].html).toContain("Ein Gast hat storniert");
  });

  it("nothing is sent for what staff enter, confirm or cancel themselves", async () => {
    const before = (await outbox(instant.restaurant.id)).length;
    const email = uniqueEmail("phone-guest");
    const created = await request("/api/admin/reservations", {
      jar: instantJar,
      json: {
        guestFirstName: "Theo",
        guestLastName: "Telefon",
        guestEmail: email,
        date: DATE,
        time: "12:00",
        partySize: 2,
        source: "phone",
        notifyGuest: false,
      },
    });
    expect(created.status, created.body).toBe(201);
    const id = created.json<{ id: string }>().id;
    const cancelled = await request(`/api/admin/reservations/${id}`, {
      method: "PATCH",
      jar: instantJar,
      json: { status: "cancelled", notifyGuest: false },
    });
    expect(cancelled.status, cancelled.body).toBe(200);

    await cron();
    expect(await outbox(instant.restaurant.id)).toHaveLength(before);
    expect((await mailsTo(instant.restaurant.email!)).some((m) => m.subject.includes("Telefon"))).toBe(false);
  });
});

// ── Confirmation by one click (H2-04, G-39) ─────────────────────────

describe("a booking that waits for the guest's confirmation", () => {
  it("opening the link confirms nothing and tells the restaurant nothing; the click does both", async () => {
    const body = guest({ lastName: "Wartend" });
    const res = await reserve(strict.restaurant.slug, body);
    expect(res.status, res.body).toBe(201);
    expect(res.json()).toMatchObject({ status: "pending", verificationRequired: true });
    const reservationId = res.json<{ id: string }>().id;

    const mail = await waitForMail({ to: body.email, subject: "Reservierung bestätigen" });
    expect(mail.html).toContain("mit einem Klick");
    const token = tokenOf(toTestUrl(mailLink(mail, "/verify?token=")));
    const path = `/api/booking/${strict.restaurant.slug}/verify`;

    // What a mail scanner does: open the link, several times.
    for (let i = 0; i < 3; i++) {
      const looked = await request(`${path}?token=${encodeURIComponent(token)}`);
      expect(looked.status, looked.body).toBe(200);
      expect(looked.json()).toEqual({
        valid: true,
        status: "awaiting_confirmation",
        reservation: { date: DATE, time: "18:00", partySize: 4 },
      });
    }
    const [verification] = await db
      .select()
      .from(schema.bookingVerifications)
      .where(eq(schema.bookingVerifications.reservationId, reservationId));
    expect(verification.verifiedAt).toBeNull();
    await cron();
    expect(await outbox(strict.restaurant.id)).toEqual([]);
    expect((await mailsTo(body.email)).map((m) => m.subject).some((s) => s.startsWith("Reservierung bestätigt –"))).toBe(false);

    // The click on the page.
    const confirmed = await request(path, { json: { token } });
    expect(confirmed.status, confirmed.body).toBe(200);
    expect(confirmed.json()).toEqual({ valid: true, status: "confirmed" });

    const rows = await settled(strict.restaurant.id);
    expect(rows.map((r) => [r.kind, r.entityId, r.status])).toEqual([["reservation.confirmed", reservationId, "sent"]]);
    await waitForMail({ to: strict.restaurant.email!, subject: "Neue Reservierung" });
    await waitForMail({ to: body.email, subject: "Reservierung bestätigt –" });

    // The link is used up, for a look and for a click.
    expect((await request(`${path}?token=${encodeURIComponent(token)}`)).json()).toMatchObject({
      valid: false,
      code: "ALREADY_VERIFIED",
    });
    expect((await request(path, { json: { token } })).json()).toMatchObject({ valid: false, code: "ALREADY_VERIFIED" });
  });

  it("answers junk without an error page", async () => {
    const path = `/api/booking/${strict.restaurant.slug}/verify`;
    expect((await request(path, { json: {} })).status).toBe(400);
    expect((await request(path, { json: { token: 5 } })).status).toBe(400);
    expect((await request(path, { json: { token: "nope" } })).json()).toMatchObject({ valid: false, code: "TOKEN_INVALID" });
    expect((await request(path, { method: "POST", body: "{", headers: { "Content-Type": "application/json" } })).status).toBe(400);
  });
});

// ── Settings ────────────────────────────────────────────────────────

describe("the settings", () => {
  it("start with everything on, to the restaurant's own address", async () => {
    const res = await request("/api/admin/settings/notifications", { jar: requestingJar });
    expect(res.status, res.body).toBe(200);
    expect(res.json()).toEqual({
      settings: {
        recipients: [],
        newRequest: true,
        newReservation: "each",
        guestCancellation: true,
        eventSignup: true,
        activityBooking: true,
      },
      maxRecipients: 3,
      fallback: { source: "restaurant", addresses: [requesting.restaurant.email] },
    });
  });

  it("refuse more than three addresses, junk and wrong types, and store nothing then", async () => {
    const four = await setSettings(requestingJar, { recipients: ["a@x.example", "b@x.example", "c@x.example", "d@x.example"] });
    expect(four.status).toBe(400);
    expect(four.json<{ errors: Record<string, string> }>().errors.recipients).toContain("Höchstens 3");
    expect((await setSettings(requestingJar, { recipients: ["kein-at-zeichen"] })).status).toBe(400);
    expect((await setSettings(requestingJar, { recipients: "a@x.example" })).status).toBe(400);
    expect((await setSettings(requestingJar, { newReservation: "weekly" })).status).toBe(400);
    expect((await setSettings(requestingJar, { newRequest: "ja" })).status).toBe(400);
    const rows = await db
      .select()
      .from(schema.restaurantNotificationSettings)
      .where(eq(schema.restaurantNotificationSettings.restaurantId, requesting.restaurant.id));
    expect(rows).toEqual([]);
  });

  it("are for people who may change the profile; a host may look", async () => {
    const host = await createUser({ role: "host", restaurantId: requesting.restaurant.id });
    const hostJar = await login(host.email, host.password);
    expect((await request("/api/admin/settings/notifications", { jar: hostJar })).status).toBe(200);
    expect((await setSettings(hostJar, { newRequest: false })).status).toBe(403);
    expect((await request("/api/admin/settings/notifications")).status).toBe(401);
  });

  it("send to the chosen addresses, each mail once to all of them, and write the change into the log", async () => {
    const first = uniqueEmail("theke");
    const second = uniqueEmail("chef");
    const saved = await setSettings(requestingJar, { recipients: [` ${first.toUpperCase()} `, second] });
    expect(saved.status, saved.body).toBe(200);
    expect(saved.json<{ settings: { recipients: string[] } }>().settings.recipients).toEqual([first, second]);

    const body = guest({ time: "17:00", lastName: "Zweifach" });
    expect((await reserve(requesting.restaurant.slug, body)).status).toBe(201);
    await settled(requesting.restaurant.id);

    const mail = await waitForMail({ to: first, subject: "Neue Anfrage" });
    expect(mail.to.sort()).toEqual([first, second].sort());
    expect(await notices(second, "Neue Anfrage")).toHaveLength(1);
    // Not to the profile address any more.
    expect((await mailsTo(requesting.restaurant.email!)).some((m) => m.subject.includes("Zweifach"))).toBe(false);

    const log = await auditOf(requesting.restaurant.id, "settings.notifications.updated");
    expect(log).toHaveLength(1);
    expect(log[0].actorName).toContain(requesting.owner.user.lastName);
    expect(JSON.stringify(log[0].changes)).toContain(first);

    // Saving the same again changes nothing and logs nothing.
    expect((await setSettings(requestingJar, { recipients: [first, second] })).status).toBe(200);
    expect(await auditOf(requesting.restaurant.id, "settings.notifications.updated")).toHaveLength(1);
    expect((await setSettings(requestingJar, { recipients: [] })).status).toBe(200);
  });

  it("switch single mails off: the booking is taken, the mail is not sent, and a request still is", async () => {
    expect((await setSettings(instantJar, { newReservation: "off" })).status).toBe(200);
    const body = guest({ time: "13:00", lastName: "Leise" });
    const res = await reserve(instant.restaurant.slug, body);
    expect(res.status, res.body).toBe(201);
    const reservationId = res.json<{ id: string }>().id;

    const row = (await settled(instant.restaurant.id)).find((r) => r.entityId === reservationId)!;
    expect([row.kind, row.status, row.reason]).toEqual(["reservation.confirmed", "skipped", "setting"]);
    await new Promise((r) => setTimeout(r, 500));
    expect((await mailsTo(instant.restaurant.email!)).some((m) => m.subject.includes("Leise"))).toBe(false);
    // The guest is not affected.
    await waitForMail({ to: body.email, subject: "Reservierung bestätigt" });

    // The cancellation of that reservation is still worth a mail.
    const confirmation = await waitForMail({ to: body.email, subject: "Reservierung bestätigt" });
    const token = tokenOf(toTestUrl(mailLink(confirmation, "/manage?token=")));
    expect((await request(`/api/booking/${instant.restaurant.slug}/manage`, { json: { token, action: "cancel" } })).status).toBe(200);
    await settled(instant.restaurant.id);
    expect((await notices(instant.restaurant.email!, "Storniert")).some((m) => m.subject.includes("Leise"))).toBe(true);

    expect((await setSettings(instantJar, { newReservation: "each" })).status).toBe(200);
  });

  it("fall back to the owners when the restaurant has no address of its own", async () => {
    const bare = await createOwnedRestaurant({ email: "" });
    const second = await createUser({ role: "restaurant_owner", restaurantId: bare.restaurant.id });
    await createUser({ role: "manager", restaurantId: bare.restaurant.id });
    const jar = await login(bare.owner.email, bare.owner.password);
    const shown = await request("/api/admin/settings/notifications", { jar });
    expect(shown.json<{ fallback: { source: string; addresses: string[] } }>().fallback).toEqual({
      source: "owners",
      addresses: [bare.owner.email, second.email],
    });

    const body = guest({ lastName: "Inhaberpost" });
    expect((await reserve(bare.restaurant.slug, body)).status).toBe(201);
    const [row] = await settled(bare.restaurant.id);
    expect([row.status, row.recipientCount]).toEqual(["sent", 2]);
    const mail = await waitForMail({ to: bare.owner.email, subject: "Neue Reservierung" });
    expect(mail.to.sort()).toEqual([bare.owner.email, second.email].sort());
  });
});

// ── Events and activities ───────────────────────────────────────────

describe("sign-ups and activity bookings", () => {
  it("an event sign-up and its cancellation by the guest", async () => {
    const home = await createOwnedRestaurant({ maxPartySize: 6 });
    const slug = home.restaurant.slug;
    const [event] = await db
      .insert(schema.events)
      .values({
        restaurantId: home.restaurant.id,
        title: "Weinabend",
        slug: "weinabend",
        startsAt: zonedDateTime(DATE, "19:00"),
        endsAt: zonedDateTime(DATE, "22:00"),
        published: true,
        signupEnabled: true,
        signupCapacity: 10,
      })
      .returning();
    const email = uniqueEmail("wein");
    const signup = () =>
      request(`/api/booking/${slug}/events/weinabend/signup`, {
        json: { firstName: "Vera", lastName: "Wein", email, partySize: 2, phone: "0171 5550100", notes: "Vegetarisch" },
      });
    expect((await signup()).status).toBe(200);
    // The same address again is answered like the first and adds nothing.
    expect((await signup()).status).toBe(200);

    let rows = await settled(home.restaurant.id);
    expect(rows.map((r) => [r.kind, r.status])).toEqual([["event.signup", "sent"]]);
    const created = await waitForMail({ to: home.restaurant.email!, subject: "Neue Anmeldung" });
    expect(created.subject).toBe("Neue Anmeldung: Weinabend, 2 Personen – Vera Wein");
    expect(created.html).toContain("2 von 10 Pl&auml;tzen");
    expect(created.html).toContain("Vegetarisch");
    expect(created.html).toContain("0171 5550100");
    expect(new URL(mailLink(created, "/admin/open?")).searchParams.get("event")).toBe(event.id);
    expect(await notices(home.restaurant.email!, "Neue Anmeldung")).toHaveLength(1);

    const toGuest = await waitForMail({ to: email, subject: "Anmeldung bestätigt" });
    expect(toGuest.html).toContain("weil eine Anmeldung zu einer Veranstaltung in Ihrem Namen erstellt wurde");
    const token = tokenOf(toTestUrl(mailLink(toGuest, "/manage?event_token=")), "event_token");
    const cancel = await request(`/api/booking/${slug}/manage`, { json: { event_token: token, action: "cancel" } });
    expect(cancel.status, cancel.body).toBe(200);

    rows = await settled(home.restaurant.id);
    expect(rows.map((r) => [r.kind, r.status])).toEqual([
      ["event.signup", "sent"],
      ["event.signup.cancelled", "sent"],
    ]);
    const gone = await waitForMail({ to: home.restaurant.email!, subject: "Anmeldung storniert" });
    expect(gone.html).toContain("0 von 10 Pl&auml;tzen");
  });

  it("an activity booking and its cancellation; with the mail switched off, neither", async () => {
    const home = await createOwnedRestaurant();
    const slug = home.restaurant.slug;
    const [resource] = await db
      .insert(schema.resources)
      .values({
        restaurantId: home.restaurant.id,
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
    const book = (time: string, email: string) => {
      const startsAt = zonedDateTime(DATE, time);
      return request(`/api/booking/${slug}/resources/book`, {
        json: {
          resourceId: resource.id,
          startsAt: startsAt.toISOString(),
          endsAt: new Date(startsAt.getTime() + 3_600_000).toISOString(),
          partySize: 6,
          firstName: "Karl",
          lastName: "Kegler",
          email,
        },
      });
    };

    const email = uniqueEmail("kegel");
    const booked = await book("15:00", email);
    expect(booked.status, booked.body).toBe(201);
    const pending = booked.json<{ booking: { status: string } }>().booking.status === "pending";
    await settled(home.restaurant.id);
    const created = await waitForMail({
      to: home.restaurant.email!,
      subject: pending ? "Neue Buchungsanfrage" : "Neue Buchung",
    });
    expect(created.subject).toContain("Kegelbahn");
    expect(created.subject).toContain("15:00–16:00 Uhr – Karl Kegler");

    const toGuest = await waitForMail({ to: email });
    expect(toGuest.html).toContain("weil eine Buchung in Ihrem Namen erstellt wurde");
    const token = tokenOf(toTestUrl(mailLink(toGuest, "/manage?resource_token=")), "resource_token");
    const cancel = await request(`/api/booking/${slug}/manage`, { json: { resource_token: token, action: "cancel" } });
    expect(cancel.status, cancel.body).toBe(200);
    await settled(home.restaurant.id);
    await waitForMail({ to: home.restaurant.email!, subject: "Buchung storniert" });

    // Switched off: the cancellation of a booking nobody heard about is not announced either.
    const jar = await login(home.owner.email, home.owner.password);
    expect((await setSettings(jar, { activityBooking: false })).status).toBe(200);
    const quiet = uniqueEmail("kegel");
    expect((await book("17:00", quiet)).status).toBe(201);
    const quietMail = await waitForMail({ to: quiet });
    const quietToken = tokenOf(toTestUrl(mailLink(quietMail, "/manage?resource_token=")), "resource_token");
    expect(
      (await request(`/api/booking/${slug}/manage`, { json: { resource_token: quietToken, action: "cancel" } })).status,
    ).toBe(200);
    const rows = await settled(home.restaurant.id);
    expect(rows.slice(-2).map((r) => [r.kind, r.status, r.reason])).toEqual([
      ["resource.booking", "skipped", "setting"],
      ["resource.booking.cancelled", "skipped", "setting"],
    ]);
  });
});

// ── Restaurants that are locked or paused ───────────────────────────

describe("a restaurant that is not in normal service", () => {
  it("locked by the platform: nothing about its guests is mailed", async () => {
    const home = await createOwnedRestaurant();
    const body = guest({ lastName: "Gesperrt" });
    expect((await reserve(home.restaurant.slug, body)).status).toBe(201);
    await settled(home.restaurant.id);
    const confirmation = await waitForMail({ to: body.email, subject: "Reservierung bestätigt" });
    const token = tokenOf(toTestUrl(mailLink(confirmation, "/manage?token=")));

    await db.update(schema.restaurants).set({ status: "suspended" }).where(eq(schema.restaurants.id, home.restaurant.id));
    // The guest's link still works, whatever the restaurant's state.
    const cancel = await request(`/api/booking/${home.restaurant.slug}/manage`, { json: { token, action: "cancel" } });
    if (cancel.status === 200) {
      const rows = await settled(home.restaurant.id);
      const last = rows[rows.length - 1];
      expect([last.kind, last.status, last.reason]).toEqual(["reservation.cancelled", "skipped", "locked"]);
    } else {
      // The route itself refuses while the restaurant is locked: then nothing is queued.
      expect((await outbox(home.restaurant.id)).some((r) => r.kind === "reservation.cancelled")).toBe(false);
    }
    await new Promise((r) => setTimeout(r, 500));
    expect(await notices(home.restaurant.email!, "Storniert")).toEqual([]);
  });

  it("booking page switched off: a guest's cancellation of an existing booking is still mailed", async () => {
    const home = await createOwnedRestaurant();
    const body = guest({ lastName: "Pause" });
    expect((await reserve(home.restaurant.slug, body)).status).toBe(201);
    const confirmation = await waitForMail({ to: body.email, subject: "Reservierung bestätigt" });
    const token = tokenOf(toTestUrl(mailLink(confirmation, "/manage?token=")));

    await db
      .update(schema.restaurants)
      .set({ bookingPageActive: false, overPlanLimit: true })
      .where(eq(schema.restaurants.id, home.restaurant.id));
    expect((await reserve(home.restaurant.slug, guest())).status).not.toBe(201);
    const cancel = await request(`/api/booking/${home.restaurant.slug}/manage`, { json: { token, action: "cancel" } });
    expect(cancel.status, cancel.body).toBe(200);
    await settled(home.restaurant.id);
    const mails = await notices(home.restaurant.email!, "Storniert");
    expect(mails).toHaveLength(1);
    expect(mails[0].subject).toContain("Erika Pause");
  });
});

// ── The link in the mails ───────────────────────────────────────────

describe("GET /admin/open", () => {
  it("makes the mail's restaurant the active one and opens the reservation on its day", async () => {
    const [reservation] = await db
      .select()
      .from(schema.reservations)
      .where(eq(schema.reservations.restaurantId, requesting.restaurant.id))
      .limit(1);
    const res = await request(`/admin/open?r=${requesting.restaurant.id}&reservation=${reservation.id}`, { jar: requestingJar });
    expect(res.status, res.body).toBe(303);
    expect(res.location).toBe(`/admin/reservations?date=${reservation.date}&reservation=${reservation.id}`);
    expect(res.setCookies.join(";")).toContain(`platzeo_restaurant=${requesting.owner.user.id}.${requesting.restaurant.id}`);

    const day = await request(`/admin/open?r=${requesting.restaurant.id}&date=${DATE}`, { jar: requestingJar });
    expect(day.location).toBe(`/admin/reservations?date=${DATE}`);
    const settings = await request(`/admin/open?r=${requesting.restaurant.id}&settings=notifications`, { jar: requestingJar });
    expect(settings.location).toBe("/admin/settings?tab=notifications");
  });

  it("opens nothing of a restaurant the person cannot open, and keeps the link through the login", async () => {
    const [foreign] = await db
      .select()
      .from(schema.reservations)
      .where(eq(schema.reservations.restaurantId, instant.restaurant.id))
      .limit(1);
    // Another restaurant: the dashboard of one's own, no cookie.
    const other = await request(`/admin/open?r=${instant.restaurant.id}&reservation=${foreign.id}`, { jar: requestingJar });
    expect(other.location).toBe("/admin/dashboard");
    expect(other.setCookies.join(";")).not.toContain("platzeo_restaurant=");
    // One's own restaurant, somebody else's reservation: the list, not the reservation.
    const mixed = await request(`/admin/open?r=${requesting.restaurant.id}&reservation=${foreign.id}`, { jar: requestingJar });
    expect(mixed.location).toBe("/admin/reservations");
    // Junk.
    expect((await request("/admin/open?r=abc&reservation=1", { jar: requestingJar })).location).toBe("/admin/dashboard");
    expect((await request(`/admin/open?r=${requesting.restaurant.id}&date=2026-13-45`, { jar: requestingJar })).location).toBe(
      "/admin/dashboard",
    );

    const path = `/admin/open?r=${requesting.restaurant.id}&reservation=${foreign.id}`;
    const signedOut = await request(path);
    expect(signedOut.status).toBe(307);
    const login = new URL(signedOut.location!, "http://x");
    expect(login.pathname).toBe("/login");
    expect(login.searchParams.get("callbackUrl")).toBe(path);
  });
});

// ── The drain itself, with a stand-in transport and a clock ─────────

describe("the mail queue", () => {
  type Drain = typeof import("@/lib/events/mail/drain");
  type AppDb = typeof import("@/lib/db");
  let drain: Drain;
  let appDb: AppDb;

  beforeAll(async () => {
    // The app's code in this process, on the test database (tests/setup/api.setup.ts).
    appDb = await import("@/lib/db");
    drain = await import("@/lib/events/mail/drain");
  });

  afterAll(async () => {
    const pool = (appDb.db as unknown as { $client: { end(o?: { timeout: number }): Promise<void> } }).$client;
    delete (globalThis as { dbClient?: unknown }).dbClient;
    await pool.end({ timeout: 5 }).catch(() => undefined);
  });

  it("a mail server that fails does not fail the booking, and the mail goes out once it works again", async () => {
    const home = await createOwnedRestaurant();
    // Hold the row back so the server process does not send it first.
    const body = guest({ lastName: "Ausfall" });
    const res = await reserve(home.restaurant.slug, body);
    expect(res.status, res.body).toBe(201);
    await settled(home.restaurant.id);
    await db
      .update(schema.restaurantMailOutbox)
      .set({ status: "pending", attempts: 0, nextAttemptAt: new Date(Date.now() - 1000), processedAt: null })
      .where(eq(schema.restaurantMailOutbox.restaurantId, home.restaurant.id));

    const sent: string[] = [];
    const down = await drain.drainRestaurantMail({ send: async () => false });
    expect(down).toMatchObject({ rows: 1, sent: 0, failed: 1 });
    let [row] = await outbox(home.restaurant.id);
    expect([row.status, row.attempts]).toEqual(["pending", 1]);
    expect(row.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 30_000);
    expect(row.lastError).toBeTruthy();

    // A transport that throws is no different, and nothing is due yet.
    const thrown = await drain.drainRestaurantMail({
      send: async () => {
        throw new Error("connection refused");
      },
    });
    expect(thrown.rows).toBe(0);

    const later = new Date(Date.now() + 5 * 60_000);
    const up = await drain.drainRestaurantMail({
      now: later,
      send: async (mail) => {
        sent.push(`${mail.to.join(",")} | ${mail.subject} | ${mail.replyTo}`);
        return true;
      },
    });
    expect(up).toMatchObject({ rows: 1, sent: 1, failed: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain(home.restaurant.email!);
    expect(sent[0]).toContain("Erika Ausfall");
    expect(sent[0]).toContain(body.email);
    [row] = await outbox(home.restaurant.id);
    expect([row.status, row.attempts]).toEqual(["sent", 2]);

    // And never again.
    await drain.drainRestaurantMail({ now: new Date(later.getTime() + 3_600_000), send: async () => { sent.push("again"); return true; } });
    expect(sent).toHaveLength(1);
  });

  it("the day-before nudge about an open request goes out even with the request mail off (MX-05)", async () => {
    const home = await createOwnedRestaurant({ confirmationMode: "request" });
    await db
      .insert(schema.restaurantNotificationSettings)
      .values({ restaurantId: home.restaurant.id, newRequest: false })
      .onConflictDoUpdate({ target: schema.restaurantNotificationSettings.restaurantId, set: { newRequest: false } });
    const res = await reserve(home.restaurant.slug, guest({ lastName: "Wartend" }));
    expect(res.status, res.body).toBe(201);
    const reservationId = res.json<{ id: string }>().id;
    const [routine] = await settled(home.restaurant.id);
    expect([routine.kind, routine.status, routine.reason]).toEqual(["reservation.request", "skipped", "setting"]);

    // What the reminder job queues the day before the visit (lib/reminders.ts).
    await db.insert(schema.restaurantMailOutbox).values({
      restaurantId: home.restaurant.id,
      kind: "reservation.request",
      entityId: reservationId,
      dedupeKey: `reservation.request:${reservationId}:day-before`,
      payload: { reminder: true },
      // The database counts microseconds, the queue's clock here milliseconds.
      nextAttemptAt: new Date(Date.now() - 1000),
    });
    const sent: string[] = [];
    await drain.drainRestaurantMail({
      send: async (mail) => {
        sent.push(`${mail.to.join(",")} | ${mail.subject}`);
        return true;
      },
    });
    const nudge = (await outbox(home.restaurant.id)).find((r) => r.dedupeKey.endsWith(":day-before"))!;
    expect([nudge.status, nudge.reason]).toEqual(["sent", null]);
    const mine = sent.filter((m) => m.includes("Wartend"));
    expect(mine).toHaveLength(1);
    expect(mine[0]).toContain(home.restaurant.email!);
  });

  it("gives a mail up after a day, and does not announce what is no longer true", async () => {
    const home = await createOwnedRestaurant({ confirmationMode: "request" });
    const res = await reserve(home.restaurant.slug, guest({ lastName: "Veraltet" }));
    const reservationId = res.json<{ id: string }>().id;
    await settled(home.restaurant.id);
    const requeue = () =>
      db
        .update(schema.restaurantMailOutbox)
        .set({ status: "pending", attempts: 0, nextAttemptAt: new Date(Date.now() - 1000), processedAt: null, reason: null })
        .where(eq(schema.restaurantMailOutbox.restaurantId, home.restaurant.id));

    // Staff confirmed the request before the mail could go out.
    await requeue();
    await db.update(schema.reservations).set({ status: "confirmed" }).where(eq(schema.reservations.id, reservationId));
    const sent: string[] = [];
    const send = async (mail: { subject: string }) => {
      sent.push(mail.subject);
      return true;
    };
    await drain.drainRestaurantMail({ send });
    let [row] = await outbox(home.restaurant.id);
    expect([row.status, row.reason]).toEqual(["skipped", "outdated"]);

    await requeue();
    await db.update(schema.reservations).set({ status: "pending" }).where(eq(schema.reservations.id, reservationId));
    await drain.drainRestaurantMail({ now: new Date(Date.now() + 25 * 3_600_000), send });
    [row] = await outbox(home.restaurant.id);
    expect(row.status).toBe("expired");
    expect(sent).toEqual([]);
  });

  it("the summary of the day: once, in the morning, instead of single mails", async () => {
    const home = await createOwnedRestaurant({ minAdvanceHours: 0 });
    const jar = await login(home.owner.email, home.owner.password);
    expect((await setSettings(jar, { newReservation: "daily" })).status).toBe(200);

    const today = todayStr();
    const [guestRow] = await db
      .insert(schema.guests)
      .values({ restaurantId: home.restaurant.id, firstName: "Tom", lastName: "Tagesgast", email: uniqueEmail("tag") })
      .returning();
    await db.insert(schema.reservations).values([
      { restaurantId: home.restaurant.id, guestId: guestRow.id, tableId: home.tables[0].id, date: today, time: "19:30", partySize: 2, status: "confirmed", notes: "Geburtstag" },
      { restaurantId: home.restaurant.id, guestId: guestRow.id, date: today, time: "12:00", partySize: 5, status: "pending" },
      { restaurantId: home.restaurant.id, guestId: guestRow.id, date: today, time: "13:00", partySize: 3, status: "cancelled" },
      { restaurantId: home.restaurant.id, guestId: guestRow.id, date: addDaysStr(today, 1), time: "18:00", partySize: 9, status: "confirmed" },
    ]);

    // A single reservation is not mailed in this mode.
    const online = await reserve(home.restaurant.slug, guest({ date: DATE, lastName: "Einzeln" }));
    expect(online.status, online.body).toBe(201);
    const single = (await settled(home.restaurant.id)).find((r) => r.kind === "reservation.confirmed")!;
    expect([single.status, single.reason]).toEqual(["skipped", "setting"]);

    const at = (time: string) => zonedDateTime(today, time);
    const mine = async () => (await outbox(home.restaurant.id)).filter((r) => r.kind === "summary.daily");
    // The server's own cron call above may have queued today's summary
    // already, depending on the time of day this test runs at. Start clean.
    await db
      .delete(schema.restaurantMailOutbox)
      .where(and(eq(schema.restaurantMailOutbox.restaurantId, home.restaurant.id), eq(schema.restaurantMailOutbox.kind, "summary.daily")));
    // Too early, and too late in the day.
    await drain.queueDailySummaries(at("06:59"));
    await drain.queueDailySummaries(at("12:00"));
    expect(await mine()).toEqual([]);

    await drain.queueDailySummaries(at("07:00"));
    await drain.queueDailySummaries(at("07:01"));
    await drain.queueDailySummaries(at("09:30"));
    expect((await mine()).map((r) => [r.status, r.dedupeKey])).toEqual([["pending", `summary.daily:${today}`]]);

    // The drain's clock: today, and not before the row was queued just now.
    const drainAt = (time: string) => new Date(Math.max(at(time).getTime(), Date.now() + 1000));
    const sent: { subject: string; html: string; to: string[] }[] = [];
    await drain.drainRestaurantMail({
      now: drainAt("07:02"),
      send: async (mail) => {
        if (mail.to.includes(home.restaurant.email!)) sent.push(mail);
        return true;
      },
    });
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toMatch(/^Heute, \w\w\., \d\d\.\d\d\.: 2 Reservierungen, 7 Gäste$/);
    expect(sent[0].html).toContain("Eine Anfrage wartet");
    expect(sent[0].html).toContain("Geburtstag");
    expect(sent[0].html.indexOf("12:00 Uhr")).toBeLessThan(sent[0].html.indexOf("19:30 Uhr"));
    expect(sent[0].html).not.toContain("13:00 Uhr");
    expect((await mine()).map((r) => r.status)).toEqual(["sent"]);

    // A day without reservations gets no mail.
    const empty = await createOwnedRestaurant();
    await db.insert(schema.restaurantNotificationSettings).values({ restaurantId: empty.restaurant.id, newReservation: "daily" });
    await drain.queueDailySummaries(at("08:00"));
    await drain.drainRestaurantMail({ now: drainAt("08:01"), send: async () => true });
    const [none] = await db
      .select()
      .from(schema.restaurantMailOutbox)
      .where(and(eq(schema.restaurantMailOutbox.restaurantId, empty.restaurant.id), eq(schema.restaurantMailOutbox.kind, "summary.daily")));
    expect([none.status, none.reason]).toEqual(["skipped", "empty"]);
  });

  it("is pruned after thirty days", async () => {
    const [old] = await db
      .insert(schema.restaurantMailOutbox)
      .values({
        restaurantId: instant.restaurant.id,
        kind: "reservation.confirmed",
        dedupeKey: "old-row",
        status: "sent",
        createdAt: new Date(Date.now() - 31 * 86_400_000),
      })
      .returning();
    const res = await request("/api/cron/events?job=prune", { bearer: CRON_SECRET });
    expect(res.status, res.body).toBe(200);
    expect(res.json<{ restaurantMail: number }>().restaurantMail).toBeGreaterThanOrEqual(1);
    const left = await db.select().from(schema.restaurantMailOutbox).where(eq(schema.restaurantMailOutbox.id, old.id));
    expect(left).toEqual([]);
  });
});
