/**
 * Activities in the admin API: categories, activities with their opening
 * hours, the bookings list, bookings entered by staff, status changes with
 * their mails, and deleting.
 *
 * - A second category with the same slug answers 409 SLUG_TAKEN, never 500.
 * - An id that is none answers 404.
 * - An update changes only what the request names.
 * - Opening hours may run past midnight ("25:00"); empty, reversed, too
 *   long and overlapping windows are refused, and a refused set changes
 *   nothing.
 * - The list is filtered, ordered and counted by the server; the guest on a
 *   booking is the name, with `guests.read` also e-mail and phone.
 * - Deleting an activity with bookings to come needs `force`, and mails
 *   their guests.
 * - The guest hears about a confirmed request and a cancellation.
 * - The public book route refuses a time outside the opening hours and an
 *   activity whose category is switched off.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { guestMailSettled } from "../helpers/events";
import { createUser } from "../helpers/fixtures";
import { request, tenantRequest, type CookieJar, type TestResponse } from "../helpers/http";
import { expectNoMail, mailsTo, waitForMail } from "../helpers/mailpit";
import { addMember, buildRolesWorld, sessionOf, type RolesWorld } from "../helpers/roles";
import { addDaysStr, todayStr, zonedDateTime } from "@/lib/dates";

let world: RolesWorld;
let owner: CookieJar;
let host: CookieJar;
let foreign: CookieJar;
let restaurantId: string;
let slug: string;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const json = (res: TestResponse) => res.json<Json>();
const call = (method: string, path: string, jar: CookieJar, body?: unknown) =>
  request(path, { method, jar, ...(body === undefined ? {} : { json: body }) });
const post = (path: string, jar: CookieJar, body: unknown) => call("POST", path, jar, body);
const put = (path: string, jar: CookieJar, body: unknown) => call("PUT", path, jar, body);
const patch = (path: string, jar: CookieJar, body: unknown) => call("PATCH", path, jar, body);
const del = (path: string, jar: CookieJar) => call("DELETE", path, jar);

/** A restaurant day `days` from today and an instant on it (restaurant time). */
const dayIn = (days: number) => addDaysStr(todayStr(), days);
const at = (days: number, time: string) => zonedDateTime(dayIn(days), time);

let counter = 0;
/** An activity of A1 with two units, own hours 10:00–22:00 every day. */
async function activity(overrides: Json = {}): Promise<Json> {
  counter += 1;
  const res = await post("/api/admin/resources", owner, {
    name: `Testbahn ${counter}`,
    quantity: 2,
    maxPartySize: 4,
    minDurationMinutes: 60,
    maxDurationMinutes: 120,
    slotIntervalMinutes: 30,
    maxAdvanceDays: 60,
    useRestaurantHours: false,
    hours: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, startTime: "10:00", endTime: "22:00" })),
    ...overrides,
  });
  expect(res.status, res.body).toBe(201);
  return json(res);
}

async function guest(email = uniqueEmail("gast"), lastName = "Buchung") {
  const [row] = await db
    .insert(schema.guests)
    .values({ restaurantId, firstName: "Greta", lastName, email, phone: "+49 40 5550100", notes: "Nur für das Team" })
    .returning();
  return row;
}

async function booking(
  resourceId: string,
  guestId: string,
  days: number,
  time: string,
  status: "pending" | "confirmed" | "cancelled" | "completed" | "no_show" = "confirmed",
) {
  const startsAt = at(days, time);
  const [row] = await db
    .insert(schema.resourceBookings)
    .values({
      restaurantId,
      resourceId,
      guestId,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 3600_000),
      partySize: 2,
      status,
    })
    .returning();
  return row;
}

const statusOf = async (id: string) =>
  (await db.select().from(schema.resourceBookings).where(eq(schema.resourceBookings.id, id)))[0]?.status;

beforeAll(async () => {
  await resetDb();
  world = await buildRolesWorld();
  owner = await sessionOf(world.members.restaurant_owner);
  host = await sessionOf(world.members.host);
  foreign = await sessionOf(world.foreignOwner);
  restaurantId = world.a1.restaurant.id;
  slug = world.a1.restaurant.slug;
}, 120_000);

describe("ids that are none", () => {
  it("answer 404 with a code, never 500", async () => {
    const calls: [string, string, unknown?][] = [
      ["GET", "/api/admin/resources/abc"],
      ["PUT", "/api/admin/resources/abc", { name: "x" }],
      ["DELETE", "/api/admin/resources/abc"],
      ["GET", "/api/admin/resources/abc/hours"],
      ["PUT", "/api/admin/resources/abc/hours", { hours: [] }],
      ["PATCH", "/api/admin/resource-bookings/abc", { status: "confirmed" }],
      ["DELETE", "/api/admin/resource-bookings/abc"],
      ["PUT", "/api/admin/resource-categories/abc", { name: "x" }],
      ["DELETE", "/api/admin/resource-categories/abc"],
    ];
    for (const [method, path, body] of calls) {
      const res = await call(method, path, owner, body);
      expect(res.status, `${method} ${path}`).toBe(404);
      expect(json(res).code, `${method} ${path}`).toBe("NOT_FOUND");
    }
  });

  it("answer 404 for rows of another restaurant", async () => {
    expect((await call("GET", `/api/admin/resources/${world.a1.resource.id}`, foreign)).status).toBe(404);
    expect((await patch(`/api/admin/resource-bookings/${world.a1.resourceBooking.id}`, foreign, { notes: "x" })).status).toBe(404);
    expect((await del(`/api/admin/resource-categories/${world.a1.category.id}`, foreign)).status).toBe(404);
  });

  it("answer 400 to a body that is not JSON", async () => {
    const res = await request("/api/admin/resources", { method: "POST", jar: owner, body: "{", headers: { "Content-Type": "application/json" } });
    expect(res.status).toBe(400);
    expect(json(res).code).toBe("INVALID_JSON");
  });
});

