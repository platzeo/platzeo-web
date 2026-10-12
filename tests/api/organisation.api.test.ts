/**
 * Who owns an organisation and how a restaurant is added to it (decisions
 * B18 and B19): the routes per role, the plan's restaurant limit, the first
 * steps of the new restaurant, where login sends an owner, and the data step
 * of migration 0054.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { WEB_DIR } from "../../scripts/test-env.mjs";
import { login } from "../helpers/auth";
import { db, resetDb, schema, sql } from "../helpers/db";
import { uniqueEmail, uniqueSlug } from "../helpers/env";
import { auditOf } from "../helpers/events";
import { createBookableRestaurant, createPlatformAdmin, createRestaurant, createUser, type TestUser } from "../helpers/fixtures";
import { request, tenantRequest, type CookieJar } from "../helpers/http";
import { giveImpressum } from "../helpers/impressum";

type Org = typeof schema.organisations.$inferSelect;

const ADD = "/api/platform/my-organisation/restaurants";

async function createOrg(overrides: Partial<typeof schema.organisations.$inferInsert> = {}): Promise<Org> {
  const [org] = await db
    .insert(schema.organisations)
    .values({
      name: `Betrieb ${uniqueSlug("o")}`,
      billingEmail: uniqueEmail("billing"),
      plan: "starter",
      billingStatus: "active",
      trialEndsAt: null,
      stripeCustomerId: `cus_fixture_${uniqueSlug("c")}`,
      stripeSubscriptionId: `sub_fixture_${uniqueSlug("s")}`,
      stripeSubscriptionStatus: "active",
      ...overrides,
    })
    .returning();
  return org;
}

/** An organisation owner who is also the owner of `restaurantId` by membership, like after signup. */
async function createOrgOwner(orgId: string, restaurantId?: string): Promise<TestUser> {
  const owner = await createUser({ role: "org_owner", orgId });
  if (restaurantId) {
    await db.insert(schema.userRestaurants).values({ userId: owner.user.id, restaurantId, role: "restaurant_owner" });
  }
  return owner;
}

function sessionOf(user: TestUser): Promise<CookieJar> {
  return login(user.email, user.password);
}

function input(overrides: Record<string, unknown> = {}) {
  return { name: "Zweites Haus", slug: uniqueSlug("zweites"), city: "Mainz", address: "Am Markt 2", phone: "+49 6131 000", ...overrides };
}

async function restaurantsOf(orgId: string) {
  return db.select().from(schema.restaurants).where(eq(schema.restaurants.orgId, orgId));
}

beforeAll(async () => {
  await resetDb();
});

describe("signup", () => {
  it("makes the person the owner of the organisation and of the first restaurant", async () => {
    const email = uniqueEmail("signup");
    const slug = uniqueSlug("neu");
    const res = await request("/api/signup", {
      method: "POST",
      json: { firstName: "Nora", lastName: "Neu", email, password: "Neues-Haus-2026", restaurantName: "Neues Haus", slug },
    });
    expect(res.status).toBe(201);
    const { restaurantId, userId } = res.json<{ restaurantId: string; userId: string }>();

    const [user] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
    const [restaurant] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.id, restaurantId));
    expect(user.role).toBe("org_owner");
    expect(user.orgId).toBe(restaurant.orgId);
    expect(user.orgId).not.toBeNull();

    const memberships = await db.select().from(schema.userRestaurants).where(eq(schema.userRestaurants.userId, userId));
    expect(memberships).toMatchObject([{ restaurantId, role: "restaurant_owner", customRoleId: null }]);
  });
});

describe("a restaurant the platform creates", () => {
  it("makes its invited owner the owner of the new organisation, and a plain owner in an existing one", async () => {
    const admin = await sessionOf(await createPlatformAdmin());

    const fresh = uniqueEmail("gruenderin");
    const withOrg = await request("/api/platform/restaurants", {
      method: "POST",
      jar: admin,
      json: { name: "Neues Haus", slug: uniqueSlug("neu"), city: "Mainz", ownerEmail: fresh, ownerFirstName: "Gesa", ownerLastName: "Gründerin" },
    });
    expect(withOrg.status).toBe(201);
    const created = withOrg.json<{ id: string; orgId: string; owner: { userId: string } }>();
    const [founder] = await db.select().from(schema.users).where(eq(schema.users.id, created.owner.userId));
    expect(founder).toMatchObject({ email: fresh, role: "org_owner", orgId: created.orgId });

    const existing = await createOrg({ plan: "pro" });
    await createRestaurant({ orgId: existing.id });
    const second = uniqueEmail("inhaber");
    const intoOrg = await request("/api/platform/restaurants", {
      method: "POST",
      jar: admin,
      json: { name: "Zweites Haus", slug: uniqueSlug("zwei"), city: "Mainz", orgId: existing.id, ownerEmail: second },
    });
    expect(intoOrg.status).toBe(201);
    const [plain] = await db.select().from(schema.users).where(eq(schema.users.email, second));
    expect(plain).toMatchObject({ role: "restaurant_owner", orgId: existing.id });
  });
});

