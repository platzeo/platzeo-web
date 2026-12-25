/**
 * The platform and organisation area after the audit of 8 October 2026
 * (findings PL-001 to PL-030 and the leftovers that came with them), over
 * real HTTP:
 *
 *  - every way a restaurant comes into being starts in setup with the page
 *    off and goes live through the same step (PL-001), also after a platform
 *    lock (PL-021) and after the archive;
 *  - what the platform shows about a booking page is what guests get (PL-004);
 *  - the lock takes a reason and gives the earlier status back (PL-013);
 *  - the restaurant list searches and pages on the server (PL-019) and the
 *    detail answer has the numbers of the list (PL-002);
 *  - two kinds of role: above the restaurants and inside one, never copied
 *    into each other (PL-008, PL-016, PL-017);
 *  - an invitation answers the same for a known and an unknown address (LA-03);
 *  - billing switches that would lie are refused (PL-012, PL-014).
 */
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr } from "@/lib/dates";
import { forgetLogins, login } from "../helpers/auth";
import { createOrg, createOrgRestaurant, createTrialOrg, orgRow } from "../helpers/billing";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail, uniqueSlug } from "../helpers/env";
import { auditMark, auditSince } from "../helpers/events";
import { createPlatformAdmin, createRestaurant, createUser, type TestUser } from "../helpers/fixtures";
import { request, tenantRequest, type CookieJar, type TestResponse } from "../helpers/http";
import { COMPLETE_IMPRESSUM } from "../helpers/impressum";
import { mailLink, toTestUrl, waitForMail } from "../helpers/mailpit";
import { enterRestaurant } from "../helpers/roles";

type Restaurant = typeof schema.restaurants.$inferSelect;
type Refusal = { error: string; code: string; errors?: Record<string, string> };

const json = <T = Record<string, unknown>>(res: TestResponse) => res.json<T>();
const DAY = addDaysStr(todayStr(), 3);

async function row(id: string): Promise<Restaurant> {
  const [r] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.id, id));
  return r;
}
async function rowBySlug(slug: string): Promise<Restaurant> {
  const [r] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.slug, slug));
  return r;
}
const open = (jar: CookieJar, restaurantId: string) =>
  request("/api/admin/me/restaurant", { method: "POST", jar, json: { restaurantId } });
const lock = (jar: CookieJar, id: string, body: Record<string, unknown>) =>
  request(`/api/platform/restaurants/${id}/status`, { method: "PATCH", jar, json: body });

/** A guest tries to book a table for two. */
function guestBooks(slug: string, time = "18:00") {
  return request(`/api/booking/${slug}/reserve`, {
    json: { date: DAY, time, partySize: 2, firstName: "Greta", lastName: "Gast", email: uniqueEmail("gast"), phone: "+49 30 555000" },
  });
}

/** What a guest's page is told about the restaurant. */
async function guestSees(slug: string): Promise<boolean> {
  const res = await tenantRequest(slug, `/api/booking/${slug}`);
  return json<{ bookingOpen?: boolean }>(res).bookingOpen === true;
}

/**
 * The owner's way from a fresh restaurant to a guest's booking: the guide
 * lists three steps, going live early is refused on both screens, hours and
 * a table make the last step possible, and that step puts it online.
 */
async function goLiveAsOwner(jar: CookieJar, slug: string, label: string) {
  const start = await rowBySlug(slug);
  expect(start, label).toMatchObject({ status: "setup", bookingPageActive: false });

  const guide = json<{ steps: { id: string; done: boolean }[]; bookingPageActive: boolean }>(
    await request("/api/admin/setup", { jar }),
  );
  expect(guide.steps, label).toEqual([
    { id: "hours", done: false },
    { id: "tables", done: false },
    { id: "imprint", done: false }, // M-015: an Impressum is a step
    { id: "bookingPage", done: false },
  ]);
  // The booking-page editor reads the switch from here: off.
  expect(json<{ bookingPageActive: boolean }>(await request("/api/admin/restaurant", { jar })).bookingPageActive, label).toBe(false);
  expect(await guestSees(slug), label).toBe(false);
  expect((await guestBooks(slug)).status, label).toBe(403);

  // Neither screen puts an empty restaurant online.
  expect((await request("/api/admin/setup", { method: "POST", jar, json: { bookingPageActive: true } })).status, label).toBe(409);
  expect((await request("/api/admin/restaurant", { method: "PUT", jar, json: { bookingPageActive: true } })).status, label).toBe(409);

  const shifts = [1, 2, 3, 4, 5, 6, 0].map((dayOfWeek) => ({
    dayOfWeek,
    name: "Abend",
    startTime: "17:00",
    endTime: "22:00",
    capacity: 40,
    isActive: true,
  }));
  expect((await request("/api/admin/shifts", { method: "PUT", jar, json: { shifts } })).status, label).toBe(200);
  const table = await request("/api/admin/tables", { jar, json: { name: "T1", minCapacity: 2, maxCapacity: 4, isOnlineBookable: true } });
  expect(table.status, label + table.body).toBe(201);
  // Hours and a table alone change nothing for guests.
  expect(await rowBySlug(slug), label).toMatchObject({ status: "setup", bookingPageActive: false });
  expect((await guestBooks(slug)).status, label).toBe(403);
  // M-015: going live needs an Impressum, saved the way the editor saves it.
  expect((await request("/api/admin/restaurant", { method: "PUT", jar, json: { impressum: COMPLETE_IMPRESSUM } })).status, label).toBe(200);

  const live = await request("/api/admin/setup", { method: "POST", jar, json: { bookingPageActive: true } });
  expect(live.status, label + live.body).toBe(200);
  expect(await rowBySlug(slug), label).toMatchObject({ status: "active", bookingPageActive: true });
  expect(json<{ bookingPageActive: boolean }>(await request("/api/admin/restaurant", { jar })).bookingPageActive, label).toBe(true);
  expect(await guestSees(slug), label).toBe(true);
  const booked = await guestBooks(slug);
  expect(booked.status, label + booked.body).toBe(201);
}

/** Open the activation link of the mail and set the password. */
async function activate(email: string, password: string) {
  const mail = await waitForMail({ to: email });
  const token = new URL(toTestUrl(mailLink(mail, "/invite?token="))).searchParams.get("token");
  const accepted = await request("/api/auth/accept-invite", { json: { token, password } });
  expect(accepted.status, accepted.body).toBe(200);
}

let admin: TestUser;
let adminJar: CookieJar;

beforeAll(async () => {
  await resetDb();
  forgetLogins();
  admin = await createPlatformAdmin();
  adminJar = await login(admin.email, admin.password);
}, 120_000);

// ── PL-001, PL-021: one path to going live ──────────────────────────