describe("categories", () => {
  it("refuses a slug that is taken with 409 and suggests a free one", async () => {
    const first = await post("/api/admin/resource-categories", owner, { name: "Dart", slug: "dart" });
    expect(first.status).toBe(201);
    const again = await post("/api/admin/resource-categories", owner, { name: "Dart", slug: "dart" });
    expect(again.status).toBe(409);
    expect(json(again)).toMatchObject({ code: "SLUG_TAKEN", suggestion: "dart-2" });
    expect(json(again).errors.slug).toMatch(/schon vergeben/);

    const second = await post("/api/admin/resource-categories", owner, { name: "Dart", slug: "dart-2" });
    expect(second.status).toBe(201);
    const renamed = await put(`/api/admin/resource-categories/${json(second).id}`, owner, { slug: "dart" });
    expect(renamed.status).toBe(409);
    expect(json(renamed)).toMatchObject({ code: "SLUG_TAKEN", suggestion: "dart-3" });

    // The same slug in another restaurant is nobody's business.
    expect((await post("/api/admin/resource-categories", foreign, { name: "Dart", slug: "dart" })).status).toBe(201);
  });

  it("names the wrong fields in German", async () => {
    const res = await post("/api/admin/resource-categories", owner, { name: "", slug: "Mit Leerzeichen" });
    expect(res.status).toBe(400);
    expect(json(res).code).toBe("VALIDATION_FAILED");
    expect(json(res).errors.name).toBe("Name ist erforderlich");
    expect(json(res).errors.slug).toMatch(/Kleinbuchstaben/);
  });

  it("an update changes only what it names", async () => {
    const created = json(await post("/api/admin/resource-categories", owner, { name: "Kegeln", slug: "kegeln", description: "Zwei Bahnen", icon: "Trophy" }));
    const renamed = json(await put(`/api/admin/resource-categories/${created.id}`, owner, { name: "Kegelbahnen" }));
    expect(renamed).toMatchObject({ name: "Kegelbahnen", slug: "kegeln", description: "Zwei Bahnen", icon: "Trophy", isActive: true });
  });

  it("deleting a category keeps its activities", async () => {
    const category = json(await post("/api/admin/resource-categories", owner, { name: "Raum", slug: "raum" }));
    const res = await activity({ categoryId: category.id });
    expect((await del(`/api/admin/resource-categories/${category.id}`, owner)).status).toBe(200);
    const [row] = await db.select().from(schema.resources).where(eq(schema.resources.id, res.id));
    expect(row.categoryId).toBeNull();
  });
});