describe("adding a restaurant", () => {
  let org: Org;
  let first: typeof schema.restaurants.$inferSelect;
  let owner: TestUser;
  let jar: CookieJar;

  beforeAll(async () => {
    org = await createOrg({ plan: "pro" });
    first = (await createBookableRestaurant({ orgId: org.id })).restaurant;
    owner = await createOrgOwner(org.id, first.id);
    jar = await sessionOf(owner);
  });

  it("refuses an invalid form before anything is created", async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ name: "" }, "name"],
      [{ slug: "ab" }, "slug"],
      [{ slug: "Groß Geschrieben" }, "slug"],
      [{ slug: "admin" }, "slug"],
      [{ slug: "www" }, "slug"],
      [{ slug: "a".repeat(64) }, "slug"],
      [{ city: "x".repeat(256) }, "city"],
    ];
    for (const [override, field] of cases) {
      const res = await request(ADD, { method: "POST", jar, json: input(override) });
      expect(res.status, JSON.stringify(override)).toBe(400);
      expect(res.json<{ errors: Record<string, string> }>().errors[field], JSON.stringify(override)).toBeTruthy();
    }
    expect((await request(ADD, { method: "POST", jar, json: {} })).status).toBe(400);
    // PL-018 / S2PB-03: values of the wrong type are answered in German too,
    // not with the validator's own "Invalid input: expected string, …".
    for (const body of [{}, { name: 5, slug: uniqueSlug("typ") }, input({ phone: 5 }), null, [], "text"]) {
      const res = await request(ADD, { method: "POST", jar, json: body });
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.json<{ code: string }>().code).toBe("INVALID");
      expect(res.body, JSON.stringify(body)).not.toMatch(/Invalid input|expected |received |Required|Too small|Too big/);
      expect(res.json<{ error: string }>().error.length).toBeGreaterThan(5);
    }
    expect(await restaurantsOf(org.id)).toHaveLength(1);
  });

  it("refuses an address that is taken", async () => {
    const res = await request(ADD, { method: "POST", jar, json: input({ slug: first.slug }) });
    expect(res.status).toBe(409);
    expect(res.json<{ code: string }>().code).toBe("SLUG_TAKEN");
  });

  it("creates the restaurant in setup, with the booking page off, and takes the owner into it", async () => {
    const body = input({ orgId: "00000000-0000-4000-8000-000000000000", status: "active", bookingPageActive: true });
    const res = await request(ADD, { method: "POST", jar, json: body });
    expect(res.status).toBe(201);
    const created = res.json<{ id: string; slug: string; name: string }>();
    expect(created).toMatchObject({ slug: body.slug, name: "Zweites Haus" });

    const [row] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.id, created.id));
    // The organisation is the caller's, whatever the body says.
    expect(row).toMatchObject({
      orgId: org.id,
      status: "setup",
      bookingPageActive: false,
      city: "Mainz",
      address: "Am Markt 2",
      ownerEmail: owner.email,
    });
    // The plan lives on the organisation only (W-101, migration 0071).
    expect(row).not.toHaveProperty("plan");

    const [membership] = await db
      .select()
      .from(schema.userRestaurants)
      .where(and(eq(schema.userRestaurants.userId, owner.user.id), eq(schema.userRestaurants.restaurantId, created.id)));
    expect(membership.role).toBe("restaurant_owner");

    const [entry] = await auditOf(created.id, "organisation.restaurant.created");
    expect(entry).toMatchObject({ organisationId: org.id, actorUserId: owner.user.id, entityId: created.id });

    // The new restaurant is the active one of this session.
    const me = await request("/api/admin/me", { jar });
    expect(me.json<{ restaurant: { id: string; status: string } }>().restaurant).toMatchObject({
      id: created.id,
      status: "setup",
    });

    // Guests get the page, not a calendar.
    const page = await tenantRequest(created.slug, "/");
    expect(page.status).toBe(200);
    const now = new Date();
    const availability = await tenantRequest(
      created.slug,
      `/api/booking/${created.slug}/availability?year=${now.getUTCFullYear()}&month=${now.getUTCMonth() + 1}&partySize=2`,
    );
    expect(availability.json()).toMatchObject({ availableDays: [], bookingOpen: false });
  });

  it("stops at the plan's limit and says which plan and how many", async () => {
    // Pro includes two restaurants; both exist now.
    const res = await request(ADD, { method: "POST", jar, json: input() });
    expect(res.status).toBe(409);
    expect(res.json()).toMatchObject({
      code: "RESTAURANT_LIMIT_REACHED",
      limit: 2,
      plan: "Pro",
      billingUrl: "/admin/billing",
    });
    expect(await restaurantsOf(org.id)).toHaveLength(2);
  });

  it("lets only one of two simultaneous requests take the last place", async () => {
    const tight = await createOrg({ plan: "pro" });
    const home = await createRestaurant({ orgId: tight.id });
    const tightOwner = await sessionOf(await createOrgOwner(tight.id, home.id));
    const results = await Promise.all([
      request(ADD, { method: "POST", jar: tightOwner, json: input() }),
      request(ADD, { method: "POST", jar: tightOwner, json: input() }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await restaurantsOf(tight.id)).toHaveLength(2);
  });

  it("has no limit for an organisation that is exempt from billing", async () => {
    const exempt = await createOrg({ plan: "starter", billingExempt: true });
    const home = await createRestaurant({ orgId: exempt.id });
    const exemptOwner = await sessionOf(await createOrgOwner(exempt.id, home.id));
    for (let i = 0; i < 3; i++) {
      expect((await request(ADD, { method: "POST", jar: exemptOwner, json: input() })).status).toBe(201);
    }
    expect(await restaurantsOf(exempt.id)).toHaveLength(4);
  });

  it("lets the owner of an organisation without a restaurant add the first one", async () => {
    const empty = await createOrg({ plan: "starter" });
    const emptyOwner = await sessionOf(await createOrgOwner(empty.id));
    expect((await request(ADD, { method: "POST", jar: emptyOwner, json: input() })).status).toBe(201);
    // Starter includes one.
    expect((await request(ADD, { method: "POST", jar: emptyOwner, json: input() })).status).toBe(409);
  });

  it("is open to organisation owners only", async () => {
    const other = await createOrg({ plan: "kette" });
    const home = await createRestaurant({ orgId: other.id });
    const denied: Array<[string, TestUser]> = [
      ["restaurant owner", await createUser({ role: "restaurant_owner", restaurantId: home.id, orgId: other.id })],
      ["manager", await createUser({ role: "manager", restaurantId: home.id, orgId: other.id })],
      ["host", await createUser({ role: "host", restaurantId: home.id })],
      ["accountant", await createUser({ role: "accountant", restaurantId: home.id })],
      // Platform staff create restaurants under /api/platform/restaurants.
      ["platform admin", await createPlatformAdmin()],
      ["platform support", await createUser({ role: "platform_support" })],
      ["organisation owner without an organisation", await createUser({ role: "org_owner" })],
    ];
    for (const [label, user] of denied) {
      const res = await request(ADD, { method: "POST", jar: await sessionOf(user), json: input() });
      expect(res.status, label).toBe(403);
    }
    expect((await request(ADD, { method: "POST", json: input() })).status).toBe(401);
    expect(await restaurantsOf(other.id)).toHaveLength(1);
  });
});

