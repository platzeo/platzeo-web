/**
 * S2CE-1: a confirmation that staff take back.
 *
 * "Rückgängig" after "Bestätigen" in the admin (and the way back to a
 * request in the staff app, which calls the same route) set the reservation
 * to "pending" again without a word to the guest, who kept a mail saying it
 * was confirmed. The confirmation mail is sent at once when staff confirm
 * (there is no outbox that could still withdraw it), so the guest now gets
 * a short mail that the reservation is not confirmed yet, in the language of
 * the booking. The same for an event sign-up and an activity booking that
 * staff set from "Bestätigt" back to "Offen".
 *
 * And where no confirmation went out, nothing goes out on the way back
 * either: a guest without an address, or a caller that says
 * `notifyGuest: false`.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr, zonedDateTime } from "@/lib/dates";
import "../helpers/billing";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { guestMailSettled } from "../helpers/events";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";
import { expectNoMail, mailsTo, waitForMail } from "../helpers/mailpit";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

let house: OwnedRestaurant;
let owner: CookieJar;

const DATE = addDaysStr(todayStr(), 4);
let slot = 0;

beforeAll(async () => {
  await resetDb();
  house = await createOwnedRestaurant({ name: "Zum Rückweg", phone: "+49 40 765432" });
  owner = await login(house.owner.email, house.owner.password);
}, 120_000);

async function guest(email: string) {
  const [row] = await db
    .insert(schema.guests)
    .values({ restaurantId: house.restaurant.id, firstName: "Erika", lastName: "Mustermann", email, phone: "" })
    .returning();
  return row;
}

/** An open request of a guest, as the booking page leaves it. */
async function request_(options: { lang?: "de" | "en"; email?: string; source?: "online" | "walkin" } = {}) {
  const email = options.email ?? uniqueEmail("undo");
  const g = await guest(email);
  const time = `${12 + Math.floor(slot / 2)}:${slot % 2 ? "30" : "00"}`;
  slot += 1;
  const [row] = await db
    .insert(schema.reservations)
    .values({
      restaurantId: house.restaurant.id,
      guestId: g.id,
      date: DATE,
      time,
      partySize: 3,
      status: "pending",
      source: options.source ?? "online",
      lang: options.lang ?? null,
    })
    .returning();
  return { id: row.id, email };
}

const patch = (id: string, json: Json) =>
  request(`/api/admin/reservations/${id}`, { method: "PATCH", jar: owner, json });

describe("a reservation confirmed and taken back (S2CE-1)", () => {
  it("German: the guest hears that the confirmation does not hold yet", async () => {
    const r = await request_({ lang: "de" });
    const yes = await patch(r.id, { status: "confirmed" });
    expect(yes.json<Json>(), yes.body).toMatchObject({ status: "confirmed", guestNotified: "confirmed" });
    await waitForMail({ to: r.email, subject: "Reservierung bestätigt" });

    const back = await patch(r.id, { status: "pending" });
    expect(back.status, back.body).toBe(200);
    expect(back.json<Json>()).toMatchObject({ status: "pending", guestNotified: "unconfirmed" });
    const mail = await waitForMail({ to: r.email, subject: "noch nicht bestätigt" });
    expect(mail.subject).toBe("Ihre Reservierung ist noch nicht bestätigt – Zum Rückweg");
    expect(mail.text).toContain("Guten Tag Erika Mustermann,");
    expect(mail.text).toContain("hat die Bestätigung Ihrer Reservierung zurückgenommen");
    expect(mail.text).toContain("Das Restaurant meldet sich bei Ihnen");
    expect(mail.text).toMatch(/\d{2}:\d{2} Uhr/);
    expect(mail.text).toContain("3");
    expect(mail.html).not.toContain("Dear ");
    // The confirmation, then this one: nothing else.
    await guestMailSettled();
    expect((await mailsTo(r.email)).map((m) => m.subject).sort()).toEqual([
      "Ihre Reservierung ist noch nicht bestätigt – Zum Rückweg",
      "Reservierung bestätigt – Zum Rückweg",
    ]);
  });

  it("English: the same in the language of the booking", async () => {
    const r = await request_({ lang: "en" });
    expect((await patch(r.id, { status: "confirmed" })).json<Json>()).toMatchObject({ guestNotified: "confirmed" });
    await waitForMail({ to: r.email, subject: "Reservation confirmed" });

    const back = await patch(r.id, { status: "pending" });
    expect(back.json<Json>(), back.body).toMatchObject({ status: "pending", guestNotified: "unconfirmed" });
    const mail = await waitForMail({ to: r.email, subject: "not confirmed yet" });
    expect(mail.subject).toBe("Your reservation is not confirmed yet – Zum Rückweg");
    expect(mail.text).toContain("Dear Erika Mustermann,");
    expect(mail.text).toContain("has taken back the confirmation of your reservation");
    expect(mail.text).toContain("The restaurant will get back to you");
    expect(mail.text).not.toContain(" Uhr");
    expect(mail.html).not.toContain("Guten Tag");
  });

  it("sends nothing on the way back where no confirmation went out", async () => {
    // The caller tells the guest itself, both times.
    const quiet = await request_({ lang: "de" });
    expect((await patch(quiet.id, { status: "confirmed", notifyGuest: false })).json<Json>()).toMatchObject({
      guestNotified: null,
    });
    const quietBack = await patch(quiet.id, { status: "pending", notifyGuest: false });
    expect(quietBack.json<Json>(), quietBack.body).toMatchObject({ status: "pending", guestNotified: null });

    // A guest without an address.
    const none = await request_({ email: `tel-0611${Date.now()}-erika@platzeo.invalid` });
    await patch(none.id, { status: "confirmed" });
    const noneBack = await patch(none.id, { status: "pending" });
    expect(noneBack.json<Json>(), noneBack.body).toMatchObject({ status: "pending", guestNotified: null });

    await expectNoMail(quiet.email);
  });
});