describe("activities and their opening hours", () => {
  it("puts the message at the field when the longest duration is below the shortest", async () => {
    const res = await post("/api/admin/resources", owner, { name: "Bahn", minDurationMinutes: 120, maxDurationMinutes: 60 });
    expect(res.status).toBe(400);
    expect(json(res).errors.maxDurationMinutes).toBe("Die längste Dauer darf nicht kürzer sein als die kürzeste");

    const created = await activity();
    const update = await put(`/api/admin/resources/${created.id}`, owner, { minDurationMinutes: 180 });
    expect(update.status).toBe(400);
    expect(json(update).errors.minDurationMinutes).toMatch(/längste Dauer/);
  });

  it("an update changes only what it names: moving on the plan keeps the description", async () => {
    const created = await activity({ description: "Mit Bande" });
    const moved = json(await put(`/api/admin/resources/${created.id}`, owner, { posX: 3, posY: 4 }));
    expect(moved).toMatchObject({ posX: 3, posY: 4, description: "Mit Bande", quantity: 2 });
  });

  it("stores hours past midnight and hands times back without seconds", async () => {
    const created = await activity();
    const saved = await put(`/api/admin/resources/${created.id}/hours`, owner, {
      hours: [
        { dayOfWeek: 5, startTime: "17:00", endTime: "25:00" },
        // As the database returns a start: with seconds.
        { dayOfWeek: 4, startTime: "17:00:00", endTime: "25:00" },
        { dayOfWeek: 0, startTime: "10:00", endTime: "22:00" },
      ],
    });
    expect(saved.status).toBe(200);
    expect(saved.json<Json[]>().map((h) => `${h.dayOfWeek} ${h.startTime}-${h.endTime}`)).toEqual([
      "0 10:00-22:00",
      "4 17:00-25:00",
      "5 17:00-25:00",
    ]);
    // What was read can be sent back as it is.
    const read = (await call("GET", `/api/admin/resources/${created.id}/hours`, owner)).json<Json[]>();
    const again = await put(`/api/admin/resources/${created.id}/hours`, owner, {
      hours: read.map(({ dayOfWeek, startTime, endTime, isActive }) => ({ dayOfWeek, startTime, endTime, isActive })),
    });
    expect(again.status).toBe(200);
    const single = json(await call("GET", `/api/admin/resources/${created.id}`, owner));
    expect(single.openingHours[1]).toMatchObject({ startTime: "17:00", endTime: "25:00" });
  });

  it("refuses empty, reversed, too long and overlapping windows, row by row", async () => {
    const created = await activity();
    const res = await put(`/api/admin/resources/${created.id}/hours`, owner, {
      hours: [
        { dayOfWeek: 0, startTime: "10:00", endTime: "22:00" },
        { dayOfWeek: 0, startTime: "12:00", endTime: "14:00" },
        { dayOfWeek: 1, startTime: "22:00", endTime: "10:00" },
        { dayOfWeek: 2, startTime: "18:00", endTime: "18:00" },
        { dayOfWeek: 3, startTime: "08:00", endTime: "32:30" },
      ],
    });
    expect(res.status).toBe(400);
    expect(json(res).code).toBe("VALIDATION_FAILED");
    expect(Object.keys(json(res).rowErrors)).toEqual(["1", "2", "3", "4"]);
    expect(json(res).rowErrors[1]).toMatch(/überschneidet/);
    expect(json(res).rowErrors[2]).toMatch(/nach dem Beginn/);
    expect(json(res).rowErrors[3]).toMatch(/keine Dauer/);
    expect(json(res).rowErrors[4]).toMatch(/24 Stunden/);
    // Nothing of the refused set was written.
    const kept = await db.select().from(schema.resourceOpeningHours).where(eq(schema.resourceOpeningHours.resourceId, created.id));
    expect(kept).toHaveLength(7);
  });

  it("saves fields and hours in one step, or neither", async () => {
    const created = await activity();
    const refused = await put(`/api/admin/resources/${created.id}`, owner, {
      name: "Umbenannt",
      hours: [{ dayOfWeek: 0, startTime: "18:00", endTime: "18:00" }],
    });
    expect(refused.status).toBe(400);
    expect(json(await call("GET", `/api/admin/resources/${created.id}`, owner)).name).toBe(created.name);

    const saved = await put(`/api/admin/resources/${created.id}`, owner, {
      name: "Umbenannt",
      hours: [{ dayOfWeek: 0, startTime: "18:00", endTime: "26:00" }],
    });
    expect(saved.status).toBe(200);
    const after = json(await call("GET", `/api/admin/resources/${created.id}`, owner));
    expect(after.name).toBe("Umbenannt");
    expect(after.openingHours).toHaveLength(1);

    const fresh = await post("/api/admin/resources", owner, { name: "Halb", hours: [{ dayOfWeek: 0, startTime: "18:00", endTime: "18:00" }] });
    expect(fresh.status).toBe(400);
    expect(await db.select().from(schema.resources).where(and(eq(schema.resources.restaurantId, restaurantId), eq(schema.resources.name, "Halb")))).toHaveLength(0);
  });
});

