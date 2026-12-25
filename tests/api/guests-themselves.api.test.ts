/**
 * What guests do themselves: move a reservation, answer the reminder, take a
 * table from the waitlist, ask for a group. In all of it a table is given
 * once, and nobody loses the one they have.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDaysStr, todayStr } from "@/lib/dates";
import "../helpers/billing";
import { login } from "../helpers/auth";
import { db, resetDb, schema, sql } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { CookieJar, request } from "../helpers/http";
import { mailLink, mailsTo, waitForMail } from "../helpers/mailpit";

const { checkWaitlists } = await import("@/lib/waitlist");

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const DATE = addDaysStr(todayStr(), 6);
const { reservations, waitlistEntries, reservationChangeRequests } = schema;

let home: OwnedRestaurant;
let owner: CookieJar;
let T1: string;
let T2: string;
let T3: string;
let base: string;

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const load = async (id: string) => (await db.select().from(reservations).where(eq(reservations.id, id)))[0];
const active = () =>
  db.select().from(reservations).where(and(eq(reservations.restaurantId, home.restaurant.id), eq(reservations.date, DATE)));

async function reservation(values: Partial<typeof reservations.$inferInsert> = {}) {
  const email = uniqueEmail("selbst");
  const [guest] = await db
    .insert(schema.guests)
    .values({ restaurantId: home.restaurant.id, firstName: "Greta", lastName: "Selbst", email, phone: "" })
    .returning();
  const [row] = await db
    .insert(reservations)
    .values({
      restaurantId: home.restaurant.id,
      guestId: guest.id,
      tableId: T1,
      date: DATE,
      time: "18:00",
      durationMinutes: 90,
      partySize: 2,
      status: "confirmed",
      source: "online",
      ...values,
    })
    .returning();
  const token = randomBytes(24).toString("base64url");
  await db.insert(schema.reservationManageTokens).values({ reservationId: row.id, token: sha256(token) });
  return { ...row, email, token };
}

/** Every table but the ones named is taken from 18:00 to 19:30. */
const fillEvening = async (free: string[] = []) => {
  for (const tableId of [T1, T2, T3]) if (!free.includes(tableId)) await reservation({ tableId, partySize: 4 });
};

const manage = (json: Json) => request(`${base}/manage`, { json });
const change = (token: string, json: Json) => manage({ token, action: "change", date: DATE, time: "18:00", partySize: 2, ...json });
const book = (json: Json = {}) =>
  request(`${base}/reserve`, {
    json: { date: DATE, time: "18:00", partySize: 2, firstName: "Berta", lastName: "Bucht", email: uniqueEmail("bucht"), ...json },
  });
const wait = (email: string, json: Json = {}) =>
  request(`${base}/waitlist`, {
    json: { date: DATE, timeFrom: "18:00", timeTo: "18:00", partySize: 2, firstName: "Willi", lastName: "Wartet", email, ...json },
  });
const entryOf = async (email: string) => (await db.select().from(waitlistEntries).where(eq(waitlistEntries.email, email)))[0];
const offer = (id: string, json: Json = {}) => request(`/api/admin/waitlist/${id}/offer`, { method: "POST", jar: owner, json });

/** Somebody waits for 18:00, and then the reservation at `freed` is cancelled. */
async function waitingWithFreeTable() {
  const email = uniqueEmail("wartet");
  const gone = await reservation({ tableId: T1 });
  await fillEvening([T1]);
  expect((await wait(email)).status).toBe(201);
  await db.update(reservations).set({ status: "cancelled" }).where(eq(reservations.id, gone.id));
  return { email, entry: await entryOf(email) };
}

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant({ waitlistEnabled: true });
  owner = await login(home.owner.email, home.owner.password);
  [T1, T2, T3] = home.tables.map((t) => t.id);
  base = `/api/booking/${home.restaurant.slug}`;
}, 120_000);

beforeEach(async () => {
  await db.delete(waitlistEntries);
  await db.delete(reservations).where(eq(reservations.restaurantId, home.restaurant.id));
  await db.update(schema.restaurants).set({ confirmationMode: "instant" }).where(eq(schema.restaurants.id, home.restaurant.id));
});

