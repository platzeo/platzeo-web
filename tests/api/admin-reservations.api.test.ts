import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { addDaysStr, timeStrInTz, todayStr } from "@/lib/dates";
import { generateSecureToken, hashToken } from "@/lib/security";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import {
  createOwnedRestaurant,
  createUser,
  type OwnedRestaurant,
  type TestUser,
} from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";
import { expectNoMail, waitForMail } from "../helpers/mailpit";

// What staff do all day with reservations and tables through the admin API
// (which the staff app uses as well): findings AO-02, AO-03, AO-07, AO-08,
// AO-09, AO-11, AO-20, AO-21, AO-23, AO-27 and AO-37 of the admin audit.

let home: OwnedRestaurant;
let owner: CookieJar;
let service: CookieJar;
let viewer: CookieJar;
let serviceUser: TestUser;
let T1: string;
let T2: string;
let T3: string;

const today = todayStr();
const later = addDaysStr(today, 20);

type Body = Record<string, unknown>;

async function create(body: Body, jar: CookieJar = owner) {
  return request("/api/admin/reservations", {
    method: "POST",
    jar,
    json: {
      date: later,
      time: "19:00",
      partySize: 2,
      guestFirstName: "Anna",
      guestLastName: "Schmidt",
      guestEmail: uniqueEmail("gast"),
      source: "phone",
      status: "confirmed",
      notifyGuest: false,
      ...body,
    },
  });
}

function walkIn(tableId: string, body: Body = {}) {
  return create({
    date: today,
    time: timeStrInTz(new Date()),
    guestFirstName: "Walk-in",
    guestLastName: "",
    guestEmail: `${Date.now()}@walkin.platzeo.de`,
    tableId,
    source: "walkin",
    status: "seated",
    ...body,
  });
}

const patch = (id: string, json: Body, jar: CookieJar = owner) =>
  request(`/api/admin/reservations/${id}`, { method: "PATCH", jar, json });

const setTable = (id: string, status: string, jar: CookieJar = owner) =>
  request(`/api/admin/tables/${id}`, { method: "PUT", jar, json: { status } });

async function tableStatus(id: string) {
  const [row] = await db.select({ status: schema.tables.status }).from(schema.tables).where(eq(schema.tables.id, id));
  return row.status;
}

async function reservationStatus(id: string) {
  const [row] = await db
    .select({ status: schema.reservations.status })
    .from(schema.reservations)
    .where(eq(schema.reservations.id, id));
  return row.status;
}

async function availability(date: string, time: string) {
  const res = await request(`/api/admin/tables/availability?date=${date}&time=${time}&partySize=2`, { jar: owner });
  const tables = res.json<{ tables: Array<{ id: string; isBooked: boolean; blockedReason: string | null }> }>().tables;
  return (id: string) => tables.find((t) => t.id === id)!;
}

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant();
  [T1, T2, T3] = home.tables.map((t) => t.id);
  owner = await login(home.owner.email, home.owner.password);
  serviceUser = await createUser({ role: "service", restaurantId: home.restaurant.id });
  service = await login(serviceUser.email, serviceUser.password);
  const viewerUser = await createUser({ role: "viewer", restaurantId: home.restaurant.id });
  viewer = await login(viewerUser.email, viewerUser.password);
});

