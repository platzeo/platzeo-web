/**
 * The bookings of an archived restaurant (findings V2M-A4, FA-4, LA-04):
 *
 *  - owner, manager, host and a paired device still read what their role
 *    shows and confirm and cancel the bookings that exist; a new reservation,
 *    a new sign-up, a new activity booking and every other write are refused;
 *  - the second answer of the archive question cancels everything that lies
 *    ahead and mails each guest once per booking (reservations, event
 *    sign-ups, activity bookings);
 *  - the reminder cron: reminded in an archived restaurant that kept its
 *    bookings and in a paused one, nothing for cancelled bookings, nothing
 *    while the platform has locked the restaurant, and the expiry of
 *    unconfirmed bookings keeps running everywhere.
 *
 * The HTTP parts run against the test server. The cron runs in the test
 * process with a clock the test sets (as in reminders.api.test.ts).
 */
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr } from "@/lib/dates";
import { forgetLogins, login } from "../helpers/auth";
import { createOrg, createOrgRestaurant, usageRow } from "../helpers/billing";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail, uniqueSlug } from "../helpers/env";
import { auditMark, auditSince, guestMailSettled } from "../helpers/events";
import { createPlatformAdmin, createUser, type TestUser } from "../helpers/fixtures";
import { request, type CookieJar, type TestResponse } from "../helpers/http";
import { mailsTo, waitForMail } from "../helpers/mailpit";
import { createScopedApiKey, pairDevice } from "../helpers/roles";

const reminders = await import("@/lib/reminders");

type Restaurant = typeof schema.restaurants.$inferSelect;
type Reservation = typeof schema.reservations.$inferSelect;

const json = <T = Record<string, unknown>>(res: TestResponse) => res.json<T>();
const archive = (jar: CookieJar, id: string, body: unknown = { confirm: true }) =>
  request(`/api/platform/restaurants/${id}/archive`, { method: "POST", jar, json: body });
const subjects = async (to: string) => {
  await guestMailSettled();
  return (await mailsTo(to)).map((m) => m.subject).sort();
};
const reservationRow = async (id: string) =>
  (await db.select().from(schema.reservations).where(eq(schema.reservations.id, id)))[0];

async function member(restaurantId: string, role: "restaurant_owner" | "manager" | "host", orgId: string) {
  const user = await createUser({ role: "viewer", orgId, lastName: role });
  await db.insert(schema.userRestaurants).values({ userId: user.user.id, restaurantId, role });
  return user;
}

async function guestOf(restaurantId: string, name: string, email: string = uniqueEmail(name)) {
  const [guest] = await db
    .insert(schema.guests)
    .values({ restaurantId, firstName: "Gast", lastName: name, email, phone: "+49 30 555000" })
    .returning();
  return guest;
}

async function reservationOf(
  restaurantId: string,
  name: string,
  values: Partial<typeof schema.reservations.$inferInsert> = {},
): Promise<{ row: Reservation; email: string }> {
  const guest = await guestOf(restaurantId, name);
  const [row] = await db
    .insert(schema.reservations)
    .values({
      restaurantId,
      guestId: guest.id,
      date: addDaysStr(todayStr(), 3),
      time: "19:00",
      partySize: 2,
      status: "confirmed",
      source: "online",
      ...values,
    })
    .returning();
  return { row, email: guest.email };
}

/** An event in a week and an activity, for the two other kinds of booking. */
async function extras(restaurantId: string) {
  const inAWeek = new Date(Date.now() + 7 * 86_400_000);
  inAWeek.setUTCSeconds(0, 0);
  const [event] = await db
    .insert(schema.events)
    .values({
      restaurantId,
      title: "Weinabend",
      slug: uniqueSlug("event"),
      startsAt: inAWeek,
      endsAt: new Date(inAWeek.getTime() + 3 * 3_600_000),
    })
    .returning();
  const [category] = await db
    .insert(schema.resourceCategories)
    .values({ restaurantId, name: "Kegelbahn", slug: uniqueSlug("cat") })
    .returning();
  const [resource] = await db
    .insert(schema.resources)
    .values({ restaurantId, name: "Bahn 1", categoryId: category.id })
    .returning();
  const signup = async (name: string, email: string = uniqueEmail(name)) =>
    (
      await db
        .insert(schema.eventSignups)
        .values({ eventId: event.id, firstName: "Gast", lastName: name, email, partySize: 2, status: "confirmed" })
        .returning()
    )[0];
  const booking = async (name: string, status: "pending" | "confirmed" = "confirmed") => {
    const guest = await guestOf(restaurantId, name);
    const [row] = await db
      .insert(schema.resourceBookings)
      .values({
        restaurantId,
        resourceId: resource.id,
        guestId: guest.id,
        startsAt: inAWeek,
        endsAt: new Date(inAWeek.getTime() + 3_600_000),
        status,
      })
      .returning();
    return { row, email: guest.email };
  };
  return { event, resource, signup, booking, inAWeek };
}