describe("a guest changes a reservation", () => {
  it("moves at once when a table is free, with a new confirmation, its calendar entry and a mail to the restaurant", async () => {
    const mine = await reservation();
    const res = await change(mine.token, { time: "20:00", partySize: 4 });
    expect(res.status, res.body).toBe(200);
    expect(await load(mine.id)).toMatchObject({ time: "20:00:00", partySize: 4, tableId: T2, status: "confirmed" });
    const mail = await waitForMail({ to: mine.email, subject: "Reservierung geändert" });
    expect(mail.html).toContain("calendar.google.com");
    const told = await db
      .select()
      .from(schema.restaurantMailOutbox)
      .where(and(eq(schema.restaurantMailOutbox.entityId, mine.id), eq(schema.restaurantMailOutbox.kind, "reservation.changed")));
    expect(told).toHaveLength(1);
  });

  it("may take its own table again half an hour later, although it is the only one", async () => {
    const mine = await reservation({ tableId: T1 });
    await fillEvening([T1]);
    const times = await request(`${base}/slots?date=${DATE}&partySize=2&token=${mine.token}`);
    expect(times.json<Json>().slots.find((s: Json) => s.time === "18:30").available).toBe(true);
    expect((await change(mine.token, { time: "18:30" })).status).toBe(200);
    expect(await load(mine.id)).toMatchObject({ time: "18:30:00", tableId: T1 });
  });

  it("keeps the table it has when nothing is free, and moves once the restaurant says yes", async () => {
    await fillEvening();
    const mine = await reservation({ time: "20:00" });
    const refused = await change(mine.token, {});
    expect([refused.status, refused.json<Json>().canRequest]).toEqual([409, true]);
    expect((await change(mine.token, { asRequest: true })).json()).toEqual({ status: "requested" });
    expect(await load(mine.id)).toMatchObject({ time: "20:00:00", tableId: T1, status: "confirmed" });
    const coming = (await request("/api/admin/reservations/upcoming?limit=50", { jar: owner })).json<Json[]>();
    expect(coming.filter((r) => r.changeRequest).map((r) => [r.id, r.changeRequest])).toEqual([
      [mine.id, { date: DATE, time: "18:00", partySize: 2 }],
    ]);

    const answer = () =>
      request(`/api/admin/reservations/${mine.id}/change-request`, { jar: owner, json: { answer: "accept" } });
    expect((await answer()).status).toBe(409);
    expect(await load(mine.id)).toMatchObject({ time: "20:00:00", tableId: T1 });

    await db.update(reservations).set({ status: "cancelled" }).where(and(eq(reservations.tableId, T2), eq(reservations.time, "18:00")));
    expect((await answer()).status).toBe(200);
    expect(await load(mine.id)).toMatchObject({ time: "18:00:00", tableId: T2, status: "confirmed" });
    expect((await db.select().from(reservationChangeRequests))[0].status).toBe("accepted");
  });

  it("does not undo what staff changed since the guest opened the page", async () => {
    const mine = await reservation({ tableId: T2 });
    const seen = (await request(`${base}/manage?token=${mine.token}`)).json<Json>().reservation.revision;
    await request(`/api/admin/reservations/${mine.id}`, { method: "PATCH", jar: owner, json: { time: "20:00" } });
    const res = await change(mine.token, { partySize: 3, revision: seen });
    expect(res.json()).toMatchObject({ code: "CHANGE_STALE" });
    expect(await load(mine.id)).toMatchObject({ time: "20:00:00", partySize: 2 });
  });

  it("is not accepted any more once the wished time has passed", async () => {
    const mine = await reservation();
    const yesterday = { date: addDaysStr(todayStr(), -1), time: "18:00", partySize: 2 };
    await db.insert(reservationChangeRequests).values({ restaurantId: home.restaurant.id, reservationId: mine.id, ...yesterday });
    const res = await request(`/api/admin/reservations/${mine.id}/change-request`, { jar: owner, json: { answer: "accept" } });
    expect(res.json()).toMatchObject({ code: "CHANGE_REQUEST_PAST" });
    expect(await load(mine.id)).toMatchObject({ date: DATE });
    expect((await db.select().from(reservationChangeRequests).where(eq(reservationChangeRequests.reservationId, mine.id)))[0].status).toBe("outdated");
  });

  it("asks the restaurant that confirms by hand, but fewer guests are fine at once", async () => {
    await db.update(schema.restaurants).set({ confirmationMode: "request" }).where(eq(schema.restaurants.id, home.restaurant.id));
    const mine = await reservation({ tableId: T2, partySize: 4 });
    expect((await change(mine.token, { time: "20:00", partySize: 4 })).status).toBe(409);
    expect((await change(mine.token, { partySize: 3 })).status).toBe(200);
    expect(await load(mine.id)).toMatchObject({ partySize: 3, time: "18:00:00", tableId: T2 });
  });

  it("is taken back or accepted, never both", async () => {
    await fillEvening();
    const mine = await reservation({ time: "20:00" });
    expect((await change(mine.token, { asRequest: true })).json()).toEqual({ status: "requested" });
    await db.update(reservations).set({ status: "cancelled" }).where(and(eq(reservations.tableId, T2), eq(reservations.time, "18:00")));

    // Whoever holds the table stops the yes where the reservation moves to it.
    const gate = await sql.reserve();
    const waiting = async (n: number) => {
      const [{ now }] = await sql<{ now: number }[]>`
        select count(*)::int as now from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`;
      return now >= n;
    };
    let accepted, withdrawn;
    try {
      await gate`begin`;
      await gate`select id from tables where id = ${T2} for update`;
      const yes = request(`/api/admin/reservations/${mine.id}/change-request`, { jar: owner, json: { answer: "accept" } });
      await expect.poll(() => waiting(1), { timeout: 10_000 }).toBe(true);
      let done = false;
      const back = manage({ token: mine.token, action: "withdraw_change" }).finally(() => (done = true));
      await expect.poll(async () => done || (await waiting(2)), { timeout: 10_000 }).toBe(true);
      await gate`commit`;
      [accepted, withdrawn] = await Promise.all([yes, back]);
    } finally {
      gate.release();
    }
    expect([accepted.status, withdrawn.json<Json>().code]).toEqual([200, "CHANGE_STALE"]);
    expect(await load(mine.id)).toMatchObject({ time: "18:00:00", tableId: T2 });
    expect((await db.select().from(reservationChangeRequests).where(eq(reservationChangeRequests.reservationId, mine.id)))[0].status).toBe("accepted");
  });

  it("keeps the limit per start time when it is too late to book then", async () => {
    const house = eq(schema.restaurants.id, home.restaurant.id);
    const shifts = eq(schema.shifts.restaurantId, home.restaurant.id);
    await db.update(schema.restaurants).set({ minAdvanceHours: 24 * 8 }).where(house);
    await db.update(schema.shifts).set({ guestsPerStart: 4 }).where(shifts);
    try {
      await reservation();
      const mine = await reservation({ tableId: T2 });
      expect((await change(mine.token, { partySize: 3 })).json()).toMatchObject({ canRequest: true });
      expect(await load(mine.id)).toMatchObject({ partySize: 2, status: "confirmed" });
    } finally {
      await db.update(schema.restaurants).set({ minAdvanceHours: 0 }).where(house);
      await db.update(schema.shifts).set({ guestsPerStart: null }).where(shifts);
    }
  });

  it("is over at the deadline of the restaurant", async () => {
    await db.update(schema.restaurants).set({ guestChangeHours: 336 }).where(eq(schema.restaurants.id, home.restaurant.id));
    const mine = await reservation();
    const res = await change(mine.token, { time: "20:00" });
    await db.update(schema.restaurants).set({ guestChangeHours: 2 }).where(eq(schema.restaurants.id, home.restaurant.id));
    expect([res.status, res.json<Json>().code]).toEqual([400, "CHANGE_TOO_LATE"]);
    expect(await load(mine.id)).toMatchObject({ time: "18:00:00" });
  });
});