describe("first steps of a new restaurant", () => {
  let org: Org;
  let owner: TestUser;
  let jar: CookieJar;
  let added: { id: string; slug: string };

  beforeAll(async () => {
    org = await createOrg({ plan: "kette" });
    const home = await createBookableRestaurant({ orgId: org.id });
    owner = await createOrgOwner(org.id, home.restaurant.id);
    jar = await sessionOf(owner);
    const res = await request(ADD, { method: "POST", jar, json: input({ name: "Drittes Haus" }) });
    added = res.json<{ id: string; slug: string }>();
  });

  it("lists three open steps", async () => {
    const res = await request("/api/admin/setup", { jar });
    expect(res.status).toBe(200);
    expect(res.json()).toMatchObject({
      status: "setup",
      hasHours: false,
      hasTables: false,
      bookingPageActive: false,
      complete: false,
      steps: [
        { id: "hours", done: false },
        { id: "tables", done: false },
        { id: "imprint", done: false }, // M-015: an Impressum is a step
        { id: "bookingPage", done: false },
      ],
    });
  });

  it("does not switch the booking page on while hours or tables are missing", async () => {
    expect((await request("/api/admin/setup", { method: "POST", jar, json: {} })).status).toBe(400);

    const none = await request("/api/admin/setup", { method: "POST", jar, json: { bookingPageActive: true } });
    expect(none.status).toBe(409);
    expect(none.json()).toMatchObject({ code: "SETUP_INCOMPLETE", missing: ["hours", "tables", "imprint"] });

    await db.insert(schema.shifts).values({ restaurantId: added.id, dayOfWeek: 0, name: "Abend", startTime: "17:00", endTime: "22:00" });
    const noTable = await request("/api/admin/setup", { method: "POST", jar, json: { bookingPageActive: true } });
    expect(noTable.status).toBe(409);
    expect(noTable.json()).toMatchObject({ missing: ["tables", "imprint"] });

    const [row] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.id, added.id));
    expect(row).toMatchObject({ status: "setup", bookingPageActive: false });
  });

  it("goes live once both exist, and records it once", async () => {
    await db.insert(schema.tables).values({ restaurantId: added.id, name: "T1", minCapacity: 1, maxCapacity: 4 });
    await giveImpressum(added.id);

    const ready = await request("/api/admin/setup", { jar });
    expect(ready.json()).toMatchObject({
      hasHours: true,
      hasTables: true,
      steps: [
        { id: "hours", done: true },
        { id: "tables", done: true },
        { id: "imprint", done: true }, // M-015: the Impressum facts are there
        { id: "bookingPage", done: false },
      ],
    });

    const res = await request("/api/admin/setup", { method: "POST", jar, json: { bookingPageActive: true } });
    expect(res.status).toBe(200);
    expect(res.json()).toMatchObject({ status: "active", bookingPageActive: true, complete: true, steps: null });

    const [row] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.id, added.id));
    expect(row).toMatchObject({ status: "active", bookingPageActive: true });

    // A second call changes nothing and writes no second entry.
    expect((await request("/api/admin/setup", { method: "POST", jar, json: { bookingPageActive: true } })).status).toBe(200);
    expect(await auditOf(added.id, "restaurant.setup.completed")).toHaveLength(1);

    const after = await request("/api/admin/setup", { jar });
    expect(after.json()).toMatchObject({ complete: true, steps: null });
  });

  it("reminds a restaurant that is not in setup of hours and tables only", async () => {
    const bare = await createRestaurant({ orgId: org.id, status: "active", bookingPageActive: false });
    const manager = await createUser({ role: "manager", restaurantId: bare.id });
    const res = await request("/api/admin/setup", { jar: await sessionOf(manager) });
    expect(res.json()).toMatchObject({
      complete: false,
      steps: [
        { id: "hours", done: false },
        { id: "tables", done: false },
      ],
    });
  });

  it("is read by every member and switched by those who may change the booking page", async () => {
    const place = await createBookableRestaurant({ orgId: org.id, status: "setup", bookingPageActive: false });
    await giveImpressum(place.restaurant.id);
    const host = await sessionOf(await createUser({ role: "host", restaurantId: place.restaurant.id }));
    const manager = await sessionOf(await createUser({ role: "manager", restaurantId: place.restaurant.id }));

    expect((await request("/api/admin/setup", { jar: host })).status).toBe(200);
    expect((await request("/api/admin/setup", { method: "POST", jar: host, json: { bookingPageActive: true } })).status).toBe(403);
    expect((await request("/api/admin/setup", { method: "POST", jar: manager, json: { bookingPageActive: true } })).status).toBe(200);
    expect((await request("/api/admin/setup")).status).toBe(401);
  });
});