describe("every way a restaurant comes into being goes live the same way", () => {
  it("created by the platform, with a new organisation and an invited owner", async () => {
    const ownerEmail = uniqueEmail("wirtin");
    const slug = uniqueSlug("wizard");
    const created = await request("/api/platform/restaurants", {
      jar: adminJar,
      json: { name: "Gasthaus Wizard", slug, city: "Kassel", ownerEmail, ownerFirstName: "Wanda", ownerLastName: "Wirtin", plan: "starter" },
    });
    expect(created.status, created.body).toBe(201);
    expect(json<Restaurant>(created)).toMatchObject({ status: "setup", bookingPageActive: false });

    // The platform says the same as the guest gets: closed, in setup.
    const overview = json<{ health: { slug: string; booking: { open: boolean; reasons: string[] } }[] }>(
      await request("/api/platform/overview", { jar: adminJar }),
    );
    expect(overview.health.find((h) => h.slug === slug)?.booking).toMatchObject({ open: false, reasons: ["setup"] });

    // The owner sets a password through the invitation and signs in.
    const password = "Wizard-Passwort-2026";
    await activate(ownerEmail, password);
    await goLiveAsOwner(await login(ownerEmail, password), slug, "platform");
  });

  it("refuses a status in the create request other than setup", async () => {
    const res = await request("/api/platform/restaurants", {
      jar: adminJar,
      json: { name: "Sofort aktiv", slug: uniqueSlug("aktiv"), ownerEmail: uniqueEmail("x"), status: "active" },
    });
    expect(res.status, res.body).toBe(400);
    expect(json<Refusal>(res).errors?.status).toMatch(/Einrichtung/);
  });

  it("added by an organisation owner", async () => {
    const org = await createOrg({ plan: "pro" });
    await createOrgRestaurant(org.id);
    const owner = await createUser({ role: "org_owner", orgId: org.id });
    const jar = await login(owner.email, owner.password);
    const slug = uniqueSlug("zweites");
    const added = await request("/api/platform/my-organisation/restaurants", {
      jar,
      json: { name: "Zweites Haus", slug, city: "Kassel", phone: "+49 561 1002" },
    });
    expect(added.status, added.body).toBe(201);
    await goLiveAsOwner(jar, slug, "organisation owner");
  });

  it("signed up", async () => {
    const email = uniqueEmail("signup");
    const slug = uniqueSlug("signup");
    const password = "Signup-Passwort-2026";
    const res = await request("/api/signup", {
      json: { firstName: "Sina", lastName: "Signup", email, password, restaurantName: "Haus Signup", slug, city: "Kassel" },
    });
    expect(res.status, res.body).toBe(201);
    // The address is confirmed by the link in the mail before the page can go live.
    const mail = await waitForMail({ to: email, subject: "E-Mail-Adresse" });
    const token = new URL(toTestUrl(mailLink(mail, "/invite/verify?token="))).searchParams.get("token");
    expect((await request("/api/auth/verify-email", { json: { token } })).status).toBe(200);
    await goLiveAsOwner(await login(email, password), slug, "signup");
  });

  it("restored from the archive: in setup it returns to setup, live it is live again", async () => {
    const org = await createOrg({ plan: "pro" });
    await createOrgRestaurant(org.id);
    const owner = await createUser({ role: "org_owner", orgId: org.id });
    const jar = await login(owner.email, owner.password);
    const slug = uniqueSlug("archiv");
    const added = json<{ id: string }>(
      await request("/api/platform/my-organisation/restaurants", { jar, json: { name: "Haus Archiv", slug, city: "Kassel" } }),
    );

    expect((await request(`/api/platform/restaurants/${added.id}/archive`, { method: "POST", jar, json: { confirm: true } })).status).toBe(200);
    expect((await request(`/api/platform/restaurants/${added.id}/restore`, { method: "POST", jar, json: {} })).status).toBe(200);
    await open(jar, added.id);
    await goLiveAsOwner(jar, slug, "restored in setup");

    expect((await request(`/api/platform/restaurants/${added.id}/archive`, { method: "POST", jar, json: { confirm: true } })).status).toBe(200);
    expect((await guestBooks(slug, "20:00")).status).toBe(403);
    expect((await request(`/api/platform/restaurants/${added.id}/restore`, { method: "POST", jar, json: {} })).status).toBe(200);
    expect(await row(added.id)).toMatchObject({ status: "active", bookingPageActive: true });
    expect((await guestBooks(slug, "20:00")).status).toBe(201);
  });

  it("reactivated after a platform lock: in setup it returns to setup, live it is live again", async () => {
    const org = await createOrg({ plan: "pro" });
    await createOrgRestaurant(org.id);
    const owner = await createUser({ role: "org_owner", orgId: org.id });
    const jar = await login(owner.email, owner.password);
    const slug = uniqueSlug("sperre");
    const added = json<{ id: string }>(
      await request("/api/platform/my-organisation/restaurants", { jar, json: { name: "Haus Sperre", slug, city: "Kassel" } }),
    );

    // Locked while in setup, then reactivated: it used to come back "active"
    // with a calendar and nothing to book (PL-021).
    expect((await lock(adminJar, added.id, { status: "suspended", reason: "Adresse wird geprüft" })).status).toBe(200);
    const back = await lock(adminJar, added.id, { status: "active" });
    expect(back.status, back.body).toBe(200);
    expect(await row(added.id)).toMatchObject({ status: "setup", bookingPageActive: false });
    await open(jar, added.id);
    await goLiveAsOwner(jar, slug, "reactivated in setup");

    // Locked while live.
    expect((await lock(adminJar, added.id, { status: "suspended", reason: "Zahlungsstreit" })).status).toBe(200);
    expect((await guestBooks(slug, "20:00")).status).toBe(403);
    expect((await lock(adminJar, added.id, { status: "active", reason: "geklärt" })).status).toBe(200);
    expect(await row(added.id)).toMatchObject({ status: "active", bookingPageActive: true });
    expect((await guestBooks(slug, "20:00")).status).toBe(201);
  });

  it("treats an older row in setup with the switch on as not online, and lets it go live", async () => {
    // What the platform wizard used to create: status setup, switch on.
    const org = await createOrg({ plan: "starter" });
    const legacy = await createRestaurant({ orgId: org.id, status: "setup", bookingPageActive: true });
    const owner = await createUser({ role: "restaurant_owner", restaurantId: legacy.id, orgId: org.id });
    const jar = await login(owner.email, owner.password);

    const setup = json<{ bookingPageActive: boolean; steps: { id: string; done: boolean }[] }>(await request("/api/admin/setup", { jar }));
    expect(setup.bookingPageActive).toBe(false);
    expect(setup.steps.at(-1)).toEqual({ id: "bookingPage", done: false });
    expect(json<{ bookingPageActive: boolean }>(await request("/api/admin/restaurant", { jar })).bookingPageActive).toBe(false);
    expect(await guestSees(legacy.slug)).toBe(false);

    await db.insert(schema.shifts).values({ restaurantId: legacy.id, dayOfWeek: 0, name: "Abend", startTime: "17:00", endTime: "22:00" });
    await db.insert(schema.tables).values({ restaurantId: legacy.id, name: "T1", minCapacity: 2, maxCapacity: 4 });
    // The editor's switch is the same step as the guide's.
    const on = await request("/api/admin/restaurant", { method: "PUT", jar, json: { bookingPageActive: true, impressumUrl: "https://alt.example/impressum" } });
    expect(on.status, on.body).toBe(200);
    expect(await row(legacy.id)).toMatchObject({ status: "active", bookingPageActive: true });
  });

  it("does not let the platform form set a status", async () => {
    const r = await createRestaurant({ status: "setup", bookingPageActive: false });
    for (const status of ["active", "trial", "suspended"]) {
      const res = await request(`/api/platform/restaurants/${r.id}`, { method: "PUT", jar: adminJar, json: { status } });
      expect(res.status, status).toBe(400);
    }
    for (const status of ["setup", "trial", "archived"]) {
      expect((await lock(adminJar, r.id, { status, reason: "ein Grund" })).status, status).toBe(400);
    }
    expect((await row(r.id)).status).toBe("setup");
  });
});