/** A Pro organisation with its owner, two restaurants, and staff and a device in the first. */
async function world() {
  const org = await createOrg({ plan: "pro" });
  const first = (await createOrgRestaurant(org.id, { name: `Erstes Haus ${uniqueSlug("a")}` })).restaurant;
  const second = (await createOrgRestaurant(org.id, { name: `Zweites Haus ${uniqueSlug("b")}` })).restaurant;
  const orgOwner = await createUser({ role: "org_owner", orgId: org.id });
  const owner = await member(first.id, "restaurant_owner", org.id);
  const manager = await member(first.id, "manager", org.id);
  const host = await member(first.id, "host", org.id);
  const device = await pairDevice(host.user.id, first.id);
  forgetLogins();
  return { org, first, second, orgOwner, owner, manager, host, device, orgOwnerJar: await login(orgOwner.email, orgOwner.password) };
}

let admin: TestUser;
let adminJar: CookieJar;

beforeAll(async () => {
  await resetDb();
  forgetLogins();
  admin = await createPlatformAdmin();
  adminJar = await login(admin.email, admin.password);
}, 120_000);

describe("an archived restaurant that kept its bookings", () => {
  it("owner, manager, host and a device confirm and cancel; a new reservation and every other write are refused", async () => {
    const w = await world();
    const table = (await db.select().from(schema.tables).where(eq(schema.tables.restaurantId, w.first.id)))[0];
    const actors = [
      { name: "owner", auth: { jar: await login(w.owner.email, w.owner.password) } },
      { name: "manager", auth: { jar: await login(w.manager.email, w.manager.password) } },
      { name: "host", auth: { jar: await login(w.host.email, w.host.password) } },
      { name: "device", auth: { bearer: w.device.token } },
    ];
    const work = [];
    for (const actor of actors) {
      work.push({
        actor,
        request: await reservationOf(w.first.id, `anfrage-${actor.name}`, { status: "pending" }),
        booked: await reservationOf(w.first.id, `gebucht-${actor.name}`),
      });
    }

    expect((await archive(w.orgOwnerJar, w.first.id)).status).toBe(200);

    for (const { actor, request: open, booked } of work) {
      const who = actor.name;
      // What the role reads is still there.
      const list = await request(`/api/admin/reservations?date=${open.row.date}`, actor.auth);
      expect(list.status, `${who} list`).toBe(200);
      expect((await request("/api/admin/tables", actor.auth)).status, `${who} tables`).toBe(200);

      const confirmed = await request(`/api/admin/reservations/${open.row.id}`, {
        method: "PATCH",
        ...actor.auth,
        json: { status: "confirmed" },
      });
      expect(confirmed.status, `${who} confirm: ${confirmed.body}`).toBe(200);
      expect(json(confirmed)).toMatchObject({ status: "confirmed", guestNotified: "confirmed" });
      await waitForMail({ to: open.email, subject: "Reservierung bestätigt" });

      const cancelled = await request(`/api/admin/reservations/${booked.row.id}`, {
        method: "PATCH",
        ...actor.auth,
        json: { status: "cancelled" },
      });
      expect(cancelled.status, `${who} cancel: ${cancelled.body}`).toBe(200);
      expect(json(cancelled)).toMatchObject({ status: "cancelled", guestNotified: "cancelled" });
      await waitForMail({ to: booked.email, subject: "Reservierung storniert" });
      expect(await subjects(booked.email)).toHaveLength(1);

      // Notes and time can still be corrected on a booking that exists.
      const edited = await request(`/api/admin/reservations/${open.row.id}`, {
        method: "PATCH",
        ...actor.auth,
        json: { notes: "Kommt etwas später" },
      });
      expect(edited.status, `${who} edit`).toBe(200);

      // Nothing new, and nothing else.
      const created = await request("/api/admin/reservations", {
        method: "POST",
        ...actor.auth,
        json: {
          date: addDaysStr(todayStr(), 4),
          time: "18:00",
          partySize: 2,
          firstName: "Neu",
          lastName: "Gast",
          email: uniqueEmail("neu"),
        },
      });
      expect(created.status, `${who} create`).toBe(403);
      expect(json(created)).toMatchObject({ code: "RESTAURANT_ARCHIVED", readOnly: true });
      const tableWrite = await request(`/api/admin/tables/${table.id}`, { method: "PUT", ...actor.auth, json: { status: "free" } });
      expect(tableWrite.status, `${who} table`).toBe(403);
      expect(json(tableWrite)).toMatchObject({ code: "RESTAURANT_ARCHIVED" });
    }
    const all = await db.select().from(schema.reservations).where(eq(schema.reservations.restaurantId, w.first.id));
    expect(all).toHaveLength(8);
    expect(all.filter((r) => r.status === "confirmed")).toHaveLength(4);
    expect(all.filter((r) => r.status === "cancelled")).toHaveLength(4);

    // What the admin and the staff app are told.
    const me = json<{ restaurant: { archived: string }; permissions: string[] }>(
      await request("/api/admin/me", actors[2].auth),
    );
    expect(me.restaurant.archived).toBe("read_only");
    expect(me.permissions).toEqual(expect.arrayContaining(["reservations.read", "reservations.status", "reservations.cancel"]));
    expect(me.permissions).not.toContain("reservations.create");
    expect(me.permissions).not.toContain("tables.set_status");
    expect(me.permissions).not.toContain("billing.manage");

    const session = await request("/api/admin/staff-app/session", { bearer: w.device.token });
    expect(session.status).toBe(200);
    const app = json<{ restaurant: { archived: boolean; locked: boolean }; permissions: string[] }>(session);
    expect(app.restaurant).toMatchObject({ archived: true, locked: false });
    expect(app.permissions).toEqual(
      expect.arrayContaining(["reservations.read", "reservations.status", "reservations.update", "reservations.cancel"]),
    );
    expect(app.permissions).not.toContain("reservations.create");

    // The public API stays closed.
    const key = await createScopedApiKey(w.first.id, ["api.restaurants.read", "api.availability.read"]);
    const info = await request(`/api/v1/restaurant/${w.first.slug}/info`, { apiKey: key.key });
    expect(info.status).toBe(403);
    expect(json(info)).toMatchObject({ code: "RESTAURANT_ARCHIVED" });

    // A restaurant that is not archived says so too.
    const ownerSecond = await member(w.second.id, "host", w.org.id);
    const live = await pairDevice(ownerSecond.user.id, w.second.id);
    const liveSession = json<{ restaurant: { archived: boolean }; permissions: string[] }>(
      await request("/api/admin/staff-app/session", { bearer: live.token }),
    );
    expect(liveSession.restaurant.archived).toBe(false);
    expect(liveSession.permissions).toContain("reservations.create");
  });

  it("a team member's tablet can still be paired, so the bookings that exist can be worked on (S2SC-07)", async () => {
    const w = await world();
    expect((await archive(w.orgOwnerJar, w.first.id)).status).toBe(200);
    const ownerJar = await login(w.owner.email, w.owner.password);

    const me = json<{ permissions: string[] }>(await request("/api/admin/me", { jar: ownerJar }));
    expect(me.permissions).toEqual(expect.arrayContaining(["devices.pair", "devices.manage"]));

    const paired = await request("/api/admin/staff-app/generate", { method: "POST", jar: ownerJar, json: { userId: w.manager.user.id } });
    expect(paired.status, paired.body).toBe(200);

    // A device still cannot mint logins, archived or not.
    const byDevice = await request("/api/admin/staff-app/generate", {
      method: "POST",
      bearer: w.device.token,
      json: { userId: w.host.user.id },
    });
    expect(byDevice.status).toBe(403);
  });

  it("event sign-ups and activity bookings can be changed and cancelled, not entered or deleted", async () => {
    const w = await world();
    const x = await extras(w.first.id);
    const signup = await x.signup("anmeldung");
    const pendingBooking = await x.booking("bahn-anfrage", "pending");
    const booking = await x.booking("bahn");
    const managerJar = await login(w.manager.email, w.manager.password);

    expect((await archive(w.orgOwnerJar, w.first.id)).status).toBe(200);

    for (const auth of [{ jar: managerJar }, { bearer: w.device.token }]) {
      const who = "jar" in auth ? "manager" : "device";
      // Entering and deleting are refused, with the sentence that says what is left.
      const newSignup = await request(`/api/admin/events/${x.event.id}/signups`, {
        method: "POST",
        ...auth,
        json: { firstName: "Neu", lastName: "Gast", email: uniqueEmail("neu"), partySize: 2 },
      });
      expect(newSignup.status, `${who} new sign-up`).toBe(403);
      expect(json(newSignup)).toMatchObject({ code: "RESTAURANT_ARCHIVED", readOnly: true });
      expect(json<{ error: string }>(newSignup).error).toContain("neue lassen sich nicht eintragen");
      const dropSignup = await request(`/api/admin/events/${x.event.id}/signups/${signup.id}`, { method: "DELETE", ...auth });
      expect(dropSignup.status, `${who} delete sign-up`).toBe(403);
      const newBooking = await request("/api/admin/resource-bookings", {
        method: "POST",
        ...auth,
        json: {
          resourceId: x.resource.id,
          startsAt: new Date(x.inAWeek.getTime() + 86_400_000).toISOString(),
          durationMinutes: 60,
          partySize: 2,
          firstName: "Neu",
          lastName: "Gast",
        },
      });
      expect(newBooking.status, `${who} new booking`).toBe(403);
      expect(json(newBooking)).toMatchObject({ code: "RESTAURANT_ARCHIVED" });
      const dropBooking = await request(`/api/admin/resource-bookings/${booking.row.id}`, { method: "DELETE", ...auth });
      expect(dropBooking.status, `${who} delete booking`).toBe(403);
      // The event itself cannot be changed either.
      const editEvent = await request(`/api/admin/events/${x.event.id}`, { method: "PUT", ...auth, json: { title: "Anders" } });
      expect(editEvent.status, `${who} edit event`).toBe(403);
    }

    // The manager confirms a request and cancels a booking; the device cancels the sign-up.
    const confirmed = await request(`/api/admin/resource-bookings/${pendingBooking.row.id}`, {
      method: "PATCH",
      jar: managerJar,
      json: { status: "confirmed" },
    });
    expect(confirmed.status, confirmed.body).toBe(200);
    expect(json(confirmed)).toMatchObject({ status: "confirmed", guestNotified: true });
    const cancelled = await request(`/api/admin/resource-bookings/${booking.row.id}`, {
      method: "PATCH",
      jar: managerJar,
      json: { status: "cancelled" },
    });
    expect(cancelled.status, cancelled.body).toBe(200);
    expect(json(cancelled)).toMatchObject({ status: "cancelled", guestNotified: true });
    expect(await subjects(booking.email)).toEqual(["Ihre Buchung wurde storniert – Bahn 1"]);

    const signupCancelled = await request(`/api/admin/events/${x.event.id}/signups/${signup.id}`, {
      method: "PUT",
      bearer: w.device.token,
      json: { status: "cancelled" },
    });
    expect(signupCancelled.status, signupCancelled.body).toBe(200);
    expect(json(signupCancelled)).toMatchObject({ status: "cancelled", guestNotified: true });
    expect(await subjects(signup.email)).toEqual(["Ihre Anmeldung wurde storniert – Weinabend"]);

    // Nothing was added or removed.
    expect(await db.select().from(schema.eventSignups).where(eq(schema.eventSignups.eventId, x.event.id))).toHaveLength(1);
    expect(
      await db.select().from(schema.resourceBookings).where(eq(schema.resourceBookings.restaurantId, w.first.id)),
    ).toHaveLength(2);
  });
});