describe("where login sends an owner", () => {
  it("into the restaurant with one, to the overview with several or none", async () => {
    const single = await createOrg();
    const only = await createBookableRestaurant({ orgId: single.id });
    const singleOwner = await sessionOf(await createOrgOwner(single.id, only.restaurant.id));

    const group = await createOrg({ plan: "pro" });
    const a = await createRestaurant({ orgId: group.id });
    await createRestaurant({ orgId: group.id });
    const groupOwner = await sessionOf(await createOrgOwner(group.id, a.id));

    // Owns the organisation without being a member of its one restaurant
    // (an account the platform set up): the organisation stays the start.
    const managed = await createOrg();
    await createRestaurant({ orgId: managed.id });
    const managedOwner = await sessionOf(await createOrgOwner(managed.id));

    const empty = await createOrg();
    const emptyOwner = await sessionOf(await createOrgOwner(empty.id));

    const admin = await sessionOf(await createPlatformAdmin());
    const plainOwner = await sessionOf(await createUser({ role: "restaurant_owner", restaurantId: a.id }));

    const target = async (jar: CookieJar) => new URL((await request("/platform", { jar })).location ?? "", "http://x").pathname;
    expect(await target(singleOwner)).toBe("/admin/dashboard");
    expect(await target(groupOwner)).toBe("/platform/overview");
    expect(await target(managedOwner)).toBe("/platform/overview");
    expect(await target(emptyOwner)).toBe("/platform/overview");
    expect(await target(admin)).toBe("/platform/overview");
    expect(await target(plainOwner)).toBe("/admin/dashboard");

    // The overview itself stays open to the owner of one restaurant.
    expect((await request("/api/platform/my-organisation", { jar: singleOwner })).status).toBe(200);
    const me = (await request("/api/admin/me", { jar: singleOwner })).json<{
      restaurants: unknown[];
      accountPermissions: string[];
      via: string;
    }>();
    expect(me.restaurants).toHaveLength(1);
    expect(me.accountPermissions).toContain("org.restaurants.create");
  });
});