// ── PL-013: the lock asks for a reason and shows it ─────────────────

describe("locking a restaurant", () => {
  it("needs a reason, records it and shows it to the owner", async () => {
    const org = await createOrg({ plan: "starter" });
    const { restaurant } = await createOrgRestaurant(org.id);
    const owner = await createUser({ role: "restaurant_owner", restaurantId: restaurant.id, orgId: org.id });

    for (const body of [{ status: "suspended" }, { status: "suspended", reason: "  x " }, { status: "suspended", reason: 7 }]) {
      const refused = await lock(adminJar, restaurant.id, body);
      expect(refused.status, JSON.stringify(body)).toBe(400);
      expect(json<Refusal>(refused).errors?.reason).toBeTruthy();
    }
    expect((await row(restaurant.id)).status).toBe("active");

    const mark = await auditMark();
    const reason = "Zahlungsstreit: bitte melden Sie sich beim Support.";
    const locked = await lock(adminJar, restaurant.id, { status: "suspended", reason });
    expect(locked.status, locked.body).toBe(200);
    expect(json<{ status: string; lockReason: string }>(locked)).toMatchObject({ status: "suspended", lockReason: reason });

    const [entry] = (await auditSince(mark)).filter((e) => e.action === "platform.restaurant.status");
    expect(entry).toMatchObject({ restaurantId: restaurant.id, summary: `Restaurant gesperrt: ${restaurant.name}` });
    expect(entry.changes).toEqual([
      { field: "status", from: "active", to: "suspended" },
      { field: "lockReason", from: null, to: reason },
    ]);

    // The owner's page gets the reason; the restaurant itself is closed.
    const jar = await login(owner.email, owner.password);
    const me = json<{ restaurant: { locked: boolean; lockReason: string | null } }>(await request("/api/admin/me", { jar }));
    expect(me.restaurant).toMatchObject({ locked: true, lockReason: reason });
    expect((await request("/api/admin/restaurant", { jar })).status).toBe(403);

    // The platform page shows it too.
    const detail = json<{ lock: { reason: string; statusBefore: string } }>(
      await request(`/api/platform/restaurants/${restaurant.id}`, { jar: adminJar }),
    );
    expect(detail.lock).toMatchObject({ reason, statusBefore: "active" });

    const unlocked = await lock(adminJar, restaurant.id, { status: "active", reason: "Geklärt." });
    expect(json<{ status: string; lockReason: null }>(unlocked)).toMatchObject({ status: "active", lockReason: null });
    const after = json<{ restaurant: { locked: boolean; lockReason: string | null } }>(await request("/api/admin/me", { jar }));
    expect(after.restaurant).toMatchObject({ locked: false, lockReason: null });
  });

  it("is refused for support and unknown ids", async () => {
    const r = await createRestaurant();
    const support = await createUser({ role: "platform_support" });
    const supportJar = await login(support.email, support.password);
    expect((await lock(supportJar, r.id, { status: "suspended", reason: "ein Grund" })).status).toBe(403);
    expect((await lock(adminJar, "00000000-0000-4000-8000-000000000000", { status: "suspended", reason: "ein Grund" })).status).toBe(404);
  });
});

// ── PL-002, PL-004, PL-006, PL-019: list and detail ─────────────────

