/** Who is coming, guests who did not come, and the job that marks them (lib/no-shows.ts). */
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, dateStrInTz, timeStrInTz, todayStr } from "@/lib/dates";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import "../helpers/billing";
import { auditOf } from "../helpers/events";
import { createOwnedRestaurant, createUser, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";
import { mailLink, toTestUrl, waitForMail } from "../helpers/mailpit";

// The job in this process, on the database of the test server.
const { markNoShows } = await import("@/lib/no-shows");

type Guest = typeof schema.guests.$inferInsert;
type Row = typeof schema.reservations.$inferInsert;

const DATE = addDaysStr(todayStr(), 3);

async function addGuest(home: OwnedRestaurant, values: Partial<Guest> = {}) {
  const [row] = await db
    .insert(schema.guests)
    .values({ restaurantId: home.restaurant.id, firstName: "Ida", lastName: "Kern", email: uniqueEmail("ida"), ...values })
    .returning();
  return row;
}

const book = (home: OwnedRestaurant, person: { email: string; phone?: string }, time = "19:00") =>
  request(`/api/booking/${home.restaurant.slug}/reserve`, {
    json: { date: DATE, time, partySize: 2, firstName: "Ida", lastName: "Kern", ...person },
  });

beforeAll(async () => {
  await resetDb();
});

describe("an online booking after no-shows", () => {
  it("is a request where the restaurant wants that, answered like every other one", async () => {
    const home = await createOwnedRestaurant({ noShowAsksFirst: true });
    const off = await createOwnedRestaurant();
    const often = await addGuest(home, { noShowCount: 2, phone: "0611 / 123 45" });
    const once = await addGuest(home, { noShowCount: 1 });
    const answer = async (where: OwnedRestaurant, person: { email: string; phone?: string }, time: string) => {
      const res = await book(where, person, time);
      expect(res.status, res.body).toBe(201);
      return res.json<Record<string, unknown>>();
    };
    expect((await answer(home, { email: once.email }, "12:00")).status).toBe("confirmed");
    expect((await answer(off, { email: (await addGuest(off, { noShowCount: 5 })).email }, "12:00")).status).toBe("confirmed");

    const byAddress = await answer(home, { email: often.email }, "15:00");
    const byNumber = await answer(home, { email: uniqueEmail("neu"), phone: "+49 611 12345" }, "18:00");
    // The same answer as where every booking is a request: nothing hints at a reason.
    const byHand = await answer(await createOwnedRestaurant({ confirmationMode: "request" }), { email: uniqueEmail("wer") }, "15:00");
    for (const one of [byAddress, byNumber]) {
      expect({ ...one, id: "", guest: "", time: "" }).toEqual({ ...byHand, id: "", guest: "", time: "" });
    }

    // Staff read that it may be somebody else with the same number.
    const jar = await login(home.owner.email, home.owner.password);
    const list = (await request(`/api/admin/reservations?date=${DATE}`, { jar })).json<{ id: string; guest: object }[]>();
    expect(list.find((r) => r.id === byNumber.id)?.guest).toMatchObject({ sameNumberAs: { name: "Ida Kern", noShowCount: 2 } });
    expect(list.find((r) => r.id === byAddress.id)?.guest).toMatchObject({ sameNumberAs: null, noShowCount: 2 });
  });

  it("stays a request after the address was confirmed", async () => {
    const home = await createOwnedRestaurant({ noShowAsksFirst: true, requireEmailVerification: true });
    const { email } = await addGuest(home, { noShowCount: 3 });
    const res = await book(home, { email });
    expect(res.status, res.body).toBe(201);
    const mail = await waitForMail({ to: email });
    const token = new URL(toTestUrl(mailLink(mail, "/verify?token="))).searchParams.get("token");
    const verified = await request(`/api/booking/${home.restaurant.slug}/verify`, { json: { token } });
    expect(verified.status, verified.body).toBe(200);
    const [row] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, res.json<{ id: string }>().id));
    expect(row.status).toBe("pending");
  });
});