describe("the table follows the party that sits at it", () => {
  it("a walk-in occupies its table, and the table can be seated again once the party left (AO-03, AO-07)", async () => {
    const first = await walkIn(T1);
    expect(first.status).toBe(201);
    expect(await tableStatus(T1)).toBe("occupied");

    // Nobody else can be put there while they sit.
    const second = await walkIn(T1);
    expect(second.status).toBe(409);
    const now = timeStrInTz(new Date());
    expect((await availability(today, now))(T1).isBooked).toBe(true);

    // The party leaves long before the planned 90 minutes are over.
    expect((await patch(first.json<{ id: string }>().id, { status: "completed" })).status).toBe(200);
    expect(await tableStatus(T1)).toBe("free");
    expect((await availability(today, now))(T1).isBooked).toBe(false);

    const again = await walkIn(T1);
    expect(again.status).toBe(201);
    await patch(again.json<{ id: string }>().id, { status: "completed" });
  });

  it("all walk-ins share one anonymous guest row (AO-37)", async () => {
    const a = await walkIn(T2);
    const b = await walkIn(T3, { guestEmail: "" });
    const guestA = a.json<{ guestId: string }>().guestId;
    expect(b.json<{ guestId: string }>().guestId).toBe(guestA);
    const [guest] = await db.select().from(schema.guests).where(eq(schema.guests.id, guestA));
    expect(guest.email).toBe("walk-in@platzeo.invalid");
    await patch(a.json<{ id: string }>().id, { status: "completed" });
    await patch(b.json<{ id: string }>().id, { status: "completed" });
  });

  it("a table marked occupied by hand is not offered or accepted for now, but for later (AO-07)", async () => {
    expect((await setTable(T2, "occupied")).status).toBe(200);
    const now = timeStrInTz(new Date());
    expect((await availability(today, now))(T2)).toMatchObject({ isBooked: true, blockedReason: "occupied_now" });
    const refused = await walkIn(T2);
    expect(refused.status).toBe(409);
    expect(refused.json<{ error: string }>().error).toContain("gerade besetzt");
    // Another day is not affected by what happens in the room right now.
    expect((await availability(later, "19:00"))(T2).isBooked).toBe(false);
    expect((await create({ tableId: T2 })).status).toBe(201);
    expect((await setTable(T2, "free")).status).toBe(200);
  });

  it("setting a table free by hand completes the party seated there", async () => {
    const seated = await walkIn(T3);
    const id = seated.json<{ id: string }>().id;
    expect(await tableStatus(T3)).toBe("occupied");
    const freed = await setTable(T3, "free");
    expect(freed.status).toBe(200);
    expect(await reservationStatus(id)).toBe("completed");
    // The answer names the visit it closed, for the notice in the list and
    // in the table's panel (S2PP-1).
    type Visits = { completedVisits: { id: string; guestName: string; time: string; partySize: number }[] };
    expect(freed.json<Visits>().completedVisits.map((v) => v.id)).toEqual([id]);
    expect(freed.json<Visits>().completedVisits[0].time).toMatch(/^\d\d:\d\d$/);
    // Nobody sits there any more: nothing was closed.
    expect((await setTable(T3, "free")).json<Visits>().completedVisits).toEqual([]);
  });

  it("a second party is not seated at a table where one still sits", async () => {
    const time = timeStrInTz(new Date());
    const waiting = await create({ date: today, time, tableId: T3, status: "confirmed" });
    expect(waiting.status).toBe(201);
    // Staff marked the table and then somebody sat down without an entry.
    const sitting = await db
      .insert(schema.reservations)
      .values({
        restaurantId: home.restaurant.id,
        guestId: waiting.json<{ guestId: string }>().guestId,
        tableId: T3,
        date: today,
        time: "00:01",
        partySize: 2,
        durationMinutes: 30,
        status: "seated",
        source: "phone",
      })
      .returning();
    const res = await patch(waiting.json<{ id: string }>().id, { status: "seated" });
    expect(res.status).toBe(409);
    expect(res.json<{ error: string }>().error).toContain("sitzt noch");
    await db.delete(schema.reservations).where(eq(schema.reservations.id, sitting[0].id));
    expect((await patch(waiting.json<{ id: string }>().id, { status: "seated" })).status).toBe(200);
    expect(await tableStatus(T3)).toBe("occupied");

    // Moving the seated party takes the status along (AO-20).
    expect((await patch(waiting.json<{ id: string }>().id, { tableId: T2 })).status).toBe(200);
    expect(await tableStatus(T3)).toBe("free");
    expect(await tableStatus(T2)).toBe("occupied");
    expect((await patch(waiting.json<{ id: string }>().id, { status: "completed" })).status).toBe(200);
    expect(await tableStatus(T2)).toBe("free");
  });

  it("cancelling a reservation of another day leaves today's table status alone", async () => {
    await setTable(T1, "occupied");
    const future = await create({ tableId: T1, date: addDaysStr(today, 30) });
    expect((await patch(future.json<{ id: string }>().id, { status: "cancelled" })).status).toBe(200);
    expect(await tableStatus(T1)).toBe("occupied");
    await setTable(T1, "free");
  });
});