describe("the reminder", () => {
  it("is answered by the button, not by opening the link", async () => {
    const mine = await reservation();
    const page = await request(`/${home.restaurant.slug}/manage?token=${mine.token}&coming=1`);
    expect(page.status).toBe(200);
    await request(`${base}/manage?token=${mine.token}`);
    expect((await load(mine.id)).guestComingAt).toBeNull();
    expect((await manage({ token: mine.token, action: "coming" })).status).toBe(200);
    expect((await load(mine.id)).guestComingAt).not.toBeNull();
    // Another time is another question.
    await change(mine.token, { time: "20:00" });
    expect((await load(mine.id)).guestComingAt).toBeNull();
  });
});

describe("the waitlist", () => {
  it("is for a time without a table only", async () => {
    expect((await wait(uniqueEmail("frei"))).json()).toMatchObject({ code: "WAITLIST_TABLE_FREE" });
  });

  it("tells the restaurant of a free table, holds it for the guest and confirms with one press", async () => {
    const { email, entry } = await waitingWithFreeTable();
    expect((await checkWaitlists()).told).toBe(1);
    expect((await checkWaitlists()).told).toBe(0);
    const [notice] = await db.select().from(schema.restaurantMailOutbox).where(eq(schema.restaurantMailOutbox.kind, "waitlist.fits"));
    expect(notice.payload).toMatchObject({ entryIds: [entry.id] });

    const offered = await offer(entry.id);
    expect(offered.status, offered.body).toBe(200);
    expect((await book()).status).toBe(409);

    const mail = await waitForMail({ to: email, subject: "Ein Tisch ist frei geworden" });
    const token = new URL(mailLink(mail, "/manage/waitlist?token=")).searchParams.get("token");
    const accept = () => request(`${base}/waitlist/entry`, { json: { token, action: "accept" } });
    expect((await accept()).status).toBe(200);
    expect((await accept()).status).toBe(200);
    const mine = (await active()).filter((r) => r.tableId === T1 && r.status === "confirmed");
    expect(mine).toMatchObject([{ time: "18:00:00", offeredUntil: null }]);
    await waitForMail({ to: email, subject: "Reservierung bestätigt" });
  });

  it("is offered a table while staff merge the guest into another record", async () => {
    const { email, entry } = await waitingWithFreeTable();
    const kept = await reservation({ time: "12:00" });
    const [other] = await db
      .insert(schema.guests)
      .values({ restaurantId: home.restaurant.id, firstName: "Willi", lastName: "Wartet", email, phone: "" })
      .returning();
    const gate = await sql.reserve();
    const waiting = async () => {
      const [{ n }] = await sql<{ n: number }[]>`
        select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`;
      return n;
    };
    let answers;
    try {
      await gate`begin`;
      await gate`select id from waitlist_entries where id = ${entry.id} for update`;
      const offered = offer(entry.id);
      await expect.poll(waiting, { timeout: 10_000 }).toBeGreaterThanOrEqual(1);
      const merged = request(`/api/admin/guests/${kept.guestId}/merge`, { jar: owner, json: { otherId: other.id } });
      await expect.poll(waiting, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
      await gate`commit`;
      answers = await Promise.all([offered, merged]);
    } finally {
      gate.release();
    }
    expect(answers.map((a) => a.status)).toEqual([200, 200]);
    const held = await entryOf(kept.email);
    expect(held).toMatchObject({ id: entry.id, status: "offered" });
    expect((await load(held.reservationId!)).guestId).toBe(kept.guestId);
  });

  it("leaves nothing of an offer that ran out but the place on the list", async () => {
    const { email, entry } = await waitingWithFreeTable();
    await offer(entry.id);
    const held = (await entryOf(email)).reservationId!;
    const usage = () => db.select().from(schema.reservationUsage).where(eq(schema.reservationUsage.reservationId, held));
    const mail = await waitForMail({ to: email, subject: "Ein Tisch ist frei geworden" });
    const token = new URL(mailLink(mail, "/manage/waitlist?token=")).searchParams.get("token");
    await db.update(reservations).set({ offeredUntil: new Date(Date.now() - 1000) }).where(eq(reservations.id, held));

    const late = await request(`${base}/waitlist/entry`, { json: { token, action: "accept" } });
    expect(late.json<Json>().code).toBe("OFFER_EXPIRED");
    // The cron of the server may have been faster.
    await checkWaitlists();
    expect(await load(held)).toBeUndefined();
    expect(await usage()).toEqual([]);
    expect(await db.select().from(schema.guests).where(eq(schema.guests.email, email))).toEqual([]);
    expect(await entryOf(email)).toMatchObject({ status: "waiting", reservationId: null });
    expect((await book()).status).toBe(201);
  });

  it("offers seats without a table for the group only with the tables staff pick", async () => {
    const house = eq(schema.restaurants.id, home.restaurant.id);
    const email = uniqueEmail("gruppe");
    await db.update(schema.restaurants).set({ maxPartySize: 9, requestModeAbovePartySize: 6 }).where(house);
    try {
      const gone = await reservation({ tableId: T3, partySize: 6 });
      expect((await wait(email, { partySize: 9 })).status).toBe(201);
      await db.update(reservations).set({ status: "cancelled" }).where(eq(reservations.id, gone.id));
      const { id } = await entryOf(email);

      expect((await offer(id)).json()).toMatchObject({ code: "WAITLIST_PICK_TABLES" });
      expect(await entryOf(email)).toMatchObject({ status: "waiting", reservationId: null });

      const picked = await offer(id, { time: "18:00", tableIds: [T2, T3] });
      expect(picked.status, picked.body).toBe(200);
      const held = await load((await entryOf(email)).reservationId!);
      expect([held.tableId, held.combinedTableIds]).toEqual([T2, [T2, T3]]);
      expect((await book({ partySize: 4 })).status).toBe(409);
    } finally {
      await db.update(schema.restaurants).set({ maxPartySize: 6, requestModeAbovePartySize: home.restaurant.requestModeAbovePartySize }).where(house);
    }
  });

  it("is not accepted for the guest by confirming it, only by the action made for that, and stays without a name in the log", async () => {
    const { email, entry } = await waitingWithFreeTable();
    await offer(entry.id);
    const { reservationId } = await entryOf(email);
    const waiting = (await request(`/api/admin/waitlist?date=${DATE}`, { jar: owner })).json<Json>().entries;
    expect(waiting).toMatchObject([{ id: entry.id, offer: { reservationId, time: "18:00" } }]);
    const patch = (json: Json) => request(`/api/admin/reservations/${reservationId}`, { method: "PATCH", jar: owner, json });
    for (const json of [{ status: "confirmed" }, { status: "seated" }]) {
      expect((await patch(json)).json()).toMatchObject({ code: "OFFER_WAITS_FOR_GUEST" });
    }
    const listed = await request(`/api/admin/reservations?date=${DATE}`, { jar: owner });
    expect(listed.json<Json[]>().find((r) => r.id === reservationId)?.offeredUntil).toBeTruthy();
    const open = await request("/api/admin/reservations?requests=open", { jar: owner });
    expect(open.json()).toEqual([]);

    expect((await request(`/api/admin/reservations/${reservationId}/accept-offer`, { method: "POST", jar: owner })).status).toBe(200);
    expect(await load(reservationId!)).toMatchObject({ status: "confirmed", offeredUntil: null });
    expect(await entryOf(email)).toMatchObject({ status: "booked" });
    const log = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, entry.id));
    expect(log.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(log)).not.toContain("Wartet");
  });

  it("ends an offer that staff move to another time: the mail named the old one", async () => {
    const { email, entry } = await waitingWithFreeTable();
    await offer(entry.id);
    const { reservationId } = await entryOf(email);
    const res = await request(`/api/admin/reservations/${reservationId}`, { method: "PATCH", jar: owner, json: { time: "20:00" } });
    expect(res.json()).toMatchObject({ offerEnded: true });
    expect(await load(reservationId!)).toBeUndefined();
    expect(await entryOf(email)).toMatchObject({ status: "waiting", reservationId: null });
  });

  it("goes on when staff cancel the offer like any reservation, and keeps no guest who never booked", async () => {
    const { email, entry } = await waitingWithFreeTable();
    await offer(entry.id);
    const { reservationId } = await entryOf(email);
    const res = await request(`/api/admin/reservations/${reservationId}`, { method: "PATCH", jar: owner, json: { status: "cancelled" } });
    expect(res.status).toBe(200);
    expect(await entryOf(email)).toMatchObject({ status: "waiting", reservationId: null });
    expect(await db.select().from(schema.guests).where(eq(schema.guests.email, email))).toEqual([]);
    await waitForMail({ to: email, subject: "Der Tisch ist nicht mehr für Sie frei" });
  });
});