describe("the bookings list", () => {
  let res: Json;
  let anna: typeof schema.guests.$inferSelect;
  let oezlem: typeof schema.guests.$inferSelect;

  beforeAll(async () => {
    res = await activity();
    anna = await guest(uniqueEmail("anna"), "Müller");
    oezlem = await guest(uniqueEmail("oezlem"), "Öztürk");
    await booking(res.id, anna.id, 3, "18:00");
    await booking(res.id, oezlem.id, 1, "12:00", "pending");
    await booking(res.id, anna.id, 2, "15:00", "cancelled");
    await booking(res.id, oezlem.id, -2, "18:00", "completed");
    await booking(res.id, anna.id, -1, "18:00", "no_show");
  });

  const list = async (query: string, jar: CookieJar = owner) => json(await call("GET", `/api/admin/resource-bookings?resourceId=${res.id}&${query}`, jar));

  it("is sorted soonest first and counts what the filters match", async () => {
    const all = await list("");
    expect(all.total).toBe(5);
    const times = all.bookings.map((b: Json) => b.startsAt);
    expect(times).toEqual([...times].sort());
    expect((await list("order=desc")).bookings.map((b: Json) => b.startsAt)).toEqual([...times].reverse());
    expect(typeof all.openRequests).toBe("number");
    expect(all.openRequests).toBeGreaterThanOrEqual(1);
  });

  it("filters by restaurant days, status and guest name, and pages", async () => {
    const coming = await list(`from=${todayStr()}`);
    expect(coming.total).toBe(3);
    const past = await list(`to=${dayIn(-1)}&order=desc`);
    expect(past.bookings.map((b: Json) => b.status)).toEqual(["no_show", "completed"]);
    const oneDay = await list(`from=${dayIn(3)}&to=${dayIn(3)}`);
    expect(oneDay.total).toBe(1);

    expect((await list("status=pending")).total).toBe(1);
    expect((await list("status=cancelled,no_show")).total).toBe(2);
    // As staff type it: without the umlaut, last name first.
    expect((await list(`q=${encodeURIComponent("ozturk greta")}`)).total).toBe(2);
    expect((await list("q=niemand")).total).toBe(0);

    const page = await list("limit=2&offset=2");
    expect(page.bookings).toHaveLength(2);
    expect(page.total).toBe(5);
    expect(page.bookings[0].id).toBe((await list("")).bookings[2].id);
  });

  it("refuses parameters that make no sense with 400 and a German sentence", async () => {
    for (const bad of ["from=gestern", "to=2026-13-40", "status=offen", "resourceId=abc", "limit=0", "limit=500", "offset=-1", "order=up"]) {
      const answer = await call("GET", `/api/admin/resource-bookings?${bad}`, owner);
      expect(answer.status, bad).toBe(400);
      expect(json(answer).code, bad).toBe("INVALID_PARAMETER");
      expect(json(answer).error, bad).not.toMatch(/invalid|parameter/i);
    }
  });

  it("shows name, e-mail and phone with guests.read, and never the guest row", async () => {
    const [first] = (await list("status=confirmed")).bookings;
    expect(Object.keys(first.guest).sort()).toEqual(["email", "firstName", "id", "lastName", "phone"]);
    expect(first.guest.email).toBe(anna.email);
    expect(first.guestHasEmail).toBe(true);
    expect(Object.keys(first.resource).sort()).toEqual(["id", "isActive", "maxPartySize", "name"]);
  });

  it("shows only the name to a role without guests.read", async () => {
    const [role] = await db
      .insert(schema.customRoles)
      .values({ restaurantId, name: "Nur Buchungen", permissions: ["resources.read", "resources.bookings.read", "resources.bookings.update"] })
      .returning();
    const person = await createUser({ role: "viewer", orgId: world.orgA.id });
    await addMember(person.user.id, restaurantId, "viewer", { customRoleId: role.id });
    const jar = await sessionOf(person);

    const [first] = (await list("status=confirmed", jar)).bookings;
    expect(first.guest).toEqual({ id: anna.id, firstName: "Greta", lastName: "Müller" });
    // The page may still say whether a mail can reach the guest.
    expect(first.guestHasEmail).toBe(true);

    const entered = await post("/api/admin/resource-bookings", jar, {
      resourceId: res.id,
      startsAt: `${dayIn(9)}T18:00`,
      durationMinutes: 60,
      partySize: 2,
      firstName: "Nora",
      lastName: "Namenlos",
      email: uniqueEmail("nora"),
      notifyGuest: false,
    });
    expect(entered.status).toBe(201);
    expect(Object.keys(json(entered).guest).sort()).toEqual(["firstName", "id", "lastName"]);
  });
});