describe("the platform's restaurant list", () => {
  type Page = {
    rows: { id: string; name: string; booking: { open: boolean; reasons: string[] }; reservationCount: number; tableCount: number }[];
    total: number;
    page: number;
    pages: number;
    pageSize: number;
    summary: { total: number; open: number; closed: number; setup: number; locked: number; archived: number };
  };
  const list = async (query: string) => json<Page>(await request(`/api/platform/restaurants?${encodeURI(query)}`, { jar: adminJar }));
  let mark: string;

  beforeAll(async () => {
    mark = uniqueSlug("liste");
    const org = await createOrg({ plan: "kette" });
    for (let i = 0; i < 4; i++) await createOrgRestaurant(org.id, { name: `${mark} Müllerstube ${i}`, city: "Köln" });
    await createRestaurant({ orgId: org.id, name: `${mark} Baustelle`, status: "setup", bookingPageActive: false });
    await createRestaurant({ orgId: org.id, name: `${mark} Winterpause`, bookingPageActive: false });
    const paused = await createTrialOrg(new Date(Date.now() - 3 * 86_400_000));
    await createOrgRestaurant(paused.id, { name: `${mark} Abgelaufen` });
  }, 60_000);

  it("searches on the server by name, place and organisation, umlauts either way", async () => {
    expect((await list(`page=1&q=${mark}`)).total).toBe(7);
    expect((await list(`page=1&q=${mark} muellerstube`)).total).toBe(4);
    expect((await list(`page=1&q=${mark} köln`)).total).toBe(4);
    const none = await list("page=1&q=zzz-nichts-davon");
    expect(none).toMatchObject({ total: 0, rows: [], page: 1, pages: 1 });
    // The numbers above the list count everything, whatever was searched.
    expect(none.summary.total).toBeGreaterThanOrEqual(7);
  });

  it("pages, and answers a page that does not exist with the last one", async () => {
    const first = await list(`page=1&pageSize=3&q=${mark}`);
    expect(first).toMatchObject({ total: 7, page: 1, pages: 3, pageSize: 3 });
    expect(first.rows).toHaveLength(3);
    const last = await list(`page=3&pageSize=3&q=${mark}`);
    expect(last.rows).toHaveLength(1);
    const seen = new Set([...first.rows, ...(await list(`page=2&pageSize=3&q=${mark}`)).rows, ...last.rows].map((r) => r.id));
    expect(seen.size).toBe(7);
    expect((await list(`page=9&pageSize=3&q=${mark}`)).page).toBe(3);
    expect((await request("/api/platform/restaurants?page=0", { jar: adminJar })).status).toBe(400);
    expect((await request("/api/platform/restaurants?page=1&filter=bogus", { jar: adminJar })).status).toBe(400);
  });

  it("says for each restaurant what guests get, and why not", async () => {
    const rows = (await list(`page=1&q=${mark}`)).rows;
    const state = (name: string) => rows.find((r) => r.name.endsWith(name))?.booking;
    expect(state("Müllerstube 0")).toMatchObject({ open: true, reasons: [] });
    expect(state("Baustelle")).toMatchObject({ open: false, reasons: ["setup"] });
    expect(state("Winterpause")).toMatchObject({ open: false, reasons: ["restaurant_off"] });
    expect(state("Abgelaufen")).toMatchObject({ open: false, reasons: ["paused"] });
    expect((await list(`page=1&filter=setup&q=${mark}`)).rows.map((r) => r.name)).toEqual([`${mark} Baustelle`]);
    expect((await list(`page=1&filter=closed&q=${mark}`)).total).toBe(3);
    expect((await list(`page=1&filter=open&q=${mark}`)).total).toBe(4);
  });

  it("says whether a restaurant has opening hours at all (PF-06)", async () => {
    const { restaurant } = await createOrgRestaurant((await createOrg()).id);
    const row = async () =>
      json<{ rows: { id: string; hasHours: boolean; booking: { open: boolean } }[] }>(
        await request(`/api/platform/restaurants?page=1&q=${encodeURIComponent(restaurant.name)}`, { jar: adminJar }),
      ).rows.find((r) => r.id === restaurant.id);
    await db.delete(schema.shifts).where(eq(schema.shifts.restaurantId, restaurant.id));
    expect(await row()).toMatchObject({ hasHours: false, booking: { open: true } });
    await db.insert(schema.shifts).values({ restaurantId: restaurant.id, dayOfWeek: 0, name: "Abend", startTime: "17:00", endTime: "22:00", isActive: false });
    expect((await row())?.hasHours).toBe(false);
    await db.update(schema.shifts).set({ isActive: true }).where(eq(schema.shifts.restaurantId, restaurant.id));
    expect((await row())?.hasHours).toBe(true);
  });

  it("agrees with the overview about how many booking pages are closed", async () => {
    const overview = json<{ health: { booking: { open: boolean } }[] }>(await request("/api/platform/overview", { jar: adminJar }));
    const { summary } = await list("page=1");
    expect(summary.total).toBe(overview.health.length);
    expect(summary.closed + summary.archived).toBe(overview.health.filter((h) => !h.booking.open).length);
    expect(summary.open).toBe(overview.health.filter((h) => h.booking.open).length);
  });

  it("gives the detail page the counts of the list", async () => {
    const { restaurant, tables } = await createOrgRestaurant((await createOrg()).id);
    expect((await guestBooks(restaurant.slug)).status).toBe(201);
    const detail = json<{ reservationCount: number; tableCount: number; booking: { open: boolean }; plan?: string; trialEndsAt?: string }>(
      await request(`/api/platform/restaurants/${restaurant.id}`, { jar: adminJar }),
    );
    expect(detail).toMatchObject({ reservationCount: 1, tableCount: tables.length, booking: { open: true } });
    // The copies on the restaurant row are not handed out.
    expect(detail).not.toHaveProperty("plan");
    expect(detail).not.toHaveProperty("trialEndsAt");
  });

  it("still answers the whole list as an array without a page", async () => {
    const all = json<unknown[]>(await request("/api/platform/restaurants", { jar: adminJar }));
    expect(Array.isArray(all)).toBe(true);
    expect(all.length).toBeGreaterThanOrEqual(7);
  });
});

// ── PL-008, PL-016, PL-017: two kinds of role ───────────────────────