describe("three guests and one table", () => {
  it("one moves there, one books, one is offered it: one gets it, and nobody loses a table", async () => {
    const { entry } = await waitingWithFreeTable();
    const mover = await reservation({ time: "20:00", tableId: T1 });
    const gate = await sql.reserve();
    let answers;
    try {
      await gate`begin`;
      await gate`select pg_advisory_xact_lock(hashtext(${`${home.restaurant.id}/${DATE}`}::text))`;
      const running = [change(mover.token, {}), book(), offer(entry.id)];
      const until = Date.now() + 10_000;
      for (;;) {
        const [{ n }] = await sql<{ n: number }[]>`
          select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`;
        if (n >= 3) break;
        if (Date.now() > until) throw new Error("the requests never waited for each other");
        await new Promise((r) => setTimeout(r, 25));
      }
      await gate`commit`;
      answers = await Promise.all(running);
    } finally {
      gate.release();
    }
    expect(answers.filter((a) => a.status < 300)).toHaveLength(1);
    const at18 = (await active()).filter((r) => r.tableId === T1 && r.time === "18:00:00" && r.status !== "cancelled");
    expect(at18).toHaveLength(1);
    const moved = await load(mover.id);
    expect([moved.status, moved.tableId]).toEqual(["confirmed", T1]);
  });
});