describe("staff enter a booking", () => {
  let res: Json;
  beforeAll(async () => {
    res = await activity();
  });
  const enter = (body: Json, jar: CookieJar = host) =>
    post("/api/admin/resource-bookings", jar, { resourceId: res.id, durationMinutes: 60, partySize: 2, firstName: "Hanna", lastName: "Telefon", ...body });

  it("confirms it at once, at the restaurant's time, and mails the confirmation", async () => {
    const email = uniqueEmail("hanna");
    const created = await enter({ startsAt: `${dayIn(5)}T18:00`, email, phone: "040 4711", notes: "am Telefon" });
    expect(created.status, created.body).toBe(201);
    const body = json(created);
    expect(body).toMatchObject({ status: "confirmed", source: "phone", guestNotified: true, warnings: [] });
    expect(new Date(body.startsAt).getTime()).toBe(at(5, "18:00").getTime());
    expect(new Date(body.endsAt).getTime()).toBe(at(5, "19:00").getTime());
    const mail = await waitForMail({ to: email, subject: "Buchung bestätigt" });
    expect(mail.html).toContain("resource_token=");

    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "resource.booking.created"), eq(schema.auditLog.entityId, body.id)));
    expect(audit.actorKind).toBe("user");
  });

  it("takes a guest with a phone number only, or with a name only, and sends nothing", async () => {
    const byPhone = await enter({ startsAt: `${dayIn(6)}T12:00`, phone: "040 998877" });
    expect(byPhone.status).toBe(201);
    expect(json(byPhone)).toMatchObject({ guestNotified: false, guestHasEmail: false });
    expect(json(byPhone).guest.email).toBe("");
    const byName = await enter({ startsAt: `${dayIn(6)}T14:00`, firstName: "Ida", lastName: "Voss" });
    expect(byName.status).toBe(201);
    // The same name again is the same guest.
    const again = await enter({ startsAt: `${dayIn(7)}T14:00`, firstName: "Ida", lastName: "Voss" });
    expect(json(again).guest.id).toBe(json(byName).guest.id);
  });

  it("sends no mail with notifyGuest false", async () => {
    const email = uniqueEmail("still");
    const created = await enter({ startsAt: `${dayIn(6)}T16:00`, email, notifyGuest: false });
    expect(json(created).guestNotified).toBe(false);
    await expectNoMail(email, 1500);
  });

  it("refuses the booking when no unit is free, unless forced", async () => {
    const start = `${dayIn(8)}T18:00`;
    expect((await enter({ startsAt: start })).status).toBe(201);
    expect((await enter({ startsAt: start, firstName: "Zwei" })).status).toBe(201);
    const third = await enter({ startsAt: `${dayIn(8)}T18:30`, firstName: "Drei" });
    expect(third.status).toBe(409);
    expect(json(third).code).toBe("RESOURCE_FULL");
    const forced = await enter({ startsAt: `${dayIn(8)}T18:30`, firstName: "Drei", force: true });
    expect(forced.status).toBe(201);
  });

  it("warns about a time outside the opening hours instead of refusing it", async () => {
    const early = await enter({ startsAt: `${dayIn(9)}T08:00` });
    expect(early.status).toBe(201);
    expect(json(early).warnings).toEqual([{ code: "OUTSIDE_HOURS", message: expect.stringMatching(/außerhalb der Öffnungszeiten/) }]);
    const offGrid = await enter({ startsAt: `${dayIn(9)}T15:10` });
    expect(json(offGrid).warnings[0].code).toBe("OFF_GRID");
  });

  it("refuses too many persons, missing names and an activity that is switched off", async () => {
    const big = await enter({ startsAt: `${dayIn(10)}T18:00`, partySize: 9 });
    expect(big.status).toBe(400);
    expect(json(big).errors.partySize).toMatch(/höchstens 4 Personen/);

    const empty = await post("/api/admin/resource-bookings", host, { resourceId: res.id, partySize: 2 });
    expect(empty.status).toBe(400);
    expect(Object.keys(json(empty).errors).sort()).toEqual(["firstName", "lastName", "startsAt"]);

    const off = await activity({ isActive: false });
    const refused = await enter({ resourceId: off.id, startsAt: `${dayIn(10)}T18:00` });
    expect(refused.status).toBe(409);
    expect(json(refused).code).toBe("RESOURCE_INACTIVE");

    const elsewhere = await enter({ resourceId: world.b1.resource.id, startsAt: `${dayIn(10)}T18:00` });
    expect(elsewhere.status).toBe(400);
    expect(json(elsewhere).errors.resourceId).toBeTruthy();
  });

  // AR-06 / VG-07: seconds were stored as sent and then blocked the next slot.
  it("refuses a start or an end with seconds, with a sentence at the field", async () => {
    const start = at(11, "18:00");
    const withSeconds = (d: Date, seconds: number) => new Date(d.getTime() + seconds * 1000).toISOString();
    const lateStart = await enter({ startsAt: withSeconds(start, 25) });
    expect(lateStart.status, lateStart.body).toBe(400);
    expect(json(lateStart).errors).toEqual({ startsAt: expect.stringMatching(/ohne Sekunden/) });
    const lateEnd = await enter({
      startsAt: start.toISOString(),
      endsAt: withSeconds(at(11, "19:00"), 25),
      durationMinutes: undefined,
    });
    expect(lateEnd.status, lateEnd.body).toBe(400);
    expect(json(lateEnd).errors).toEqual({ endsAt: expect.stringMatching(/ohne Sekunden/) });
    expect(
      await db.select().from(schema.resourceBookings).where(and(eq(schema.resourceBookings.resourceId, res.id), eq(schema.resourceBookings.startsAt, start))),
    ).toHaveLength(0);
    // To the minute it goes through, with any length.
    const exact = await enter({ startsAt: start.toISOString(), endsAt: at(11, "19:20").toISOString(), durationMinutes: undefined });
    expect(exact.status, exact.body).toBe(201);
  });

  // LG-08: the booking page offers no activity while an event takes the
  // whole house. Staff may enter one, and are told.
  it("warns about an event that takes the whole house", async () => {
    const [event] = await db
      .insert(schema.events)
      .values({
        restaurantId,
        title: "Firmenfeier",
        slug: `firmenfeier-${Date.now()}`,
        startsAt: at(12, "18:00"),
        endsAt: at(12, "22:00"),
        blockEnabled: true,
        blockWholeHouse: true,
      })
      .returning();
    const during = await enter({ startsAt: `${dayIn(12)}T19:00` });
    expect(during.status, during.body).toBe(201);
    expect(json(during).warnings).toEqual([
      { code: "EVENT_WHOLE_HOUSE", message: expect.stringMatching(/Veranstaltung.*ganze Haus/) },
    ]);
    // Before it starts there is nothing to say.
    const before = await enter({ startsAt: `${dayIn(12)}T16:00` });
    expect(json(before).warnings).toEqual([]);

    // S2BK-3: the same hint when a booking is put back into that time, and
    // none for a change that does not put it there.
    const change = (id: string, body: Record<string, unknown>) =>
      patch(`/api/admin/resource-bookings/${id}`, owner, body);
    const cancelled = await change(json(during).id, { status: "cancelled", notifyGuest: false });
    expect(cancelled.status, cancelled.body).toBe(200);
    expect(json(cancelled).warnings).toEqual([]);
    const back = await change(json(during).id, { status: "confirmed", notifyGuest: false });
    expect(back.status, back.body).toBe(200);
    expect(json(back).warnings).toEqual([
      { code: "EVENT_WHOLE_HOUSE", message: expect.stringMatching(/Veranstaltung.*ganze Haus/) },
    ]);
    expect(json(await change(json(during).id, { notes: "Fenster" })).warnings).toEqual([]);
    expect(json(await change(json(before).id, { status: "cancelled", notifyGuest: false })).warnings).toEqual([]);
    expect(json(await change(json(before).id, { status: "confirmed", notifyGuest: false })).warnings).toEqual([]);
    await db.delete(schema.events).where(eq(schema.events.id, event.id));
  });

  it("books an activity that is not offered online", async () => {
    const internal = await activity({ isOnlineBookable: false });
    expect((await enter({ resourceId: internal.id, startsAt: `${dayIn(10)}T19:00` })).status).toBe(201);
  });
});

