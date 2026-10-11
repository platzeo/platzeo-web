/**
 * The moments migration 0067 keeps on the row instead of in the activity
 * log (PF-01, AO2-03, AO2-07, S2SS-02), over real HTTP:
 *
 *  - seating a party records when it sat down, completing the visit when it
 *    ended, also when a table is set free by hand; taking a step back clears
 *    what no longer holds;
 *  - a declined request stays declined when its activity entry is gone;
 *  - the platform's lock keeps its reason and earlier status on the
 *    restaurant, through the archive, and also without its activity entry.
 *
 * The activity entries are deleted on purpose in two tests: entries are kept
 * for twelve and 24 months, and the columns are what outlives them.
 */
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, timeStrInTz, todayStr } from "@/lib/dates";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createOwnedRestaurant, createPlatformAdmin, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";

let home: OwnedRestaurant;
let owner: CookieJar;
let adminJar: CookieJar;

const today = todayStr();
type Body = Record<string, unknown>;

const create = (body: Body) =>
  request("/api/admin/reservations", {
    method: "POST",
    jar: owner,
    json: {
      date: addDaysStr(today, 20),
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

const patch = (id: string, json: Body) =>
  request(`/api/admin/reservations/${id}`, { method: "PATCH", jar: owner, json });

async function moments(id: string) {
  const [row] = await db
    .select({
      status: schema.reservations.status,
      seatedAt: schema.reservations.seatedAt,
      completedAt: schema.reservations.completedAt,
      declinedAt: schema.reservations.declinedAt,
    })
    .from(schema.reservations)
    .where(eq(schema.reservations.id, id));
  return row;
}

/** Within the last two minutes. */
function justNow(at: Date | null | undefined) {
  expect(at).toBeInstanceOf(Date);
  expect(Date.now() - at!.getTime()).toBeLessThan(120_000);
  expect(Date.now() - at!.getTime()).toBeGreaterThan(-5_000);
}

async function forgetActivity(entityType: string, entityId: string) {
  await db
    .delete(schema.auditLog)
    .where(and(eq(schema.auditLog.entityType, entityType), eq(schema.auditLog.entityId, entityId)));
}

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant();
  owner = await login(home.owner.email, home.owner.password);
  const admin = await createPlatformAdmin();
  adminJar = await login(admin.email, admin.password);
});

describe("when a party sat down and when it left (AO2-07, S2SS-02)", () => {
  it("records the seating and the completion, and clears them when a step is taken back", async () => {
    // Reserved for 00:00 today, seated now: "seit" is now, not midnight.
    const made = await create({ date: today, time: "00:00", tableId: home.tables[0].id });
    expect(made.status, made.body).toBe(201);
    const { id } = made.json<{ id: string }>();
    expect(await moments(id)).toMatchObject({ seatedAt: null, completedAt: null });

    expect((await patch(id, { status: "seated" })).status).toBe(200);
    const seated = await moments(id);
    justNow(seated.seatedAt);
    expect(seated.completedAt).toBeNull();

    // The admin list (which the staff app reads) carries it.
    const list = (await request(`/api/admin/reservations?date=${today}`, { jar: owner })).json<
      { id: string; seatedAt: string | null }[]
    >();
    expect(list.find((r) => r.id === id)?.seatedAt).toBe(seated.seatedAt!.toISOString());

    expect((await patch(id, { status: "completed" })).status).toBe(200);
    const done = await moments(id);
    justNow(done.completedAt);
    expect(done.seatedAt).toEqual(seated.seatedAt);

    // Completed too early: the party never left, so it keeps its seating.
    expect((await patch(id, { status: "seated" })).status).toBe(200);
    expect(await moments(id)).toMatchObject({ seatedAt: seated.seatedAt, completedAt: null });

    // Seated by mistake: nobody sits there.
    expect((await patch(id, { status: "confirmed" })).status).toBe(200);
    expect(await moments(id)).toMatchObject({ seatedAt: null, completedAt: null });
  });

  it("a walk-in sits from the moment it is entered, and setting its table free completes it", async () => {
    const table = home.tables[1].id;
    const made = await create({
      date: today,
      time: timeStrInTz(new Date()),
      guestFirstName: "Walk-in",
      guestLastName: "",
      guestEmail: `${Date.now()}@walkin.platzeo.de`,
      tableId: table,
      source: "walkin",
      status: "seated",
    });
    expect(made.status, made.body).toBe(201);
    const { id } = made.json<{ id: string }>();
    justNow((await moments(id)).seatedAt);

    const freed = await request(`/api/admin/tables/${table}`, { method: "PUT", jar: owner, json: { status: "free" } });
    expect(freed.status, freed.body).toBe(200);
    const done = await moments(id);
    expect(done.status).toBe("completed");
    justNow(done.completedAt);
  });
});

describe("a declined request (AO-27, AO2-03)", () => {
  it("stays declined without its activity entry, and taking the no back clears it", async () => {
    const made = await create({ status: "pending", date: addDaysStr(today, 21) });
    const { id } = made.json<{ id: string }>();
    expect((await patch(id, { status: "cancelled" })).json()).toMatchObject({ declined: true });
    justNow((await moments(id)).declinedAt);

    await forgetActivity("reservation", id);
    const one = (await request(`/api/admin/reservations/${id}`, { jar: owner })).json<{ declined: boolean }>();
    expect(one.declined).toBe(true);
    // Still only one way back: to an open request.
    expect((await patch(id, { status: "confirmed" })).status).toBe(409);

    expect((await patch(id, { status: "pending" })).status).toBe(200);
    expect((await moments(id)).declinedAt).toBeNull();
  });

  it("a reservation that staff cancel is not declined", async () => {
    const made = await create({ date: addDaysStr(today, 22) });
    const { id } = made.json<{ id: string }>();
    expect((await patch(id, { status: "cancelled" })).json()).toMatchObject({ declined: false });
    expect((await moments(id)).declinedAt).toBeNull();
  });
});

describe("the platform's lock (PF-01)", () => {
  const lock = (id: string, body: Body) =>
    request(`/api/platform/restaurants/${id}/status`, { method: "PATCH", jar: adminJar, json: body });
  const restaurant = async (id: string) =>
    (await db.select().from(schema.restaurants).where(eq(schema.restaurants.id, id)))[0];
  const detail = async (id: string) =>
    (await request(`/api/platform/restaurants/${id}`, { jar: adminJar })).json<{
      lock: { reason: string | null; statusBefore: string | null; lockedAt: string } | null;
    }>();

  it("keeps reason, earlier status and moment on the restaurant, also without the activity entry", async () => {
    const { restaurant: r } = await createOwnedRestaurant();
    const reason = "Zahlungsstreit: bitte melden Sie sich beim Support.";
    expect((await lock(r.id, { status: "suspended", reason })).status).toBe(200);
    const locked = await restaurant(r.id);
    expect(locked).toMatchObject({ status: "suspended", lockReason: reason, statusBeforeLock: "active" });
    justNow(locked.lockedAt);

    await forgetActivity("restaurant", r.id);
    expect((await detail(r.id)).lock).toMatchObject({ reason, statusBefore: "active" });

    // Through the archive and back, the lock stays with its reason.
    const archived = await request(`/api/platform/restaurants/${r.id}/archive`, {
      method: "POST",
      jar: adminJar,
      json: { confirm: true },
    });
    expect(archived.status, archived.body).toBe(200);
    expect(await restaurant(r.id)).toMatchObject({ status: "archived", lockReason: reason });
    const restored = await request(`/api/platform/restaurants/${r.id}/restore`, { method: "POST", jar: adminJar, json: {} });
    expect(restored.status, restored.body).toBe(200);
    expect((await detail(r.id)).lock).toMatchObject({ reason, statusBefore: "active" });

    // Lifted: back to the earlier status, nothing of the lock left.
    expect((await lock(r.id, { status: "active" })).status).toBe(200);
    expect(await restaurant(r.id)).toMatchObject({
      status: "active",
      lockReason: null,
      statusBeforeLock: null,
      lockedAt: null,
    });
  });
});