describe("a group above the online maximum", () => {
  it("becomes a request without a table, and books nothing by itself", async () => {
    const email = uniqueEmail("gruppe");
    const res = await request(`${base}/group-request`, {
      json: { date: DATE, time: "18:00", partySize: 10, firstName: "Gerd", lastName: "Gruppe", email, message: "Betriebsfeier" },
    });
    expect(res.status, res.body).toBe(201);
    expect(await active()).toMatchObject([{ status: "pending", tableId: null, partySize: 10, notes: "Betriebsfeier" }]);
    await waitForMail({ to: email, subject: "Reservierungsanfrage" });
  });
});

describe("the guest account", () => {
  it("opens the page of its own reservation, not of somebody else's", async () => {
    const mine = await reservation();
    const other = await reservation({ tableId: T2 });
    const [account] = await db
      .insert(schema.guestAccounts)
      .values({ email: mine.email, firstName: "Greta", lastName: "Selbst", phone: "", emailVerifiedAt: new Date() })
      .returning();
    await db.update(schema.guests).set({ accountId: account.id }).where(eq(schema.guests.id, mine.guestId));
    const cookie = randomBytes(48).toString("base64url");
    await db.insert(schema.guestSessions).values({ accountId: account.id, token: sha256(cookie), expiresAt: new Date(Date.now() + 3_600_000) });
    const jar = new CookieJar();
    jar.set("platzeo_guest_session", cookie);

    const own = await request(`/my/reservations/${mine.id}`, { jar });
    expect(own.location).toContain("/manage?token=");
    const foreign = await request(`/my/reservations/${other.id}`, { jar });
    expect(foreign.location).toBe("/my");
    const page = await request("/my", { jar });
    expect(page.body).toContain(home.restaurant.name);
  });
});