describe("no-shows marked by themselves", () => {
  const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);

  /** A reservation that began `ago` minutes ago and was entered hours before. */
  async function reservation(home: OwnedRestaurant, ago: number, values: Partial<Row> = {}) {
    const guest = await addGuest(home);
    const visit = minutesAgo(ago);
    const [row] = await db
      .insert(schema.reservations)
      .values({
        restaurantId: home.restaurant.id,
        guestId: guest.id,
        date: dateStrInTz(visit),
        time: timeStrInTz(visit),
        partySize: 2,
        status: "confirmed",
        createdAt: minutesAgo(ago + 300),
        updatedAt: minutesAgo(ago + 300),
        ...values,
      })
      .returning();
    return row;
  }
  const run = () => markNoShows();
  const now = async (id: string) => (await db.select().from(schema.reservations).where(eq(schema.reservations.id, id)))[0];
  const patch = (jar: CookieJar, id: string, json: object) =>
    request(`/api/admin/reservations/${id}`, { method: "PATCH", jar, json });

  it("marks only what is due, confirmed and untouched, and leaves alone what was taken back", async () => {
    const home = await createOwnedRestaurant({ autoNoShowMinutes: 30, autoNoShowSince: minutesAgo(100) });
    const off = await createOwnedRestaurant();
    const due = await reservation(home, 45);
    const others = [
      await reservation(home, 20),
      await reservation(home, 45, { status: "seated" }),
      await reservation(home, 45, { status: "pending" }),
      // Somebody noted that the guest is late.
      await reservation(home, 45, { updatedAt: minutesAgo(40) }),
      // Before the setting was switched on.
      await reservation(home, 130),
      await reservation(off, 45),
    ];
    // An offer to the waitlist belongs to the guest, and a guest who asked
    // for a later time waits for the restaurant.
    others.push(await reservation(home, 45, { status: "pending", offeredUntil: new Date(Date.now() + 600_000) }));
    const asked = await reservation(home, 45);
    await db.insert(schema.reservationChangeRequests).values({
      restaurantId: home.restaurant.id,
      reservationId: asked.id,
      date: addDaysStr(todayStr(), 1),
      time: "20:00",
      partySize: 2,
    });
    others.push(asked);
    await run();
    expect((await now(due.id)).status).toBe("no_show");
    for (const other of others) expect((await now(other.id)).status).toBe(other.status);

    const [guest] = await db.select().from(schema.guests).where(eq(schema.guests.id, due.guestId));
    expect(guest.noShowCount).toBe(1);
    const [entry] = await auditOf(home.restaurant.id, "reservation.status");
    expect(entry).toMatchObject({ actorKind: "system", actorName: "Platzeo", entityId: due.id });

  });

  it("stays away from what a person settled and from what was imported", async () => {
    const home = await createOwnedRestaurant({ autoNoShowMinutes: 30, autoNoShowSince: minutesAgo(400) });
    const jar = await login(home.owner.email, home.owner.password);
    const settled = await reservation(home, 45);
    const early = await reservation(home, -60);
    const imported = await reservation(home, 45, { autoNoShowOff: true });
    await run();
    // Taken back and then moved: as fresh as any other, but for what the row remembers.
    expect((await patch(jar, settled.id, { status: "confirmed" })).status).toBe(200);
    // Sat down before the time and was set back.
    expect((await patch(jar, early.id, { status: "seated" })).status).toBe(200);
    expect((await patch(jar, early.id, { status: "confirmed" })).status).toBe(200);
    const visit = minutesAgo(50);
    for (const { id } of [settled, early]) {
      await db
        .update(schema.reservations)
        .set({ date: dateStrInTz(visit), time: timeStrInTz(visit), updatedAt: minutesAgo(300) })
        .where(eq(schema.reservations.id, id));
    }
    await run();
    for (const { id } of [settled, early, imported]) expect((await now(id)).status).toBe("confirmed");
  });

  it("while people seat and move the same reservations", async () => {
    const home = await createOwnedRestaurant({ autoNoShowMinutes: 30, autoNoShowSince: minutesAgo(100) });
    const jar = await login(home.owner.email, home.owner.password);
    const rows = await Promise.all(Array.from({ length: 10 }, () => reservation(home, 45)));
    const [seated, moved, left] = [rows.slice(0, 3), rows.slice(3, 8), rows.slice(8)];
    const tomorrow = addDaysStr(todayStr(), 1);
    const move = (r: (typeof rows)[number]) => patch(jar, r.id, { date: tomorrow, time: "20:00", revision: r.revision });

    // The first two are moved before the job, the others at the same moment.
    for (const r of moved.slice(0, 2)) expect((await move(r)).status).toBe(200);
    const [answers] = await Promise.all([
      Promise.all(moved.slice(2).map(move)),
      Promise.all(seated.map((r) => patch(jar, r.id, { status: "seated" }))),
      run(),
      run(),
    ]);
    await run();

    for (const r of seated) expect((await now(r.id)).status).toBe("seated");
    for (const r of left) expect((await now(r.id)).status).toBe("no_show");
    // Whoever was first: moved and confirmed, or a no-show nobody moved unseen.
    const done = [200, 200, ...answers.map((a) => a.status)];
    for (const [i, r] of moved.entries()) {
      const after = await now(r.id);
      expect([200, 409]).toContain(done[i]);
      expect([after.status, after.date]).toEqual(done[i] === 200 ? ["confirmed", tomorrow] : ["no_show", r.date]);
    }
    for (const r of rows) {
      const [guest] = await db.select().from(schema.guests).where(eq(schema.guests.id, r.guestId));
      expect(guest.noShowCount).toBe((await now(r.id)).status === "no_show" ? 1 : 0);
    }
  });
});