describe("changing a reservation (AO-02, AO-20)", () => {
  it("moves date, time, party size, table, notes and occasion, and tells the guest about the new time", async () => {
    const to = uniqueEmail("umzug");
    const made = await create({ guestEmail: to, date: addDaysStr(today, 21), time: "18:00", tableId: T1 });
    const id = made.json<{ id: string }>().id;
    const res = await patch(id, {
      date: addDaysStr(today, 22),
      time: "19:30",
      partySize: 4,
      tableId: T2,
      notes: "Kinderstuhl",
      occasion: "Geburtstag",
    });
    expect(res.status).toBe(200);
    expect(res.json()).toMatchObject({
      date: addDaysStr(today, 22),
      time: "19:30:00",
      partySize: 4,
      tableId: T2,
      notes: "Kinderstuhl",
      occasion: "Geburtstag",
      guestNotified: "changed",
    });
    const mail = await waitForMail({ to, subject: "Reservierung geändert" });
    expect(mail.html).toContain("19:30 Uhr");
    expect(mail.html).toContain("18:00 Uhr");
    // No seconds in a time, and a link to manage the reservation (AO-27).
    expect(mail.html).not.toMatch(/\d{2}:\d{2}:\d{2}/);
    expect(mail.links.some((l) => l.includes("/manage?token="))).toBe(true);
  });

  it("does not mail when asked not to, or when only the table changes", async () => {
    const to = uniqueEmail("still");
    const made = await create({ guestEmail: to, date: addDaysStr(today, 23), tableId: T1 });
    const id = made.json<{ id: string }>().id;
    expect((await patch(id, { time: "20:00", notifyGuest: false })).json()).toMatchObject({ guestNotified: null });
    expect((await patch(id, { tableId: T2 })).json()).toMatchObject({ guestNotified: null });
    await expectNoMail(to);
  });

  it("refuses a slot that is taken, with a message staff can read", async () => {
    const date = addDaysStr(today, 24);
    const a = await create({ date, tableId: T1, time: "19:00" });
    const b = await create({ date, tableId: T2, time: "19:00" });
    expect(a.status).toBe(201);
    const res = await patch(b.json<{ id: string }>().id, { tableId: T1 });
    expect(res.status).toBe(409);
    expect(res.json<{ error: string }>().error).toBe("Tisch ist um diese Uhrzeit bereits belegt");
    // After the first party has gone the table is free for that time again.
    await patch(a.json<{ id: string }>().id, { status: "cancelled" });
    expect((await patch(b.json<{ id: string }>().id, { tableId: T1 })).status).toBe(200);
  });

  it("assigns a combination and drops it when the table changes", async () => {
    const date = addDaysStr(today, 25);
    const made = await create({ date, partySize: 6, tableId: T1, combinedTableIds: [T1, T2] });
    const id = made.json<{ id: string }>().id;
    expect((await availability(date, "19:00"))(T2).isBooked).toBe(true);

    const moved = await patch(id, { tableId: T3 });
    expect(moved.json<{ combinedTableIds: string[] }>().combinedTableIds).toEqual([]);
    const free = await availability(date, "19:00");
    expect(free(T1).isBooked).toBe(false);
    expect(free(T2).isBooked).toBe(false);

    const combined = await patch(id, { tableId: T1, combinedTableIds: [T1, T2] });
    expect(combined.json<{ combinedTableIds: string[] }>().combinedTableIds).toEqual([T1, T2]);
  });

  it("refuses a table of another restaurant and a date that does not exist", async () => {
    const other = await createOwnedRestaurant();
    const made = await create({ date: addDaysStr(today, 26) });
    const id = made.json<{ id: string }>().id;
    expect((await patch(id, { tableId: other.tables[0].id })).status).toBe(400);
    expect((await patch(id, { date: "2026-02-30" })).status).toBe(400);
  });

  it("follows the life of a reservation and lets a mis-tap be taken back", async () => {
    const made = await create({ date: addDaysStr(today, 27), tableId: T3 });
    const { id, guestId } = made.json<{ id: string; guestId: string }>();
    const noShows = async () =>
      (await db.select({ n: schema.guests.noShowCount }).from(schema.guests).where(eq(schema.guests.id, guestId)))[0].n;

    for (const [status, expected] of [
      ["no_show", 200],
      ["confirmed", 200], // taken back
      ["seated", 200],
      ["confirmed", 200], // seated by mistake
      ["seated", 200],
      ["completed", 200],
      ["pending", 409], // a finished visit is not a request again
      ["cancelled", 409],
      ["seated", 200], // completed too early
      ["completed", 200],
    ] as const) {
      const res = await patch(id, { status });
      expect(res.status, `→ ${status}`).toBe(expected);
    }
    expect(await noShows()).toBe(0);
    expect(await tableStatus(T3)).toBe("free");
  });

  it("a declined request is not called a cancelled reservation (AO-27)", async () => {
    const to = uniqueEmail("anfrage");
    const made = await create({ guestEmail: to, status: "pending", date: addDaysStr(today, 28) });
    expect((await patch(made.json<{ id: string }>().id, { status: "cancelled" })).json()).toMatchObject({
      guestNotified: "declined",
    });
    const mail = await waitForMail({ to, subject: "Ihre Anfrage konnte nicht bestätigt werden" });
    expect(mail.html).not.toContain("storniert");
    expect(mail.html).toContain("nicht annehmen");
  });

  it("taking a decline back opens the request again and tells the guest (VO-03)", async () => {
    const to = uniqueEmail("abgelehnt");
    const date = addDaysStr(today, 29);
    const made = await create({ guestEmail: to, status: "pending", date });
    const id = made.json<{ id: string }>().id;
    const one = (await request(`/api/admin/reservations/${id}`, { jar: owner })).json<{ declined: boolean }>();
    expect(one.declined).toBe(false);

    expect((await patch(id, { status: "cancelled" })).json()).toMatchObject({ declined: true, guestNotified: "declined" });
    await waitForMail({ to, subject: "Ihre Anfrage konnte nicht bestätigt werden" });

    // The admin shows it as declined, in the day's list and on its own.
    const list = (await request(`/api/admin/reservations?date=${date}`, { jar: owner })).json<
      { id: string; status: string; declined: boolean }[]
    >();
    expect(list.find((r) => r.id === id)).toMatchObject({ status: "cancelled", declined: true });
    expect((await request(`/api/admin/reservations/${id}`, { jar: owner })).json()).toMatchObject({ declined: true });

    // It never was a reservation: no way straight to "confirmed" or "seated".
    const straight = await patch(id, { status: "confirmed" });
    expect(straight.status).toBe(409);
    expect(straight.json()).toMatchObject({ code: "INVALID_STATUS_CHANGE" });
    expect(straight.json<{ error: string }>().error).toContain("abgelehnt");
    await expect(waitForMail({ to, subject: "Reservierung bestätigt", timeoutMs: 2500 })).rejects.toThrow();

    // The way back: an open request again, and a mail that says so.
    const back = await patch(id, { status: "pending" });
    expect(back.status).toBe(200);
    expect(back.json()).toMatchObject({ status: "pending", declined: false, guestNotified: "reopened" });
    const mail = await waitForMail({ to, subject: "Ihre Anfrage ist wieder offen" });
    expect(mail.html).toContain("Die Absage, die Sie zuvor erhalten haben, gilt nicht mehr.");
    expect(mail.html).toContain("noch nicht reserviert");

    // From there it is confirmed like any request.
    expect((await patch(id, { status: "confirmed" })).json()).toMatchObject({ status: "confirmed", guestNotified: "confirmed" });
    await waitForMail({ to, subject: "Reservierung bestätigt" });
    await patch(id, { status: "cancelled" });
  });

  it("a cancelled reservation is not a declined request, and comes back confirmed (VO-03)", async () => {
    const to = uniqueEmail("storno");
    const made = await create({ guestEmail: to, date: addDaysStr(today, 30) });
    const id = made.json<{ id: string }>().id;
    expect((await patch(id, { status: "cancelled" })).json()).toMatchObject({ declined: false, guestNotified: "cancelled" });
    expect((await request(`/api/admin/reservations/${id}`, { jar: owner })).json()).toMatchObject({ declined: false });
    expect((await patch(id, { status: "confirmed" })).json()).toMatchObject({ status: "confirmed", guestNotified: "confirmed" });
    await patch(id, { status: "cancelled" });
  });

  it("a request the guest cancelled comes back as an open request, not as a reservation (V2A-404)", async () => {
    const to = uniqueEmail("zurueckgezogen");
    const date = addDaysStr(today, 31);
    const made = await create({ guestEmail: to, status: "pending", date });
    const id = made.json<{ id: string }>().id;

    // The guest cancels through the link of the mail.
    const token = generateSecureToken(32);
    await db.insert(schema.reservationManageTokens).values({ reservationId: id, token: hashToken(token) });
    const cancelled = await request(`/api/booking/${home.restaurant.slug}/manage`, {
      json: { token, action: "cancel" },
    });
    expect(cancelled.status, cancelled.body).toBe(200);
    expect(await reservationStatus(id)).toBe("cancelled");

    // "Storniert", not "Abgelehnt", but marked as a request that was never confirmed.
    const list = (await request(`/api/admin/reservations?date=${date}`, { jar: owner })).json<
      { id: string; declined: boolean; withdrawn: boolean }[]
    >();
    expect(list.find((r) => r.id === id)).toMatchObject({ declined: false, withdrawn: true });
    expect((await request(`/api/admin/reservations/${id}`, { jar: owner })).json()).toMatchObject({
      declined: false,
      withdrawn: true,
    });

    // Nobody said yes to it: no way straight to a confirmed reservation.
    const straight = await patch(id, { status: "confirmed" });
    expect(straight.status).toBe(409);
    expect(straight.json()).toMatchObject({ code: "INVALID_STATUS_CHANGE" });
    expect(straight.json<{ error: string }>().error).toContain("bevor sie bestätigt war");
    // Another change leaves the mark.
    expect((await patch(id, { notes: "ruft noch einmal an" })).json()).toMatchObject({ withdrawn: true });

    const back = await patch(id, { status: "pending" });
    expect(back.status, back.body).toBe(200);
    expect(back.json()).toMatchObject({ status: "pending", withdrawn: false, guestNotified: "reopened" });
    // The guest got no refusal: the mail takes back the guest's own cancellation (S2CH-2).
    const reopened = await waitForMail({ to, subject: "Ihre Anfrage ist wieder offen" });
    expect(reopened.html).toContain("Ihre Stornierung der Anfrage gilt damit nicht mehr.");
    expect(reopened.html).not.toContain("Absage");
    expect(reopened.text).toContain("Ihre Stornierung der Anfrage gilt damit nicht mehr.");
    expect((await patch(id, { status: "confirmed" })).json()).toMatchObject({ status: "confirmed" });

    // A confirmed reservation the guest cancels is a cancelled reservation.
    const second = generateSecureToken(32);
    await db.insert(schema.reservationManageTokens).values({ reservationId: id, token: hashToken(second) });
    expect(
      (await request(`/api/booking/${home.restaurant.slug}/manage`, { json: { token: second, action: "cancel" } })).status,
    ).toBe(200);
    expect((await request(`/api/admin/reservations/${id}`, { jar: owner })).json()).toMatchObject({
      status: "cancelled",
      withdrawn: false,
    });
    expect((await patch(id, { status: "confirmed", notifyGuest: false })).status).toBe(200);
    await patch(id, { status: "cancelled", notifyGuest: false });
  });

  it("a caller that asks for no mail gets none when a decline is taken back (VO-03)", async () => {
    const to = uniqueEmail("leise");
    const made = await create({ guestEmail: to, status: "pending", date: addDaysStr(today, 33) });
    const id = made.json<{ id: string }>().id;
    await patch(id, { status: "cancelled" });
    await waitForMail({ to, subject: "Ihre Anfrage konnte nicht bestätigt werden" });
    expect((await patch(id, { status: "pending", notifyGuest: false })).json()).toMatchObject({
      status: "pending",
      guestNotified: null,
    });
    await expect(waitForMail({ to, subject: "Ihre Anfrage ist wieder offen", timeoutMs: 2500 })).rejects.toThrow();
    await patch(id, { status: "cancelled", notifyGuest: false });
  });
});