describe("status changes", () => {
  let res: Json;
  beforeAll(async () => {
    res = await activity();
  });

  it("mail the guest when a request is confirmed and when a booking is cancelled, and for nothing else", async () => {
    const g = await guest();
    const b = await booking(res.id, g.id, 4, "18:00", "pending");

    const confirmed = await patch(`/api/admin/resource-bookings/${b.id}`, host, { status: "confirmed" });
    expect(json(confirmed)).toMatchObject({ status: "confirmed", guestNotified: true });
    await waitForMail({ to: g.email, subject: "Buchung bestätigt" });

    const notes = await patch(`/api/admin/resource-bookings/${b.id}`, host, { notes: "Fensterplatz" });
    expect(json(notes).guestNotified).toBe(false);

    const cancelled = await patch(`/api/admin/resource-bookings/${b.id}`, host, { status: "cancelled" });
    expect(json(cancelled)).toMatchObject({ status: "cancelled", guestNotified: true });
    const mail = await waitForMail({ to: g.email, subject: "Ihre Buchung wurde storniert" });
    expect(mail.html).toContain(res.name);

    // Back to confirmed: the guest read that it is off, so they hear that it is on again (AC-205).
    const back = await patch(`/api/admin/resource-bookings/${b.id}`, host, { status: "confirmed" });
    expect(json(back).guestNotified).toBe(true);
    await guestMailSettled();
    expect(await mailsTo(g.email)).toHaveLength(3);
  });

  it("send nothing with notifyGuest false, without an address, or for a booking that is over", async () => {
    const g = await guest();
    const quiet = await booking(res.id, g.id, 4, "12:00");
    expect(json(await patch(`/api/admin/resource-bookings/${quiet.id}`, host, { status: "cancelled", notifyGuest: false })).guestNotified).toBe(false);
    const over = await booking(res.id, g.id, -3, "12:00");
    expect(json(await patch(`/api/admin/resource-bookings/${over.id}`, host, { status: "cancelled" })).guestNotified).toBe(false);
    await expectNoMail(g.email, 1500);

    const noAddress = await guest("tel-0405550199-ohne@platzeo.invalid", "Ohne");
    const b = await booking(res.id, noAddress.id, 4, "14:00");
    expect(json(await patch(`/api/admin/resource-bookings/${b.id}`, host, { status: "cancelled" })).guestNotified).toBe(false);
  });

  it("do not overbook: a cancelled booking comes back only while a unit is free, or with force", async () => {
    const g = await guest();
    const first = await booking(res.id, g.id, 11, "18:00");
    await booking(res.id, g.id, 11, "18:00");
    await patch(`/api/admin/resource-bookings/${first.id}`, host, { status: "cancelled", notifyGuest: false });
    await booking(res.id, g.id, 11, "18:30");

    const back = await patch(`/api/admin/resource-bookings/${first.id}`, host, { status: "confirmed" });
    expect(back.status).toBe(409);
    expect(json(back).code).toBe("RESOURCE_FULL");
    expect(await statusOf(first.id)).toBe("cancelled");

    const forced = await patch(`/api/admin/resource-bookings/${first.id}`, host, { status: "confirmed", force: true });
    expect(forced.status).toBe(200);
    expect(await statusOf(first.id)).toBe("confirmed");
  });

  it("refuse more persons than the activity allows", async () => {
    const g = await guest();
    const b = await booking(res.id, g.id, 12, "18:00");
    const big = await patch(`/api/admin/resource-bookings/${b.id}`, host, { partySize: 500 });
    expect(big.status).toBe(400);
    expect(json(big).errors.partySize).toMatch(/höchstens 4 Personen/);
    expect((await patch(`/api/admin/resource-bookings/${b.id}`, host, { partySize: 4 })).status).toBe(200);
  });
});

