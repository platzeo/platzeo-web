/** Who is coming, guests who did not come, and the job that marks them (lib/no-shows.ts). */
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, dateStrInTz, timeStrInTz, todayStr } from "@/lib/dates";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { CRON_SECRET, auditOf } from "../helpers/events";
import { createOwnedRestaurant, createUser, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";
import { mailLink, toTestUrl, waitForMail } from "../helpers/mailpit";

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

describe("the rule for online bookings after no-shows", () => {
  it.each([
    ["none", 201, "confirmed"],
    ["request", 201, "pending"],
    ["block", 409, undefined],
  ] as const)("%s", async (noShowAction, status, booking) => {
    const home = await createOwnedRestaurant({ noShowAction, phone: "0611 4711", waitlistEnabled: true, groupRequestsEnabled: true });
    const often = await addGuest(home, { noShowCount: 2 });
    const once = await addGuest(home, { noShowCount: 1 });

    const res = await book(home, { email: often.email });
    expect(res.status, res.body).toBe(status);
    expect(res.json<{ status?: string }>().status).toBe(booking);
    if (status === 409) {
      expect(res.json()).toEqual({
        error: "Bitte rufen Sie uns für diese Reservierung an: 0611 4711",
        code: "CALL_US",
        params: { phone: "0611 4711" },
      });
    }
    // The waitlist and a request of a group: the same sentence, and a request stays one.
    const person = { firstName: "Ida", lastName: "Kern", email: often.email, date: DATE };
    const group = await request(`/api/booking/${home.restaurant.slug}/group-request`, {
      json: { ...person, time: "19:00", partySize: 9 },
    });
    expect(group.status, group.body).toBe(status);
    const wait = await request(`/api/booking/${home.restaurant.slug}/waitlist`, {
      json: { ...person, timeFrom: "19:00", timeTo: "20:00", partySize: 2 },
    });
    if (status === 409) for (const answer of [group, wait]) expect(answer.json()).toEqual(res.json());
    // There are tables, so nobody else has to wait.
    else expect(wait.json<{ code: string }>().code).toBe("WAITLIST_TABLE_FREE");

    // Below the threshold it is a booking like any other.
    expect((await book(home, { email: once.email }, "12:00")).json<{ status: string }>().status).toBe("confirmed");
  });

  it("knows the guest by the number, and asks first after the address was confirmed too", async () => {
    const home = await createOwnedRestaurant({ noShowAction: "request", requireEmailVerification: true });
    await addGuest(home, { noShowCount: 3, phone: "0611 / 123 45" });
    const email = uniqueEmail("neu");
    const res = await book(home, { email, phone: "+49 611 12345" });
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
  const run = async () => {
    const res = await request("/api/cron/events?job=push", { bearer: CRON_SECRET });
    expect(res.status, res.body).toBe(200);
  };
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

    const jar = await login(home.owner.email, home.owner.password);
    expect((await patch(jar, due.id, { status: "confirmed" })).status).toBe(200);
    await run();
    expect((await now(due.id)).status).toBe("confirmed");
  });

  it("while people seat and move the same reservations", async () => {
    const home = await createOwnedRestaurant({ autoNoShowMinutes: 30, autoNoShowSince: minutesAgo(100) });
    const jar = await login(home.owner.email, home.owner.password);
    const rows = await Promise.all(Array.from({ length: 9 }, () => reservation(home, 45)));
    const [seated, noted, left] = [rows.slice(0, 3), rows.slice(3, 6), rows.slice(6)];

    const answers = await Promise.all([
      ...seated.map((r) => patch(jar, r.id, { status: "seated" })),
      ...noted.map((r) => patch(jar, r.id, { partySize: 5 })),
      run(),
      run(),
    ]);
    for (const res of answers.slice(0, 6)) expect(res!.status, res!.body).toBe(200);
    await run();

    for (const r of seated) expect((await now(r.id)).status).toBe("seated");
    for (const r of noted) expect((await now(r.id)).partySize).toBe(5);
    for (const r of left) expect((await now(r.id)).status).toBe("no_show");
    // Whoever was first: the guest's count says what the reservation says.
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
    const foreign = await addGuest(other, { firstName: "Zoë", lastName: "Müller", phone: "0611 1234567" });

    for (const q of ["zoe mue", "0611 123", "+49611123", "müller 0611"]) {
      const res = await request(`/api/admin/guests?q=${encodeURIComponent(q)}`, { jar });
      expect(res.json<{ id: string }[]>().map((g) => g.id), q).toEqual([zoe.id]);
    }

    const create = (guestId: string) =>
      request("/api/admin/reservations", { jar, json: { date: DATE, time: "18:00", partySize: 2, guestId } });
    expect((await create(zoe.id)).status).toBe(201);
    expect((await create(foreign.id)).status).toBe(404);
  });
});