describe("who may change what", () => {
  it("service changes status and table but not the details, viewer nothing", async () => {
    const made = await create({ date: today, time: "21:30", tableId: T1 });
    const id = made.json<{ id: string }>().id;
    expect((await patch(id, { notes: "x" }, service)).status).toBe(403);
    expect((await patch(id, { time: "21:45" }, service)).status).toBe(403);
    expect((await patch(id, { status: "cancelled" }, service)).status).toBe(403);
    expect((await patch(id, { tableId: T2 }, service)).status).toBe(200);
    expect((await patch(id, { tableId: T1 }, viewer)).status).toBe(403);
    expect((await patch(id, { status: "seated" }, viewer)).status).toBe(403);
    const refused = await create({}, service);
    expect(refused.status).toBe(403);
    expect(refused.json<{ error: string }>().error).toMatch(/Berechtigung/);
    await patch(id, { status: "cancelled" });
  });
});

describe("entering a reservation", () => {
  it("takes a caller with a name and a phone number only (AO-08)", async () => {
    const res = await create({ guestEmail: "", guestFirstName: "Bernd", guestLastName: "Hofmann", guestPhone: "069 123456", date: addDaysStr(today, 31) });
    expect(res.status).toBe(201);
    const again = await create({ guestEmail: undefined, guestFirstName: "Bernd", guestLastName: "Hofmann", guestPhone: "+49 69 123456", date: addDaysStr(today, 32) });
    // The same caller is the same guest; nothing is mailed to the placeholder.
    expect(again.json<{ guestId: string }>().guestId).toBe(res.json<{ guestId: string }>().guestId);
    expect(res.json<{ guest: { email: string } }>().guest.email).toMatch(/@platzeo\.invalid$/);

    const nothing = await create({ guestEmail: "", guestPhone: "" });
    expect(nothing.status).toBe(400);
    expect(nothing.json<{ error: string }>().error).toContain("E-Mail-Adresse oder eine Telefonnummer");
  });

  it("refuses a walk-in whose phone number is too short to count instead of dropping the name (S3CG-02)", async () => {
    const res = await walkIn(T1, { guestFirstName: "Kurt", guestLastName: "Kurz", guestEmail: "", guestPhone: "12-3" });
    expect(res.status, res.body).toBe(400);
    const body = res.json<{ error: string; errors: Record<string, string> }>();
    expect(body.error).toBe("Bitte geben Sie eine E-Mail-Adresse oder eine Telefonnummer an");
    expect(body.errors.guestPhone).toBe(body.error);
    // Nobody was seated.
    expect(await tableStatus(T1)).toBe("free");

    // A walk-in with no contact at all is still the anonymous walk-in.
    const anonymous = await walkIn(T1, { guestFirstName: "Kurt", guestLastName: "Kurz", guestEmail: "", guestPhone: "  " });
    expect(anonymous.status, anonymous.body).toBe(201);
    await patch(anonymous.json<{ id: string }>().id, { status: "completed" });
  });

  it("refuses an empty first name in German (W-119, S2AD-2)", async () => {
    for (const guestFirstName of ["", "   "]) {
      const res = await create({ guestFirstName });
      expect(res.status, res.body).toBe(400);
      expect(res.json<{ error: string; code: string; errors: Record<string, string> }>()).toMatchObject({
        code: "VALIDATION_FAILED",
        error: "Bitte geben Sie den Vornamen ein.",
        errors: { guestFirstName: "Bitte geben Sie den Vornamen ein." },
      });
    }
  });

  it("confirms to the guest by mail, with a link to manage the reservation", async () => {
    const to = uniqueEmail("bestaetigt");
    const res = await create({ guestEmail: to, notifyGuest: undefined, date: addDaysStr(today, 33) });
    expect(res.status).toBe(201);
    const mail = await waitForMail({ to, subject: "Reservierung bestätigt" });
    expect(mail.links.some((l) => l.includes("/manage?token="))).toBe(true);
  });

  it("a known address keeps the guest's name unless staff ask for the change (AO-09)", async () => {
    const email = uniqueEmail("stammgast");
    const first = await create({ guestEmail: email, guestFirstName: "Anna", guestLastName: "Schmidt", date: addDaysStr(today, 34) });
    const guestId = first.json<{ guestId: string }>().guestId;
    const name = async () => {
      const [g] = await db.select().from(schema.guests).where(eq(schema.guests.id, guestId));
      return `${g.firstName} ${g.lastName}`;
    };
    const typo = await create({ guestEmail: email, guestFirstName: "Anja", guestLastName: "Schmitt", date: addDaysStr(today, 35) });
    expect(typo.json<{ guestId: string }>().guestId).toBe(guestId);
    expect(await name()).toBe("Anna Schmidt");
    await create({ guestEmail: email, guestFirstName: "Anna", guestLastName: "Schmidt-Meier", updateGuest: true, date: addDaysStr(today, 36) });
    expect(await name()).toBe("Anna Schmidt-Meier");
  });

  it("the same entry sent twice is one reservation (AO-11)", async () => {
    const body = { guestEmail: uniqueEmail("doppelt"), date: addDaysStr(today, 37), time: "18:30" };
    const [a, b] = await Promise.all([create(body), create(body)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.json<{ id: string }>().id).toBe(b.json<{ id: string }>().id);
  });

  it("finds a reservation by guest on any day, however the name is typed (AO-23, AO-26)", async () => {
    const date = addDaysStr(today, 40);
    await create({ guestFirstName: "Çağla", guestLastName: "Öztürk-Weißmüller", guestEmail: uniqueEmail("suche"), guestPhone: "+49 176 20000013", date });
    for (const q of ["ozturk", "weissmueller cagla", "Weißmüller", "0176 2000", "+4917620000013"]) {
      const res = await request(`/api/admin/reservations?q=${encodeURIComponent(q)}`, { jar: owner });
      const rows = res.json<Array<{ date: string }>>();
      expect(rows.map((r) => r.date), q).toContain(date);
    }
    // The day plan: service sees today only, and no contact data to search in.
    const limited = await request(`/api/admin/reservations?q=ozturk`, { jar: service });
    expect(limited.json()).toEqual([]);
  });
});

describe("deleting a table (AO-21)", () => {
  it("is refused while reservations still use it, and names them", async () => {
    const extra = await request("/api/admin/tables", {
      method: "POST",
      jar: owner,
      json: { name: "Extra", minCapacity: 2, maxCapacity: 4 },
    });
    expect(extra.status).toBe(201);
    const tableId = extra.json<{ id: string }>().id;
    const made = await create({ tableId, date: addDaysStr(today, 41), guestFirstName: "Paul", guestLastName: "Wagner" });
    const id = made.json<{ id: string }>().id;

    const refused = await request(`/api/admin/tables/${tableId}`, { method: "DELETE", jar: owner });
    expect(refused.status).toBe(409);
    const body = refused.json<{ code: string; error: string; reservations: Array<{ id: string; guestName: string }> }>();
    expect(body.code).toBe("TABLE_HAS_RESERVATIONS");
    expect(body.error).toContain("Paul Wagner");
    expect(body.reservations.map((r) => r.id)).toEqual([id]);

    const forced = await request(`/api/admin/tables/${tableId}?force=1`, { method: "DELETE", jar: owner });
    expect(forced.status).toBe(200);
    const [row] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, id));
    expect(row.tableId).toBeNull();
    expect(row.status).toBe("confirmed");
  });
});