describe("deleting", () => {
  it("an activity with bookings to come needs force, and then mails their guests", async () => {
    const res = await activity();
    const withMail = await guest();
    const alsoMail = await guest();
    const noAddress = await guest("tel-0405550188-niemand@platzeo.invalid", "Niemand");
    await booking(res.id, withMail.id, 5, "18:00");
    await booking(res.id, alsoMail.id, 6, "18:00", "pending");
    await booking(res.id, noAddress.id, 7, "18:00");
    await booking(res.id, withMail.id, -5, "18:00", "completed");

    const listed = (await call("GET", "/api/admin/resources", owner)).json<Json[]>().find((r) => r.id === res.id);
    expect(listed?.comingBookings).toBe(3);

    expect((await del(`/api/admin/resources/${res.id}`, host)).status).toBe(403);
    const refused = await del(`/api/admin/resources/${res.id}`, owner);
    expect(refused.status).toBe(409);
    expect(json(refused)).toMatchObject({ code: "RESOURCE_HAS_BOOKINGS", count: 3, guestsWithEmail: 2 });
    expect(await db.select().from(schema.resourceBookings).where(eq(schema.resourceBookings.resourceId, res.id))).toHaveLength(4);

    const forced = await del(`/api/admin/resources/${res.id}?force=1`, owner);
    expect(forced.status).toBe(200);
    expect(json(forced)).toMatchObject({ success: true, cancelledBookings: 3, guestsNotified: 2 });
    await waitForMail({ to: withMail.email, subject: "Ihre Buchung wurde storniert" });
    // The open request never was a booking: its guest reads that it was turned down (V2A-502).
    await waitForMail({ to: alsoMail.email, subject: "Ihre Anfrage konnte nicht bestätigt werden" });
    await guestMailSettled();
    expect(await mailsTo(withMail.email)).toHaveLength(1);
    expect(await db.select().from(schema.resources).where(eq(schema.resources.id, res.id))).toHaveLength(0);
    expect(await db.select().from(schema.resourceBookings).where(eq(schema.resourceBookings.resourceId, res.id))).toHaveLength(0);
  });

  it("an activity without bookings to come goes at once", async () => {
    const res = await activity();
    const g = await guest();
    await booking(res.id, g.id, -5, "18:00", "completed");
    await booking(res.id, g.id, 5, "18:00", "cancelled");
    const gone = await del(`/api/admin/resources/${res.id}`, owner);
    expect(gone.status).toBe(200);
    expect(json(gone)).toMatchObject({ cancelledBookings: 0, guestsNotified: 0 });
    await expectNoMail(g.email, 1000);
  });

  it("a booking that is still to come is a cancellation for the guest, unless told otherwise", async () => {
    const res = await activity();
    const g = await guest();
    const first = await booking(res.id, g.id, 5, "18:00");
    expect((await del(`/api/admin/resource-bookings/${first.id}`, host)).status).toBe(403);
    const gone = await del(`/api/admin/resource-bookings/${first.id}`, owner);
    expect(json(gone)).toMatchObject({ success: true, guestNotified: true });
    await waitForMail({ to: g.email, subject: "Ihre Buchung wurde storniert" });

    const second = await booking(res.id, g.id, 6, "18:00");
    expect(json(await del(`/api/admin/resource-bookings/${second.id}?notifyGuest=0`, owner)).guestNotified).toBe(false);
    const past = await booking(res.id, g.id, -6, "18:00", "completed");
    expect(json(await del(`/api/admin/resource-bookings/${past.id}`, owner)).guestNotified).toBe(false);
    await guestMailSettled();
    expect(await mailsTo(g.email)).toHaveLength(1);
  });
});