describe("roles on the platform's user page", () => {
  it("lists the role above the restaurants apart from the role in each restaurant", async () => {
    const org = await createOrg({ plan: "pro" });
    const { restaurant } = await createOrgRestaurant(org.id);
    const person = await createUser({ role: "host", restaurantId: restaurant.id, orgId: org.id });
    const boss = await createUser({ role: "org_owner", orgId: org.id });
    const [custom] = await db
      .insert(schema.customRoles)
      .values({ restaurantId: restaurant.id, name: "Schichtleitung", permissions: ["reservations.read"] })
      .returning();
    const lead = await createUser({ role: "viewer", orgId: org.id });
    await db.insert(schema.userRestaurants).values({ userId: lead.user.id, restaurantId: restaurant.id, role: "viewer", customRoleId: custom.id });

    type Row = { id: string; accountLevel: string; accountLevelLabel: string; memberships: { restaurantId: string; role: string; roleLabel: string }[] };
    const users = json<Row[]>(await request("/api/platform/users", { jar: adminJar }));
    const of = (id: string) => users.find((u) => u.id === id)!;
    expect(of(person.user.id)).toMatchObject({
      accountLevel: "none",
      accountLevelLabel: "Keine",
      memberships: [{ restaurantId: restaurant.id, role: "host", roleLabel: "Empfang" }],
    });
    expect(of(boss.user.id)).toMatchObject({ accountLevel: "org_owner", accountLevelLabel: "Organisationsinhaber", memberships: [] });
    expect(of(lead.user.id).memberships).toEqual([
      { restaurantId: restaurant.id, restaurantName: restaurant.name, role: "custom", roleLabel: "Schichtleitung", customRoleId: custom.id },
    ]);
    expect(of(admin.user.id)).toMatchObject({ accountLevel: "platform_admin", accountLevelLabel: "Plattform-Admin" });

    // The roles a membership there can carry: every built-in one, in German, and the restaurant's own.
    const roles = json<{ roles: { key: string; label: string }[]; customRoles: { id: string; name: string }[] }>(
      await request(`/api/platform/restaurants/${restaurant.id}/roles`, { jar: adminJar }),
    );
    expect(roles.roles.map((r) => `${r.key}:${r.label}`)).toEqual([
      "restaurant_owner:Inhaber",
      "manager:Manager",
      "host:Empfang",
      "accountant:Buchhaltung",
      "service:Service",
      "viewer:Nur ansehen",
    ]);
    expect(roles.customRoles).toEqual([{ id: custom.id, name: "Schichtleitung", description: "" }]);
  });

  it("does not take a restaurant role on the account route", async () => {
    const org = await createOrg({ plan: "pro" });
    const { restaurant } = await createOrgRestaurant(org.id);
    const owner = await createUser({ role: "restaurant_owner", restaurantId: restaurant.id, orgId: org.id });
    const boss = await createUser({ role: "org_owner", orgId: org.id });
    const bossJar = await login(boss.email, boss.password);

    // What the audit did: "demote" the only owner through the account role.
    for (const jar of [bossJar, adminJar]) {
      const res = await request(`/api/platform/users/${owner.user.id}`, { method: "PUT", jar, json: { role: "host" } });
      expect(res.status, res.body).toBe(400);
      expect(json<Refusal>(res).code).toBe("ROLE_IS_PER_RESTAURANT");
    }
    const [stored] = await db.select().from(schema.users).where(eq(schema.users.id, owner.user.id));
    expect(stored.role).toBe("restaurant_owner");
    // The same value again changes nothing and is not an error.
    expect((await request(`/api/platform/users/${owner.user.id}`, { method: "PUT", jar: adminJar, json: { role: "restaurant_owner", firstName: "Olaf" } })).status).toBe(200);
  });

  it("lets only the platform change the role above the restaurants", async () => {
    const org = await createOrg({ plan: "pro" });
    const { restaurant } = await createOrgRestaurant(org.id);
    const person = await createUser({ role: "manager", restaurantId: restaurant.id, orgId: org.id });
    const boss = await createUser({ role: "org_owner", orgId: org.id });
    const bossJar = await login(boss.email, boss.password);
    const put = (jar: CookieJar, body: Record<string, unknown>) =>
      request(`/api/platform/users/${person.user.id}`, { method: "PUT", jar, json: body });
    const stored = async () => (await db.select().from(schema.users).where(eq(schema.users.id, person.user.id)))[0];

    expect((await put(bossJar, { accountRole: "org_owner" })).status).toBe(403);
    expect((await put(bossJar, { accountRole: "platform_support" })).status).toBe(403);

    const raised = await put(adminJar, { accountRole: "org_owner" });
    expect(raised.status, raised.body).toBe(200);
    expect(json<{ accountLevel: string }>(raised).accountLevel).toBe("org_owner");
    expect((await stored()).role).toBe("org_owner");
    // The role in the restaurant is untouched by it.
    const membership = async () =>
      (await db.select().from(schema.userRestaurants).where(and(eq(schema.userRestaurants.userId, person.user.id), eq(schema.userRestaurants.restaurantId, restaurant.id))))[0];
    expect((await membership()).role).toBe("manager");

    // An organisation owner needs an organisation.
    expect((await put(adminJar, { orgId: null })).status).toBe(400);

    const lowered = await put(adminJar, { accountRole: "none" });
    expect(lowered.status).toBe(200);
    expect(json<{ accountLevel: string }>(lowered).accountLevel).toBe("none");
    // Stored as the weakest restaurant-level value, which grants nothing.
    expect((await stored()).role).toBe("viewer");
    expect((await membership()).role).toBe("manager");

    const loner = await createUser({ role: "host" });
    const noOrg = await request(`/api/platform/users/${loner.user.id}`, { method: "PUT", jar: adminJar, json: { accountRole: "org_owner" } });
    expect(noOrg.status).toBe(400);
    expect(json<Refusal>(noOrg).errors?.accountRole).toMatch(/Organisation/);
  });

  it("attaches with the role that was named, never with the account role", async () => {
    const org = await createOrg({ plan: "pro" });
    const { restaurant } = await createOrgRestaurant(org.id);
    const second = (await createOrgRestaurant(org.id)).restaurant;
    // Account role "manager", membership "host": the two the audit saw swapped.
    const person = await createUser({ role: "manager", orgId: org.id });
    await db.insert(schema.userRestaurants).values({ userId: person.user.id, restaurantId: restaurant.id, role: "host" });
    const path = `/api/platform/users/${person.user.id}/restaurants`;
    const roleIn = async (restaurantId: string) =>
      (await db.select().from(schema.userRestaurants).where(and(eq(schema.userRestaurants.userId, person.user.id), eq(schema.userRestaurants.restaurantId, restaurantId))))[0];

    // Detach and attach again without naming a role: "Empfang", not the account's "Manager".
    expect((await request(`${path}/${restaurant.id}`, { method: "DELETE", jar: adminJar })).status).toBe(200);
    const again = await request(path, { jar: adminJar, json: { restaurantId: restaurant.id } });
    expect(again.status, again.body).toBe(201);
    expect(json<{ role: string; roleLabel: string }>(again)).toMatchObject({ role: "host", roleLabel: "Empfang" });
    expect((await roleIn(restaurant.id)).role).toBe("host");

    // Every built-in restaurant role can be given.
    const accountant = await request(path, { jar: adminJar, json: { restaurantId: second.id, role: "accountant" } });
    expect(accountant.status, accountant.body).toBe(201);
    expect((await roleIn(second.id)).role).toBe("accountant");
    expect((await request(`${path}/${second.id}`, { method: "PATCH", jar: adminJar, json: { role: "service" } })).status).toBe(200);
    expect((await roleIn(second.id)).role).toBe("service");

    // A custom role of that restaurant, and not one of another restaurant.
    const [custom] = await db.insert(schema.customRoles).values({ restaurantId: second.id, name: "Kasse", permissions: ["reservations.read"] }).returning();
    expect((await request(`${path}/${second.id}`, { method: "PATCH", jar: adminJar, json: { customRoleId: custom.id } })).status).toBe(200);
    expect(await roleIn(second.id)).toMatchObject({ customRoleId: custom.id });
    const listed = json<{ restaurantId: string; role: string; roleLabel: string; customRoleId: string | null }[]>(await request(path, { jar: adminJar }));
    expect(listed.find((m) => m.restaurantId === second.id)).toMatchObject({ role: "custom", roleLabel: "Kasse", customRoleId: custom.id });
    expect((await request(`${path}/${restaurant.id}`, { method: "PATCH", jar: adminJar, json: { customRoleId: custom.id } })).status).toBe(400);

    // A role above the restaurant is no membership role.
    expect((await request(`${path}/${second.id}`, { method: "PATCH", jar: adminJar, json: { role: "org_owner" } })).status).toBe(400);
    // The account role is what it was.
    expect((await db.select().from(schema.users).where(eq(schema.users.id, person.user.id)))[0].role).toBe("manager");
  });

  it("does not attach an account of another organisation over the person's head", async () => {
    const mine = await createOrg({ plan: "pro" });
    const theirs = await createOrg({ plan: "pro" });
    const { restaurant } = await createOrgRestaurant(theirs.id);
    const person = await createUser({ role: "host", orgId: mine.id });
    const res = await request(`/api/platform/users/${person.user.id}/restaurants`, { jar: adminJar, json: { restaurantId: restaurant.id, role: "host" } });
    expect(res.status, res.body).toBe(409);
    expect(json<Refusal>(res).code).toBe("OTHER_ORGANISATION");
  });
});

// ── LA-03: inviting tells nothing about an address ──────────────────