describe("a sign-up and an activity booking set back to open (S2CE-1)", () => {
  async function event(title: string) {
    const startsAt = zonedDateTime(addDaysStr(todayStr(), 9), "19:00");
    const [row] = await db
      .insert(schema.events)
      .values({
        restaurantId: house.restaurant.id,
        title,
        slug: `${title.toLowerCase().replace(/\W+/g, "-")}-${Date.now()}`,
        startsAt,
        endsAt: zonedDateTime(addDaysStr(todayStr(), 9), "22:00"),
        published: true,
        signupEnabled: true,
      })
      .returning();
    return row;
  }

  for (const lang of ["de", "en"] as const) {
    it(`${lang}: a confirmed sign-up set back to open tells the guest`, async () => {
      const ev = await event(`Weinabend ${lang}`);
      const [signup] = await db
        .insert(schema.eventSignups)
        .values({
          eventId: ev.id,
          firstName: "Greta",
          lastName: "Gast",
          email: uniqueEmail("undo-signup"),
          phone: "",
          partySize: 2,
          status: "confirmed",
          lang,
        })
        .returning();
      const res = await request(`/api/admin/events/${ev.id}/signups/${signup.id}`, {
        method: "PUT",
        jar: owner,
        json: { status: "pending" },
      });
      expect(res.status, res.body).toBe(200);
      expect(res.json<Json>().guestNotified).toBe(true);
      const mail = await waitForMail({
        to: signup.email,
        subject: lang === "de" ? "Ihre Anmeldung ist noch nicht bestätigt" : "Your sign-up is not confirmed yet",
      });
      expect(mail.subject).toContain(ev.title);
      expect(mail.text).toContain(lang === "de" ? "19:00–22:00 Uhr" : "19:00–22:00");
      expect(mail.text).toContain(lang === "de" ? "Guten Tag Greta Gast," : "Dear Greta Gast,");
    });

    it(`${lang}: a confirmed activity booking set back to open tells the guest`, async () => {
      const [lane] = await db
        .insert(schema.resources)
        .values({ restaurantId: house.restaurant.id, name: `Kegelbahn ${lang}`, quantity: 1, maxPartySize: 6 })
        .returning();
      const email = uniqueEmail("undo-activity");
      const g = await guest(email);
      const startsAt = zonedDateTime(addDaysStr(todayStr(), 7), "17:00");
      const [booking] = await db
        .insert(schema.resourceBookings)
        .values({
          restaurantId: house.restaurant.id,
          resourceId: lane.id,
          guestId: g.id,
          startsAt,
          endsAt: new Date(startsAt.getTime() + 2 * 3_600_000),
          partySize: 4,
          status: "confirmed",
          lang,
        })
        .returning();
      const res = await request(`/api/admin/resource-bookings/${booking.id}`, {
        method: "PATCH",
        jar: owner,
        json: { status: "pending" },
      });
      expect(res.status, res.body).toBe(200);
      expect(res.json<Json>().guestNotified).toBe(true);
      const mail = await waitForMail({
        to: email,
        subject: lang === "de" ? "Ihre Buchung ist noch nicht bestätigt" : "Your booking is not confirmed yet",
      });
      expect(mail.subject).toContain(`Kegelbahn ${lang}`);
      expect(mail.text).toContain(lang === "de" ? "17:00–19:00 Uhr" : "17:00–19:00");
    });
  }
});