describe("the public booking routes", () => {
  let res: Json;
  const book = (start: Date, minutes: number) =>
    tenantRequest(slug, `/api/booking/${slug}/resources/book`, {
      method: "POST",
      json: {
        resourceId: res.id,
        startsAt: start.toISOString(),
        endsAt: new Date(start.getTime() + minutes * 60_000).toISOString(),
        partySize: 2,
        firstName: "Ada",
        lastName: "Online",
        email: uniqueEmail("ada"),
        phone: "+49 40 123456",
      },
    });

  beforeAll(async () => {
    res = await activity();
  });

  it("refuse a time outside the opening hours and off the grid, and take one inside", async () => {
    for (const [time, label] of [["03:00", "at night"], ["22:30", "after closing"], ["15:10", "off the grid"], ["21:30", "runs past closing"]]) {
      const refused = await book(at(4, time), 60);
      expect(refused.status, label).toBe(400);
      expect(json(refused).code, label).toBe("RESOURCE_OUTSIDE_HOURS");
    }
    const taken = await book(at(4, "13:00"), 60);
    expect(taken.status, taken.body).toBe(201);
  });

  it("hide and refuse an activity whose category is switched off", async () => {
    const category = json(await post("/api/admin/resource-categories", owner, { name: "Billard", slug: "billard" }));
    await put(`/api/admin/resources/${res.id}`, owner, { categoryId: category.id });
    const listed = async () => json(await tenantRequest(slug, `/api/booking/${slug}/resources`)).resources.some((r: Json) => r.id === res.id);
    expect(await listed()).toBe(true);

    await put(`/api/admin/resource-categories/${category.id}`, owner, { isActive: false });
    expect(await listed()).toBe(false);
    const slots = await tenantRequest(slug, `/api/booking/${slug}/resources/${res.id}/slots?date=${dayIn(4)}&partySize=2&durationMinutes=60`);
    expect(slots.status).toBe(404);
    const refused = await book(at(4, "16:00"), 60);
    expect(refused.status).toBe(404);
    expect(json(refused).code).toBe("RESOURCE_NOT_FOUND");

    await put(`/api/admin/resource-categories/${category.id}`, owner, { isActive: true });
    expect(await listed()).toBe(true);
    expect((await book(at(4, "16:00"), 60)).status).toBe(201);
  });

  it("offer the slots that end after midnight for a window until 25:00", async () => {
    await put(`/api/admin/resources/${res.id}/hours`, owner, {
      hours: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, startTime: "17:00", endTime: "25:00" })),
    });
    const slots = json(await tenantRequest(slug, `/api/booking/${slug}/resources/${res.id}/slots?date=${dayIn(4)}&partySize=2&durationMinutes=60`));
    const times = slots.slots.map((s: Json) => s.time);
    expect(times[0]).toBe("17:00");
    expect(times).toContain("23:30");
  });

  // AR-09: until 25:00 means a booking can start at midnight. The booking
  // page asks for those starts; a caller that builds the start from the date
  // and "HH:MM" does not get them, because "00:00" on that list is the next day.
  it("offer the starts after midnight to the booking page, and take one", async () => {
    const url = `/api/booking/${slug}/resources/${res.id}/slots?date=${dayIn(4)}&partySize=2&durationMinutes=60`;
    const plain = json(await tenantRequest(slug, url)).slots as Json[];
    expect(plain.some((s) => s.nextDay)).toBe(false);
    expect(plain.at(-1)?.time).toBe("23:30");
    expect(plain[0].startsAt).toBe(at(4, "17:00").toISOString());

    const asked = json(await tenantRequest(slug, `${url}&pastMidnight=1`)).slots as Json[];
    const late = asked.filter((s) => s.nextDay);
    // One hour until 01:00: 00:00 fits, 00:30 would end at 01:30.
    expect(late.map((s) => s.time)).toEqual(["00:00"]);
    expect(late[0].startsAt).toBe(at(5, "00:00").toISOString());
    expect(asked.filter((s) => !s.nextDay).map((s) => s.time)).toEqual(plain.map((s) => s.time));

    const taken = await book(at(5, "00:00"), 60);
    expect(taken.status, taken.body).toBe(201);
    for (const [time, label] of [["00:30", "would end after closing"], ["03:00", "long after closing"]]) {
      const refused = await book(at(5, time), 60);
      expect([refused.status, json(refused).code], label).toEqual([400, "RESOURCE_OUTSIDE_HOURS"]);
    }
  });

  // AR-06: the page offers 60, 90 and 120 minutes for this activity.
  // AR-06 / VG-07: an end 25 seconds off an offered length was rounded,
  // stored with its seconds, and the next slot was offered and then refused.
  it("refuse a start or an end that is not a whole minute", async () => {
    const start = at(5, "17:00");
    const send = (startsAt: Date, endsAt: Date) =>
      tenantRequest(slug, `/api/booking/${slug}/resources/book`, {
        method: "POST",
        json: {
          resourceId: res.id,
          startsAt: startsAt.toISOString(),
          endsAt: endsAt.toISOString(),
          partySize: 2,
          firstName: "Ada",
          lastName: "Online",
          email: uniqueEmail("ada"),
        },
      });
    const end = new Date(start.getTime() + 60 * 60_000);
    for (const [from, to, label] of [
      [start, new Date(end.getTime() + 25_000), "end with seconds"],
      [new Date(start.getTime() + 25_000), new Date(end.getTime() + 25_000), "both with seconds"],
      [start, new Date(end.getTime() + 500), "end with milliseconds"],
    ] as const) {
      const refused = await send(from, to);
      expect([refused.status, json(refused).code], label).toEqual([400, "RESOURCE_INVALID_RANGE"]);
    }
    expect((await send(start, end)).status).toBe(201);
    // The slot after it is offered and can be taken (two units, no buffer).
    expect((await send(end, new Date(end.getTime() + 60 * 60_000))).status).toBe(201);
  });

  it("refuse a duration between two that the booking page offers", async () => {
    const refused = await book(at(4, "18:00"), 75);
    expect([refused.status, json(refused).code]).toEqual([400, "RESOURCE_DURATION_NOT_OFFERED"]);
    expect(json(refused).error).toContain("30 Minuten");
    const slots = await tenantRequest(slug, `/api/booking/${slug}/resources/${res.id}/slots?date=${dayIn(4)}&partySize=2&durationMinutes=75`);
    expect([slots.status, json(slots).code]).toEqual([400, "RESOURCE_DURATION_NOT_OFFERED"]);
    expect((await book(at(4, "18:00"), 90)).status).toBe(201);
  });
});