describe("inviting from the platform's user page", () => {
  it("answers the same for an address with an account and one without", async () => {
    const org = await createOrg({ plan: "pro" });
    const { restaurant } = await createOrgRestaurant(org.id);
    const boss = await createUser({ role: "org_owner", orgId: org.id });
    const bossJar = await login(boss.email, boss.password);
    // Somebody with an account in an organisation the caller knows nothing about.
    const stranger = await createUser({ role: "host", orgId: (await createOrg()).id });
    const fresh = uniqueEmail("neu");

    const invite = (email: string) =>
      request("/api/platform/users/invite", {
        jar: bossJar,
        json: { firstName: "Nora", lastName: "Neu", email, restaurantId: restaurant.id, restaurantRole: "service" },
      });
    const known = await invite(stranger.email);
    const unknown = await invite(fresh);
    expect(known.status, known.body).toBe(201);
    expect(unknown.status, unknown.body).toBe(201);
    const shape = (res: TestResponse) => Object.keys(json(res)).sort();
    expect(shape(known)).toEqual(shape(unknown));
    expect(json(known)).toMatchObject({ kind: "invitation", email: stranger.email, emailSent: true });

    // Nothing exists yet: no account for the new address, no membership for the known one.
    expect(await db.select().from(schema.users).where(eq(schema.users.email, fresh))).toHaveLength(0);
    expect(await db.select().from(schema.userRestaurants).where(eq(schema.userRestaurants.userId, stranger.user.id))).toHaveLength(0);

    // Both get the same mail.
    const [a, b] = await Promise.all([waitForMail({ to: stranger.email }), waitForMail({ to: fresh })]);
    expect(a.subject).toBe(b.subject);
    expect(mailLink(a, "/invite/team?token=")).toBeTruthy();

    // A second invitation and a member say so; both are in the caller's own lists.
    expect(json<Refusal>(await invite(fresh)).code).toBe("ALREADY_INVITED");

    // Without a restaurant the answer does not depend on the address either.
    for (const email of [stranger.email, uniqueEmail("niemand")]) {
      const res = await request("/api/platform/users/invite", { jar: bossJar, json: { firstName: "A", lastName: "B", email } });
      expect(res.status, email).toBe(400);
      expect(json<Refusal>(res).code, email).toBe("RESTAURANT_REQUIRED");
    }

    // The invitations show on the platform's page until they are answered.
    type Invitation = { id: string; email: string; state: string; roleLabel: string; restaurantId: string; manageable: boolean };
    const listed = json<Invitation[]>(await request("/api/platform/invitations", { jar: bossJar }));
    expect(listed.map((i) => i.email).sort()).toEqual([stranger.email, fresh].sort());
    expect(listed[0]).toMatchObject({ state: "pending", roleLabel: "Service", restaurantId: restaurant.id, manageable: true });
    expect(json<Invitation[]>(await request(`/api/platform/invitations?restaurantId=${restaurant.id}`, { jar: bossJar }))).toHaveLength(2);

    // Another organisation's owner sees and reaches none of them.
    const other = await createUser({ role: "org_owner", orgId: (await createOrg()).id });
    const otherJar = await login(other.email, other.password);
    expect(json<Invitation[]>(await request("/api/platform/invitations", { jar: otherJar }))).toEqual([]);
    expect((await request(`/api/platform/invitations/${listed[0].id}`, { method: "DELETE", jar: otherJar })).status).toBe(404);
    expect((await request(`/api/platform/invitations/${listed[0].id}/resend`, { method: "POST", jar: otherJar, json: {} })).status).toBe(404);

    // Send again, then withdraw.
    const mark = await auditMark();
    expect((await request(`/api/platform/invitations/${listed[0].id}/resend`, { method: "POST", jar: bossJar, json: {} })).status).toBe(200);
    expect((await request(`/api/platform/invitations/${listed[0].id}`, { method: "DELETE", jar: bossJar })).status).toBe(200);
    expect(json<Invitation[]>(await request("/api/platform/invitations", { jar: bossJar }))).toHaveLength(1);
    const actions = (await auditSince(mark)).map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(["team.invite.resent", "team.invitation.withdrawn"]));
  });

  it("creates an account with a role above the restaurants for the platform only", async () => {
    const org = await createOrg({ plan: "pro" });
    const email = uniqueEmail("inhaberin");
    const created = await request("/api/platform/users/invite", {
      jar: adminJar,
      json: { firstName: "Ina", lastName: "Inhaberin", email, accountRole: "org_owner", orgId: org.id },
    });
    expect(created.status, created.body).toBe(201);
    expect(json(created)).toMatchObject({ kind: "account", accountLevel: "org_owner", orgId: org.id, emailSent: true });
    const [stored] = await db.select().from(schema.users).where(eq(schema.users.email, email));
    expect(stored).toMatchObject({ role: "org_owner", orgId: org.id });

    // Platform staff see every account, so a taken address is said plainly.
    const taken = await request("/api/platform/users/invite", { jar: adminJar, json: { firstName: "Ina", lastName: "Zwei", email, accountRole: "platform_support" } });
    expect(taken.status).toBe(409);
    expect(json<Refusal>(taken).code).toBe("EMAIL_TAKEN");

    // An organisation owner needs the organisation; neither kind of role is no invitation.
    expect((await request("/api/platform/users/invite", { jar: adminJar, json: { firstName: "A", lastName: "B", email: uniqueEmail("x"), accountRole: "org_owner" } })).status).toBe(400);
    expect((await request("/api/platform/users/invite", { jar: adminJar, json: { firstName: "A", lastName: "B", email: uniqueEmail("x") } })).status).toBe(400);
  });
});

// ── PL-012, PL-014, PL-015, VB-004, W-028: billing switches ─────────