describe("a guest who lost the mail", () => {
  const ask = (email: string) => request(`${base}/links`, { json: { email } });

  it("gets a working link to what lies ahead, and a stranger learns nothing", async () => {
    const mine = await reservation();
    const past = await reservation({ date: addDaysStr(todayStr(), -3), tableId: T2 });
    const cancelled = await reservation({ status: "cancelled", tableId: T2 });

    const known = await ask(mine.email.toUpperCase());
    const others = [await ask(uniqueEmail("niemand")), await ask(past.email), await ask(cancelled.email)];
    expect(known.status, known.body).toBe(200);
    for (const other of others) expect([other.status, other.body]).toEqual([known.status, known.body]);

    const mail = await waitForMail({ to: mine.email, subject: "Ihre Links" });
    const token = new URL(mail.links.find((l) => l.includes("/manage?token="))!).searchParams.get("token")!;
    const opened = await request(`${base}/manage?token=${token}`);
    expect(opened.json<Json>().reservation).toMatchObject({ date: DATE, partySize: 2 });
    for (const email of [past.email, cancelled.email]) expect(await mailsTo(email)).toEqual([]);
  });

  it("is limited per address, whether or not it is known", async () => {
    const mine = await reservation();
    for (const email of [mine.email, uniqueEmail("niemand")]) {
      const answers: number[] = [];
      // From many connections, so only the limit of the address can refuse.
      for (let i = 0; i < 10; i++) answers.push((await ask(email)).status);
      expect(answers).toEqual([...Array(9).fill(200), 429]);
    }
  });
});

describe("the phone number", () => {
  afterEach(() => db.update(schema.restaurants).set({ phoneVisible: true, phoneRequired: false }).where(eq(schema.restaurants.id, home.restaurant.id)));

  it("is asked for where the restaurant requires it, and only there", async () => {
    const set = (values: { phoneVisible: boolean; phoneRequired: boolean }) =>
      db.update(schema.restaurants).set(values).where(eq(schema.restaurants.id, home.restaurant.id));
    await set({ phoneVisible: true, phoneRequired: true });
    const refused = await book({ phone: " " });
    expect(refused.status).toBe(400);
    expect(refused.json<Json>().fieldErrors.phone).toEqual({ code: "REQUIRED" });
    expect(await active()).toHaveLength(0);
    expect((await book({ phone: "+49 30 555000" })).status).toBe(201);
    // Not shown to guests: nothing to require.
    await set({ phoneVisible: false, phoneRequired: true });
    expect((await book({ time: "20:00" })).status).toBe(201);
  });
});