describe("archiving with the bookings that lie ahead cancelled", () => {
  it("cancels reservations, sign-ups and activity bookings, mails each guest once per booking and gives the plan's units back", async () => {
    const w = await world();
    const x = await extras(w.first.id);

    // One booking through the booking page, so it counts against the plan.
    const onlineEmail = uniqueEmail("online");
    const online = await request(`/api/booking/${w.first.slug}/reserve`, {
      json: {
        date: addDaysStr(todayStr(), 2),
        time: "18:00",
        partySize: 2,
        firstName: "Olga",
        lastName: "Online",
        email: onlineEmail,
        phone: "+49 170 0000000",
      },
    });
    expect(online.status, online.body).toBe(201);
    await waitForMail({ to: onlineEmail });
    expect((await usageRow(w.org.id))?.used).toBe(1);

    const confirmed = await reservationOf(w.first.id, "bestaetigt");
    const pending = await reservationOf(w.first.id, "anfrage", { status: "pending" });
    const noAddress = await reservationOf(w.first.id, "ohne-adresse", { source: "phone" });
    await db
      .update(schema.guests)
      .set({ email: `tel-${noAddress.row.id}@platzeo.invalid` })
      .where(eq(schema.guests.id, noAddress.row.guestId));
    const [placeholder] = await db.select().from(schema.guests).where(eq(schema.guests.id, noAddress.row.guestId));
    const alreadyCancelled = await reservationOf(w.first.id, "schon-storniert", { status: "cancelled" });
    const past = await reservationOf(w.first.id, "vorbei", { date: addDaysStr(todayStr(), -2), status: "completed" });
    const yesterday = await reservationOf(w.first.id, "gestern", { date: addDaysStr(todayStr(), -1) });
    // Today, and its time has passed: a party at its table, not "ahead".
    const begun = await reservationOf(w.first.id, "heute-begonnen", { date: todayStr(), time: "00:00" });
    const elsewhere = await reservationOf(w.second.id, "anderes-haus");
    const signup = await x.signup("anmeldung");
    const signupNoAddress = await x.signup("anmeldung-ohne", "");
    const booking = await x.booking("bahn");

    // The question names the numbers the cancel option then cancels (S2AR-3).
    const asked = await request(`/api/platform/restaurants/${w.first.id}/archive`, { jar: w.orgOwnerJar });
    expect(asked.status, asked.body).toBe(200);
    expect(json(asked)).toMatchObject({
      impact: { upcomingReservations: 4, upcomingEventSignups: 2, upcomingActivityBookings: 1 },
    });

    // It has to be a yes or a no.
    const unclear = await archive(w.orgOwnerJar, w.first.id, { confirm: true, cancelAhead: "ja" });
    expect(unclear.status).toBe(400);
    expect((await reservationRow(confirmed.row.id)).status).toBe("confirmed");

    const mark = await auditMark();
    const done = await archive(w.orgOwnerJar, w.first.id, { confirm: true, cancelAhead: true });
    expect(done.status, done.body).toBe(200);
    expect(json(done)).toMatchObject({
      status: "archived",
      cancelled: { reservations: 4, eventSignups: 2, activityBookings: 1, guestsMailed: 5, withoutAddress: 2 },
    });
    expect((await reservationRow(begun.row.id)).status).toBe("confirmed");

    // Whoever got no mail is named, so that somebody can call them (S2CA-1).
    const report = json<{
      cancelled: {
        unreachedTotal: number;
        unreached: Array<{ kind: string; id: string; name: string; reason: string; partySize: number; startsAt: string }>;
      };
    }>(done).cancelled;
    expect(report.unreachedTotal).toBe(2);
    expect(report.unreached.map((u) => `${u.kind} ${u.reason}`)).toEqual([
      "reservation no_address",
      "event_signup no_address",
    ]);
    expect(report.unreached[0]).toMatchObject({ id: noAddress.row.id, partySize: 2 });
    expect(report.unreached[0].name).toBe(`${placeholder.firstName} ${placeholder.lastName}`);
    expect(report.unreached[1].name).not.toBe("");

    // Cancelled: everything that lay ahead in this restaurant, and nothing else.
    for (const r of [confirmed, pending, noAddress]) expect((await reservationRow(r.row.id)).status).toBe("cancelled");
    expect((await reservationRow(json<{ id: string }>(online).id)).status).toBe("cancelled");
    expect((await reservationRow(past.row.id)).status).toBe("completed");
    expect((await reservationRow(yesterday.row.id)).status).toBe("confirmed");
    expect((await reservationRow(elsewhere.row.id)).status).toBe("confirmed");
    const signups = await db.select().from(schema.eventSignups).where(eq(schema.eventSignups.eventId, x.event.id));
    expect(signups.map((s) => s.status)).toEqual(["cancelled", "cancelled"]);
    const [bookingRow] = await db.select().from(schema.resourceBookings).where(eq(schema.resourceBookings.id, booking.row.id));
    expect(bookingRow.status).toBe("cancelled");

    // One mail per booking, in the wording staff cause one by one.
    expect(await subjects(confirmed.email)).toEqual([`Reservierung storniert – ${w.first.name}`]);
    expect(await subjects(pending.email)).toEqual([`Ihre Anfrage konnte nicht bestätigt werden – ${w.first.name}`]);
    expect((await subjects(onlineEmail)).filter((s) => s.startsWith("Reservierung storniert"))).toHaveLength(1);
    expect(await subjects(signup.email)).toEqual(["Ihre Anmeldung wurde storniert – Weinabend"]);
    expect(await subjects(booking.email)).toEqual(["Ihre Buchung wurde storniert – Bahn 1"]);
    expect(await subjects(placeholder.email)).toEqual([]);
    expect(await subjects(alreadyCancelled.email)).toEqual([]);
    expect(await subjects(yesterday.email)).toEqual([]);
    expect(await subjects(elsewhere.email)).toEqual([]);
    expect(signupNoAddress.email).toBe("");

    // The unit of the plan is back (decision B4).
    expect((await usageRow(w.org.id))?.used).toBe(0);

    // The activity log names every booking, under the person who archived.
    const entries = (await auditSince(mark)).filter((e) => e.restaurantId === w.first.id);
    const count = (action: string) => entries.filter((e) => e.action === action).length;
    expect(count("organisation.restaurant.archived")).toBe(1);
    expect(count("reservation.cancelled")).toBe(4);
    expect(count("event.signup.updated")).toBe(2);
    expect(count("resource.booking.cancelled")).toBe(1);
    expect(new Set(entries.map((e) => e.actorUserId))).toEqual(new Set([w.orgOwner.user.id]));

    // Once: a second request changes nothing and writes to nobody.
    const again = await archive(w.orgOwnerJar, w.first.id, { confirm: true, cancelAhead: true });
    expect(again.status).toBe(409);
    expect(await subjects(confirmed.email)).toHaveLength(1);
    expect(await subjects(signup.email)).toHaveLength(1);
    expect(await subjects(booking.email)).toHaveLength(1);
  });

  it("without the option the answer says that nothing was cancelled", async () => {
    const w = await world();
    const kept = await reservationOf(w.first.id, "bleibt");
    const done = await archive(w.orgOwnerJar, w.first.id, { confirm: true, cancelAhead: false });
    expect(done.status).toBe(200);
    expect(json<{ cancelled: unknown }>(done).cancelled).toBeNull();
    expect((await reservationRow(kept.row.id)).status).toBe("confirmed");
    expect(await subjects(kept.email)).toEqual([]);
  });
});