describe("migration 0054: owners of single-restaurant organisations", () => {
  const migration = readFileSync(join(WEB_DIR, "drizzle", "0054_organisation_owners.sql"), "utf8");

  async function account(userId: string) {
    const [row] = await db
      .select({ role: schema.users.role, orgId: schema.users.orgId, sessionVersion: schema.users.sessionVersion })
      .from(schema.users)
      .where(eq(schema.users.id, userId));
    return row;
  }

  it("raises the owners of the only restaurant and leaves everyone else alone", async () => {
    // One restaurant, two owners (one with a lower account role), a manager.
    const single = await createOrg();
    const only = await createRestaurant({ orgId: single.id });
    const ownerA = await createUser({ role: "restaurant_owner", restaurantId: only.id, orgId: single.id });
    const ownerB = await createUser({ role: "host" });
    await db.insert(schema.userRestaurants).values({ userId: ownerB.user.id, restaurantId: only.id, role: "restaurant_owner" });
    const manager = await createUser({ role: "manager", restaurantId: only.id, orgId: single.id });

    // Already has an organisation owner.
    const owned = await createOrg();
    const ownedRestaurant = await createRestaurant({ orgId: owned.id });
    const existing = await createUser({ role: "org_owner", orgId: owned.id });
    const ownedOwner = await createUser({ role: "restaurant_owner", restaurantId: ownedRestaurant.id, orgId: owned.id });

    // Several restaurants, nobody owns the organisation.
    const group = await createOrg({ plan: "pro" });
    const g1 = await createRestaurant({ orgId: group.id });
    const g2 = await createRestaurant({ orgId: group.id });
    const groupOwner = await createUser({ role: "restaurant_owner", restaurantId: g1.id, orgId: group.id });
    await db.insert(schema.userRestaurants).values({ userId: groupOwner.user.id, restaurantId: g2.id, role: "restaurant_owner" });

    // One restaurant whose only owner is a platform admin.
    const platformOrg = await createOrg();
    const platformRestaurant = await createRestaurant({ orgId: platformOrg.id });
    const admin = await createPlatformAdmin();
    await db.insert(schema.userRestaurants).values({ userId: admin.user.id, restaurantId: platformRestaurant.id, role: "restaurant_owner" });

    // An owner membership that carries a custom role is not an owner.
    const customOrg = await createOrg();
    const customRestaurant = await createRestaurant({ orgId: customOrg.id });
    const [customRole] = await db
      .insert(schema.customRoles)
      .values({ restaurantId: customRestaurant.id, name: "Eigene", permissions: ["reservations.read"] })
      .returning();
    const custom = await createUser({ role: "restaurant_owner", orgId: customOrg.id });
    await db.insert(schema.userRestaurants).values({
      userId: custom.user.id,
      restaurantId: customRestaurant.id,
      role: "restaurant_owner",
      customRoleId: customRole.id,
    });

    const membershipsBefore = await db.select().from(schema.userRestaurants);

    await sql.unsafe(migration);

    expect(await account(ownerA.user.id)).toMatchObject({ role: "org_owner", orgId: single.id, sessionVersion: 0 });
    expect(await account(ownerB.user.id)).toMatchObject({ role: "org_owner", orgId: single.id });
    expect(await account(manager.user.id)).toMatchObject({ role: "manager", orgId: single.id });
    expect(await account(existing.user.id)).toMatchObject({ role: "org_owner", orgId: owned.id });
    expect(await account(ownedOwner.user.id)).toMatchObject({ role: "restaurant_owner", orgId: owned.id });
    expect(await account(groupOwner.user.id)).toMatchObject({ role: "restaurant_owner", orgId: group.id });
    expect(await account(admin.user.id)).toMatchObject({ role: "platform_admin", orgId: null });
    expect(await account(custom.user.id)).toMatchObject({ role: "restaurant_owner", orgId: customOrg.id });

    // Memberships are not touched.
    expect(await db.select().from(schema.userRestaurants)).toEqual(membershipsBefore);

    // What the raised owner can do now: add a restaurant is refused only by
    // the plan (Starter includes one), no longer by the role.
    const res = await request(ADD, { method: "POST", jar: await sessionOf(ownerA), json: input() });
    expect(res.status).toBe(409);
    expect(res.json<{ code: string }>().code).toBe("RESTAURANT_LIMIT_REACHED");

    // The platform's list says which organisations still have no owner.
    const list = (await request("/api/platform/organisations", { jar: await sessionOf(admin) })).json<
      Array<{ id: string; ownerCount: number; restaurantCount: number }>
    >();
    const ownerCount = (id: string) => list.find((o) => o.id === id)?.ownerCount;
    expect(ownerCount(single.id)).toBe(2);
    expect(ownerCount(owned.id)).toBe(1);
    expect(ownerCount(group.id)).toBe(0);
    expect(ownerCount(platformOrg.id)).toBe(0);
    // The count of restaurants next to it used to be 0 for everyone.
    expect(list.find((o) => o.id === group.id)?.restaurantCount).toBe(2);
    expect(list.find((o) => o.id === single.id)?.restaurantCount).toBe(1);
  });

  it("changes nothing when it runs again", async () => {
    const before = await db
      .select({ id: schema.users.id, role: schema.users.role, orgId: schema.users.orgId, updatedAt: schema.users.updatedAt })
      .from(schema.users)
      .orderBy(schema.users.id);
    await sql.unsafe(migration);
    const after = await db
      .select({ id: schema.users.id, role: schema.users.role, orgId: schema.users.orgId, updatedAt: schema.users.updatedAt })
      .from(schema.users)
      .orderBy(schema.users.id);
    expect(after).toEqual(before);
  });

  it("lets a platform admin make a restaurant owner the owner of a group", async () => {
    const group = await createOrg({ plan: "pro" });
    const g1 = await createRestaurant({ orgId: group.id });
    await createRestaurant({ orgId: group.id });
    const candidate = await createUser({ role: "restaurant_owner", restaurantId: g1.id });
    const admin = await sessionOf(await createPlatformAdmin());

    const members = (await request(`/api/platform/restaurants/${g1.id}/users`, { jar: admin })).json<Array<{ userId: string; role: string }>>();
    expect(members).toMatchObject([{ userId: candidate.user.id, role: "restaurant_owner" }]);

    const res = await request(`/api/platform/users/${candidate.user.id}`, {
      method: "PUT",
      jar: admin,
      json: { role: "org_owner", orgId: group.id },
    });
    expect(res.status).toBe(200);
    expect(await account(candidate.user.id)).toMatchObject({ role: "org_owner", orgId: group.id });

    const overview = await request("/api/platform/my-organisation", { jar: await sessionOf(candidate) });
    expect(overview.status).toBe(200);
    expect(overview.json<{ locations: unknown[] }>().locations).toHaveLength(2);
  });
});