describe("the platform's billing switches", () => {
  const patch = (orgId: string, body: Record<string, unknown>) =>
    request(`/api/platform/organisations/${orgId}/billing`, { method: "PATCH", jar: adminJar, json: body });

  it("does not exempt an organisation while its subscription runs", async () => {
    const org = await createOrg({ plan: "pro" }); // active, with a subscription
    const refused = await patch(org.id, { exempt: true });
    expect(refused.status, refused.body).toBe(409);
    expect(json<Refusal>(refused)).toMatchObject({ code: "EXEMPT_NEEDS_NO_SUBSCRIPTION" });
    expect(json<Refusal>(refused).error).toMatch(/Abonnement/);
    expect((await orgRow(org.id)).billingExempt).toBe(false);

    // Together with another change: nothing of the request is written.
    const both = await patch(org.id, { exempt: true, credits: { delta: 50, note: "Kulanz" } });
    expect(both.status).toBe(409);
    expect((await orgRow(org.id)).packCredits).toBe(0);

    // Once the subscription has ended, the exemption goes through.
    await db.update(schema.organisations).set({ stripeSubscriptionStatus: "canceled", billingStatus: "cancelled" }).where(eq(schema.organisations.id, org.id));
    expect((await patch(org.id, { exempt: true })).status).toBe(200);
    expect((await orgRow(org.id)).billingExempt).toBe(true);
  });

  it("sets a trial end only for an organisation on its trial, and clears a stale one", async () => {
    const subscribed = await createOrg({ plan: "starter" });
    const end = new Date(Date.now() + 10 * 86_400_000).toISOString();
    const refused = await patch(subscribed.id, { trialEndsAt: end });
    expect(refused.status, refused.body).toBe(409);
    expect(json<Refusal>(refused).code).toBe("TRIAL_NOT_APPLICABLE");
    expect((await orgRow(subscribed.id)).trialEndsAt).toBeNull();

    // A date an earlier version left behind can be taken away again.
    await db.update(schema.organisations).set({ trialEndsAt: new Date(end) }).where(eq(schema.organisations.id, subscribed.id));
    expect((await patch(subscribed.id, { trialEndsAt: null })).status).toBe(200);
    expect((await orgRow(subscribed.id)).trialEndsAt).toBeNull();

    const trial = await createTrialOrg(new Date(Date.now() + 2 * 86_400_000));
    expect((await patch(trial.id, { trialEndsAt: end })).status).toBe(200);
    expect((await orgRow(trial.id)).trialEndsAt?.toISOString()).toBe(end);
    // A running trial keeps an end.
    expect((await patch(trial.id, { trialEndsAt: null })).status).toBe(400);
    // An expired one comes back with a new date.
    const expired = await createTrialOrg(new Date(Date.now() - 86_400_000));
    expect((await patch(expired.id, { trialEndsAt: end })).status).toBe(200);
  });

  it("answers bad input in German and records the reason of a credit change", async () => {
    const org = await createTrialOrg(new Date(Date.now() + 5 * 86_400_000));
    for (const body of [{ trialEndsAt: "2026-12-01" }, { credits: { delta: 0, note: "nichts" } }, { credits: { delta: 5 } }, {}]) {
      const res = await patch(org.id, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(json<Refusal>(res).error, JSON.stringify(body)).not.toMatch(/Invalid|expected|Too |received/);
    }
    const mark = await auditMark();
    expect((await patch(org.id, { credits: { delta: 50, note: "Kulanz nach Störung" } })).status).toBe(200);
    const [entry] = (await auditSince(mark)).filter((e) => e.action === "platform.billing.updated");
    expect(entry.changes).toEqual(
      expect.arrayContaining([
        { field: "packCredits", from: 0, to: 50 },
        { field: "creditNote", from: null, to: "Kulanz nach Störung" },
      ]),
    );
    // Found under "Abrechnung" in the activity log, not only under "Plattform".
    const log = json<{ entries: { action: string }[] }>(await request(`/api/platform/audit?area=billing&organisation=${org.id}`, { jar: adminJar }));
    expect(log.entries.map((e) => e.action)).toContain("platform.billing.updated");
  });

  it("sets a plan only without a subscription and applies its restaurant limit", async () => {
    const subscribed = await createOrg({ plan: "pro" });
    const put = (id: string, plan: string) => request(`/api/platform/organisations/${id}`, { method: "PUT", jar: adminJar, json: { plan } });
    expect(json<Refusal>(await put(subscribed.id, "kette")).code).toBe("PLAN_FOLLOWS_SUBSCRIPTION");
    expect((await orgRow(subscribed.id)).plan).toBe("pro");

    const trial = await createTrialOrg(new Date(Date.now() + 5 * 86_400_000), { plan: "pro" });
    const first = (await createOrgRestaurant(trial.id)).restaurant;
    const second = (await createOrgRestaurant(trial.id)).restaurant;
    expect((await put(trial.id, "starter")).status).toBe(200);
    expect((await orgRow(trial.id)).plan).toBe("starter");
    expect((await row(first.id)).overPlanLimit).toBe(false);
    expect((await row(second.id)).overPlanLimit).toBe(true);
    expect((await put(trial.id, "pro")).status).toBe(200);
    expect((await row(second.id)).overPlanLimit).toBe(false);
  });

  it("starts an organisation the platform creates on a trial that ends at 23:59 in Berlin", async () => {
    const res = await request("/api/platform/organisations", { jar: adminJar, json: { name: "Neue GmbH", billingEmail: uniqueEmail("rechnung"), plan: "pro" } });
    expect(res.status, res.body).toBe(201);
    const org = await orgRow(json<{ id: string }>(res).id);
    expect(org).toMatchObject({ billingStatus: "trialing", plan: "pro" });
    const berlin = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" }).format(org.trialEndsAt!);
    expect(berlin).toBe("23:59");
    const list = json<{ id: string; hasLiveSubscription: boolean; countedThisMonth: number }[]>(await request("/api/platform/organisations", { jar: adminJar }));
    expect(list.find((o) => o.id === org.id)).toMatchObject({ hasLiveSubscription: false, countedThisMonth: 0 });
  });
});

// ── PL-020, PL-010, PL-023, VB-006, VB-007 ──────────────────────────

describe("smaller things", () => {
  it("records an organisation owner entering a restaurant from the overview", async () => {
    const org = await createOrg({ plan: "pro" });
    const first = (await createOrgRestaurant(org.id)).restaurant;
    const second = (await createOrgRestaurant(org.id)).restaurant;
    const boss = await createUser({ role: "org_owner", orgId: org.id });
    const jar = await login(boss.email, boss.password);

    const mark = await auditMark();
    expect((await open(jar, first.id)).status).toBe(200);
    expect((await open(jar, first.id)).status).toBe(200); // the one already open: no second entry
    expect((await open(jar, second.id)).status).toBe(200);
    const entries = (await auditSince(mark)).filter((e) => e.action === "access.entered");
    expect(entries.map((e) => e.restaurantId)).toEqual([first.id, second.id]);
    expect(entries[0]).toMatchObject({
      organisationId: org.id,
      actorUserId: boss.user.id,
      actorVia: "organisation",
      summary: `Restaurant geöffnet als Organisationsinhaber: ${first.name}`,
    });

    // A member of the team switching between the own restaurants is no visitor.
    const owner = await createUser({ role: "org_owner", orgId: org.id });
    await db.insert(schema.userRestaurants).values([
      { userId: owner.user.id, restaurantId: first.id, role: "restaurant_owner" },
      { userId: owner.user.id, restaurantId: second.id, role: "restaurant_owner" },
    ]);
    const ownerJar = await login(owner.email, owner.password);
    const before = await auditMark();
    await open(ownerJar, second.id);
    await open(ownerJar, first.id);
    expect((await auditSince(before)).filter((e) => e.action === "access.entered")).toEqual([]);
  });

  it("opens Treueprogramm without writing, also for read-only support and in parallel", async () => {
    // On its trial, so the loyalty settings can be saved further down.
    const { restaurant } = await createOrgRestaurant((await createTrialOrg(new Date(Date.now() + 5 * 86_400_000))).id);
    const support = await createUser({ role: "platform_support" });
    const jar = await login(support.email, support.password);
    expect(await enterRestaurant(jar, restaurant.id)).toBe(200);
    const programmes = () => db.select().from(schema.loyaltyPrograms).where(eq(schema.loyaltyPrograms.restaurantId, restaurant.id));
    expect(await programmes()).toHaveLength(0);

    const mark = await auditMark();
    const answers = await Promise.all([
      request("/api/admin/loyalty/program", { jar }),
      request("/api/admin/loyalty/cards", { jar }),
      request("/api/admin/loyalty/rewards", { jar }),
      request("/api/admin/loyalty/program", { jar }),
    ]);
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200, 200]);
    expect(json<{ active: boolean; mode: string }>(answers[0])).toMatchObject({ active: false, mode: "stamp" });
    expect(await programmes()).toHaveLength(0);
    expect((await auditSince(mark)).filter((e) => e.area === "loyalty")).toEqual([]);

    // The first save by somebody who may creates the row; two at once do not clash.
    const owner = await createUser({ role: "restaurant_owner", restaurantId: restaurant.id });
    const ownerJar = await login(owner.email, owner.password);
    // Eight, not two: both unique indexes of the table can report the clash.
    const saves = await Promise.all(
      Array.from({ length: 8 }, () =>
        request("/api/admin/loyalty/program", { method: "PUT", jar: ownerJar, json: { rewardTitle: "Ein Kaffee" } }),
      ),
    );
    expect(saves.every((s) => s.status < 500), saves.map((s) => `${s.status} ${s.body}`).join(" | ")).toBe(true);
    expect(await programmes()).toHaveLength(1);
  });

  it("records who put a help article online", async () => {
    const mark = await auditMark();
    const category = json<{ id: string }>(
      await request("/api/platform/documentation/categories", { jar: adminJar, json: { slug: uniqueSlug("kat"), title: "Prüfkategorie" } }),
    );
    const article = json<{ id: string }>(
      await request("/api/platform/documentation/articles", {
        jar: adminJar,
        json: { categoryId: category.id, slug: uniqueSlug("art"), title: "Prüfartikel", body: "Text", published: false },
      }),
    );
    expect((await request(`/api/platform/documentation/articles/${article.id}`, { method: "PUT", jar: adminJar, json: { published: true } })).status).toBe(200);
    expect((await request(`/api/platform/documentation/articles/${article.id}`, { method: "DELETE", jar: adminJar })).status).toBe(200);
    expect((await request(`/api/platform/documentation/categories/${category.id}`, { method: "DELETE", jar: adminJar })).status).toBe(200);
    const entries = (await auditSince(mark)).filter((e) => e.action.startsWith("platform.docs."));
    expect(entries.map((e) => e.action)).toEqual([
      "platform.docs.category.created",
      "platform.docs.article.created",
      "platform.docs.article.updated",
      "platform.docs.article.deleted",
      "platform.docs.category.deleted",
    ]);
    expect(entries[2].changes).toEqual([{ field: "published", from: false, to: true }]);
    expect(entries[2]).toMatchObject({ actorUserId: admin.user.id, entityLabel: "Prüfartikel" });
  });

  it("never reports an exempt organisation as paused", async () => {
    // A beta account: trial long over, no subscription, exempt.
    const org = await createTrialOrg(new Date(Date.now() - 200 * 86_400_000), { billingExempt: true });
    const { restaurant } = await createOrgRestaurant(org.id);
    const owner = await createUser({ role: "org_owner", orgId: org.id, restaurantId: undefined });
    await db.insert(schema.userRestaurants).values({ userId: owner.user.id, restaurantId: restaurant.id, role: "restaurant_owner" });
    const jar = await login(owner.email, owner.password);
    const status = json<{ status: string; exempt: boolean; bookingPaused: boolean; pausedReason: string | null }>(await request("/api/billing/status", { jar }));
    expect(status).toMatchObject({ status: "active", exempt: true, bookingPaused: false, pausedReason: null });
    const mine = json<{ billing: { status: string; exempt: boolean } }>(await request("/api/platform/my-organisation", { jar }));
    expect(mine.billing).toMatchObject({ status: "active", exempt: true });
  });

  it("refuses more restaurants to keep than the lower plan has places", async () => {
    const org = await createOrg({
      plan: "pro",
      pendingPlan: "starter",
      pendingPlanFrom: new Date(Date.now() + 6 * 86_400_000),
      currentPeriodEnd: new Date(Date.now() + 6 * 86_400_000),
    });
    const first = (await createOrgRestaurant(org.id)).restaurant;
    const second = (await createOrgRestaurant(org.id)).restaurant;
    const owner = await createUser({ role: "restaurant_owner", restaurantId: first.id, orgId: org.id });
    const jar = await login(owner.email, owner.password);

    const both = await request("/api/billing/plan", { method: "PUT", jar, json: { keepRestaurantIds: [first.id, second.id] } });
    expect(both.status, both.body).toBe(400);
    expect(json<Refusal>(both)).toMatchObject({ code: "too_many_restaurants" });
    expect(json<Refusal>(both).error).toMatch(/Starter umfasst ein Restaurant/);
    expect((await orgRow(org.id)).pendingKeepRestaurants).toBeNull();

    const one = await request("/api/billing/plan", { method: "PUT", jar, json: { keepRestaurantIds: [second.id] } });
    expect(one.status).toBe(200);
    expect((await orgRow(org.id)).pendingKeepRestaurants).toEqual([second.id]);
  });

  it("answers a signup with a value out of range in German", async () => {
    const res = await request("/api/signup", {
      json: { firstName: "A", lastName: "B", email: uniqueEmail("s"), password: "Haus-Passwort-1", restaurantName: "Haus", slug: uniqueSlug("s"), maxPartySize: 99999 },
    });
    expect(res.status).toBe(400);
    const body = json<{ message: string; errors: Record<string, string> }>(res);
    expect(body.errors.maxPartySize).toBe("Der Wert darf höchstens 100 sein.");
    expect(body.message).not.toMatch(/Too big|expected/);
  });

  it("marks archived restaurants in the list the switcher reads", async () => {
    const org = await createOrg({ plan: "pro" });
    const live = (await createOrgRestaurant(org.id)).restaurant;
    const gone = (await createOrgRestaurant(org.id)).restaurant;
    const boss = await createUser({ role: "org_owner", orgId: org.id });
    const jar = await login(boss.email, boss.password);
    expect((await request(`/api/platform/restaurants/${gone.id}/archive`, { method: "POST", jar, json: { confirm: true } })).status).toBe(200);
    const me = json<{ restaurants: { id: string; archived: boolean }[] }>(await request("/api/admin/me", { jar }));
    expect(me.restaurants.find((r) => r.id === live.id)?.archived).toBe(false);
    expect(me.restaurants.find((r) => r.id === gone.id)?.archived).toBe(true);
  });
});