describe("who is coming", () => {
  it("tells it to who may see guests, and only the name to the others", async () => {
    const home = await createOwnedRestaurant();
    const guest = await addGuest(home, { allergies: "Nüsse", vip: true, notes: "Fensterplatz", noShowCount: 1 });
    const visit = { restaurantId: home.restaurant.id, guestId: guest.id, time: "19:00", partySize: 2 };
    await db.insert(schema.reservations).values([
      { ...visit, date: addDaysStr(todayStr(), -20), status: "completed" },
      { ...visit, date: addDaysStr(todayStr(), -9), status: "completed" },
      { ...visit, date: addDaysStr(todayStr(), -2), status: "no_show" },
      { ...visit, date: todayStr(), status: "confirmed" },
    ]);
    const shown = async (jar: CookieJar) => {
      const res = await request(`/api/admin/reservations?date=${todayStr()}`, { jar });
      expect(res.status, res.body).toBe(200);
      return res.json<{ guest: object }[]>()[0].guest;
    };
    expect(await shown(await login(home.owner.email, home.owner.password))).toMatchObject({
      allergies: "Nüsse",
      vip: true,
      notes: "Fensterplatz",
      noShowCount: 1,
      visits: 2,
      lastVisit: addDaysStr(todayStr(), -9),
    });
    const service = await createUser({ role: "service", restaurantId: home.restaurant.id });
    expect(await shown(await login(service.email, service.password))).toEqual({
      id: guest.id,
      firstName: "Ida",
      lastName: "Kern",
      hasEmail: true,
    });
  });

  it("finds a guest in any spelling, of this restaurant only, and books by the found id", async () => {
    const home = await createOwnedRestaurant();
    const other = await createOwnedRestaurant();
    const jar = await login(home.owner.email, home.owner.password);
    const zoe = await addGuest(home, { firstName: "Zoë", lastName: "Müller", phone: "+49 611 1234567" });
    const sean = await addGuest(home, { firstName: "Seán", lastName: "O’Connor-Groß", phone: "0151 9988776" });
    const foreign = await addGuest(other, { firstName: "Zoë", lastName: "Müller", phone: "0611 1234567" });

    for (const q of ["zoe mue", "0611 123", "+49611123", "müller 0611"]) {
      const res = await request(`/api/admin/guests?q=${encodeURIComponent(q)}`, { jar });
      expect(res.json<{ id: string }[]>().map((g) => g.id), q).toEqual([zoe.id]);
    }

    for (const q of ["oconnor", "sean gross", "0049 151 998"]) {
      const res = await request(`/api/admin/guests?q=${encodeURIComponent(q)}`, { jar });
      expect(res.json<{ id: string }[]>().map((g) => g.id), q).toEqual([sean.id]);
    }

    const create = (guestId: string) =>
      request("/api/admin/reservations", { jar, json: { date: DATE, time: "18:00", partySize: 2, guestId } });
    expect((await create(zoe.id)).status).toBe(201);
    expect((await create(foreign.id)).status).toBe(404);
  });
});