describe("the reminder cron and the state of the restaurant", () => {
  const HOUR = 3_600_000;
  // The next 10 November, 19:00 in Berlin (winter time). "Tomorrow" is the 11th.
  // Always ahead of the real clock: the archive route cancels upcoming bookings only.
  const thisYear = new Date().getUTCFullYear();
  const YEAR = Date.now() < Date.UTC(thisYear, 10, 9) ? thisYear : thisYear + 1;
  const NOW = new Date(`${YEAR}-11-10T18:00:00Z`);
  const TOMORROW = `${YEAR}-11-11`;

  /** A confirmed reservation whose reminder is due at NOW, and a request nobody answered. */
  async function due(restaurant: Restaurant, label: string) {
    const made = new Date(NOW.getTime() - 72 * HOUR);
    const confirmed = await reservationOf(restaurant.id, `${label}-bestaetigt`, { date: TOMORROW, time: "18:00", createdAt: made });
    const open = await reservationOf(restaurant.id, `${label}-anfrage`, {
      date: TOMORROW,
      time: "18:30",
      status: "pending",
      createdAt: made,
    });
    return { confirmed, open };
  }

  it("reminds in an archived (kept) and in a paused restaurant, not for cancelled bookings and not while the platform has locked it", async () => {
    // Archived, bookings kept.
    const keptWorld = await world();
    const kept = await due(keptWorld.first, "behalten");
    expect((await archive(keptWorld.orgOwnerJar, keptWorld.first.id)).status).toBe(200);

    // Archived, bookings cancelled.
    const goneWorld = await world();
    const gone = await due(goneWorld.first, "abgesagt");
    expect((await archive(goneWorld.orgOwnerJar, goneWorld.first.id, { confirm: true, cancelAhead: true })).status).toBe(200);

    // Locked by the platform, with a booking whose e-mail confirmation ran out.
    const lockedWorld = await world();
    const locked = await due(lockedWorld.first, "gesperrt");
    const unverified = await reservationOf(lockedWorld.first.id, "gesperrt-unbestaetigt", {
      date: TOMORROW,
      time: "17:00",
      status: "pending",
      createdAt: new Date(NOW.getTime() - 30 * HOUR),
    });
    await db.insert(schema.bookingVerifications).values({
      reservationId: unverified.row.id,
      token: `t-${unverified.row.id}`,
      expiresAt: new Date(NOW.getTime() - 2 * HOUR),
    });
    await db.update(schema.restaurants).set({ status: "suspended" }).where(eq(schema.restaurants.id, lockedWorld.first.id));

    // Locked, then archived by the platform: still nobody of the team who may be expected.
    const lockedArchivedWorld = await world();
    const lockedArchived = await due(lockedArchivedWorld.first, "gesperrt-archiviert");
    await db
      .update(schema.restaurants)
      .set({ status: "suspended" })
      .where(eq(schema.restaurants.id, lockedArchivedWorld.first.id));
    expect((await archive(adminJar, lockedArchivedWorld.first.id)).status).toBe(200);

    // Paused: the subscription ended, the admin still works (decision B8).
    const pausedOrg = await createOrg({ plan: "pro", billingStatus: "cancelled", pausedAt: new Date(NOW.getTime() - 3 * 86_400_000) });
    const pausedRestaurant = (await createOrgRestaurant(pausedOrg.id)).restaurant;
    const paused = await due(pausedRestaurant, "pausiert");

    const report = await reminders.runReminderJobs(NOW);
    expect(report.mail).toMatchObject({ retried: 0, failed: 0 });
    expect(report.expiredCancelled).toBe(1);

    const reminder = (name: string) => `Erinnerung: Reservierung morgen – ${name}`;
    const unanswered = (name: string) => `Ihre Anfrage für morgen ist noch nicht bestätigt – ${name}`;

    // Kept: the team can see and cancel these, so the guest is reminded.
    expect(await subjects(kept.confirmed.email)).toEqual([reminder(keptWorld.first.name)]);
    expect((await reservationRow(kept.confirmed.row.id)).reminderSentAt).toEqual(NOW);
    expect(await subjects(kept.open.email)).toEqual([unanswered(keptWorld.first.name)]);

    // Cancelled with the archive: the cancellation, and never a reminder.
    expect(await subjects(gone.confirmed.email)).toEqual([`Reservierung storniert – ${goneWorld.first.name}`]);
    expect(await subjects(gone.open.email)).toEqual([`Ihre Anfrage konnte nicht bestätigt werden – ${goneWorld.first.name}`]);
    expect((await reservationRow(gone.confirmed.row.id)).reminderSentAt).toBeNull();

    // Locked: nothing, and nothing marked as sent.
    for (const set of [locked, lockedArchived]) {
      expect(await subjects(set.confirmed.email)).toEqual([]);
      expect(await subjects(set.open.email)).toEqual([]);
      expect((await reservationRow(set.confirmed.row.id)).reminderSentAt).toBeNull();
      expect((await reservationRow(set.open.row.id)).reminderSentAt).toBeNull();
      expect((await reservationRow(set.confirmed.row.id)).status).toBe("confirmed");
    }
    // The expiry of an unconfirmed booking keeps running there, and the guest is told.
    expect((await reservationRow(unverified.row.id)).status).toBe("cancelled");
    expect((await subjects(unverified.email)).length).toBe(1);

    // Paused: reminded like any other.
    expect(await subjects(paused.confirmed.email)).toEqual([reminder(pausedRestaurant.name)]);
    expect(await subjects(paused.open.email)).toEqual([unanswered(pausedRestaurant.name)]);

    // Unlocked in time: the next run reminds, once.
    await db.update(schema.restaurants).set({ status: "active" }).where(eq(schema.restaurants.id, lockedWorld.first.id));
    await reminders.runReminderJobs(NOW);
    expect(await subjects(locked.confirmed.email)).toEqual([reminder(lockedWorld.first.name)]);
    await reminders.runReminderJobs(NOW);
    expect(await subjects(locked.confirmed.email)).toHaveLength(1);
    expect(await subjects(kept.confirmed.email)).toHaveLength(1);
    expect(await subjects(lockedArchived.confirmed.email)).toEqual([]);
  });
});
