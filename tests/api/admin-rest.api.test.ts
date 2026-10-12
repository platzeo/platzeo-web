/**
 * What the admin and platform API answer when a request is wrong, and a few
 * rules that used to be missing (findings/roles-build.md, events.md EV-003,
 * roles-ui.md RU-08, staff-r1.md R1-09).
 *
 *  - No route answers 500 for an id that is not a uuid or a body that is not
 *    JSON; every refusal carries a `code`.
 *  - Tags and areas: empty update, sort order, duplicate names.
 *  - Platform: the plan follows the subscription and the organisation, a
 *    custom domain cannot be one of Platzeo's names.
 *  - A reservation is answered with the guest's name only without
 *    `guests.read`; an invitation that ran out is marked.
 */
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db, resetDb, schema } from "../helpers/db";
import { createUser, type TestUser } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";
import { apiRoutes, routeCalls } from "../helpers/routes";
import {
  addMember,
  buildRolesWorld,
  createFullRestaurant,
  createOrganisation,
  sessionOf,
  type RolesWorld,
} from "../helpers/roles";

let world: RolesWorld;
let owner: CookieJar;
let admin: CookieJar;

type Refusal = { error: string; code: string; errors?: Record<string, string> };

/** German, as far as a test can tell: none of the words the old answers used. */
const ENGLISH = /\b(validation failed|invalid|not found|required|must be|is locked|too many requests|no changes|no fields)\b/i;

beforeAll(async () => {
  await resetDb();
  world = await buildRolesWorld();
  owner = await sessionOf(world.members.restaurant_owner);
  admin = await sessionOf(world.platformAdmin);
});

// ── No 500 for a malformed id or body ───────────────────────────────

const dynamicCalls = [
  ...routeCalls(apiRoutes("app/api/admin")),
  ...routeCalls(apiRoutes("app/api/platform")),
].filter((call) => call.label.includes("["));

const writeCalls = [
  ...routeCalls(apiRoutes("app/api/admin")),
  ...routeCalls(apiRoutes("app/api/platform")),
].filter((call) => call.method !== "GET" && call.method !== "DELETE");

const jarFor = (label: string) => (label.includes("/api/platform") ? admin : owner);

describe("an id that is not a uuid", () => {
  it("finds the routes with an id", () => {
    expect(dynamicCalls.length).toBeGreaterThan(40);
  });

  it.each(dynamicCalls)("$label answers 4xx", async ({ label, method, path }) => {
    const res = await request(path.replaceAll("00000000-0000-4000-8000-000000000000", "abc"), {
      method,
      jar: jarFor(label),
      ...(method === "GET" || method === "DELETE" ? {} : { json: {} }),
    });
    expect(res.status, `${label}: ${res.body.slice(0, 200)}`).toBeGreaterThanOrEqual(400);
    expect(res.status, `${label}: ${res.body.slice(0, 200)}`).toBeLessThan(500);
    // Codes and German sentences are promised for the admin API. The
    // platform routes only have to stay clear of a 500 (see AR-03).
    if (!label.includes("/api/admin")) return;
    const body = res.json<Refusal>();
    expect(typeof body.code, `${label}: ${res.body.slice(0, 200)}`).toBe("string");
    expect(ENGLISH.test(body.error), `${label}: ${body.error}`).toBe(false);
  });
});

describe("a body that is not JSON", () => {
  it.each(writeCalls)("$label does not answer 500", async ({ label, method, path }) => {
    const res = await request(path, {
      method,
      jar: jarFor(label),
      headers: { "Content-Type": "application/json" },
      body: "{not json",
    });
    expect(res.status, `${label}: ${res.body.slice(0, 200)}`).toBeLessThan(500);
    if (label.includes("/api/admin") && res.status >= 400 && res.status !== 404 && res.status !== 405) {
      expect(typeof res.json<Refusal>().code, `${label}: ${res.body.slice(0, 200)}`).toBe("string");
    }
  });
});

// ── Tags and areas ──────────────────────────────────────────────────

describe("tags", () => {
  it("refuses an update that changes nothing (was a 500)", async () => {
    const res = await request(`/api/admin/tags/${world.a1.tag.id}`, { method: "PUT", jar: owner, json: {} });
    expect(res.status, res.body).toBe(400);
    expect(res.json<Refusal>().code).toBe("NO_CHANGES");
  });

  it.each(["x", 1.5, 99999, null])("refuses the sort order %j", async (sortOrder) => {
    const res = await request(`/api/admin/tags/${world.a1.tag.id}`, { method: "PUT", jar: owner, json: { sortOrder } });
    expect(res.status, res.body).toBe(400);
    expect(res.json<Refusal>().errors?.sortOrder).toBeTruthy();
  });

  it("takes a sort order and a new name", async () => {
    const res = await request(`/api/admin/tags/${world.a1.tag.id}`, {
      method: "PUT",
      jar: owner,
      json: { sortOrder: 4, name: "Fensterplatz" },
    });
    expect(res.status, res.body).toBe(200);
    expect(res.json<{ sortOrder: number; name: string }>()).toMatchObject({ sortOrder: 4, name: "Fensterplatz" });
  });

  it("refuses a second tag with the name, whatever the case, and leaves other restaurants alone", async () => {
    const twice = await request("/api/admin/tags", { method: "POST", jar: owner, json: { name: "FENSTERPLATZ" } });
    expect(twice.status, twice.body).toBe(409);
    expect(twice.json<Refusal>().code).toBe("NAME_TAKEN");
    expect(twice.json<Refusal>().errors?.name).toBeTruthy();

    await db.insert(schema.tags).values({ restaurantId: world.b1.restaurant.id, name: "Kamin" });
    const ours = await request("/api/admin/tags", { method: "POST", jar: owner, json: { name: "Kamin" } });
    expect(ours.status, ours.body).toBe(201);
  });

  // S2RA-2: check and insert were two statements, as for areas.
  it("creates one tag when the same name arrives several times at the same moment", async () => {
    const name = `Nische ${Date.now()}`;
    const answers = await Promise.all(
      [name, name.toUpperCase(), ` ${name} `, name, name.toLowerCase(), name].map((n) =>
        request("/api/admin/tags", { method: "POST", jar: owner, json: { name: n } }),
      ),
    );
    expect(answers.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409, 409]);
    const list = (await request("/api/admin/tags", { jar: owner })).json<{ name: string }[]>();
    expect(list.filter((t) => t.name.trim().toLowerCase() === name.toLowerCase())).toHaveLength(1);

    // Two renames onto one free name at the same moment: one of them wins.
    const made = await Promise.all(
      ["Links", "Rechts"].map((n) =>
        request("/api/admin/tags", { method: "POST", jar: owner, json: { name: `${n} ${Date.now()}` } }),
      ),
    );
    const target = `Erker ${Date.now()}`;
    const renames = await Promise.all(
      made.map((r) =>
        request(`/api/admin/tags/${r.json<{ id: string }>().id}`, { method: "PUT", jar: owner, json: { name: target } }),
      ),
    );
    expect(renames.map((r) => r.status).sort()).toEqual([200, 409]);
    // A rename and a new tag with that name at the same moment.
    const free = `Empore ${Date.now()}`;
    const [renamed, created] = await Promise.all([
      request(`/api/admin/tags/${made[0].json<{ id: string }>().id}`, { method: "PUT", jar: owner, json: { name: free } }),
      request("/api/admin/tags", { method: "POST", jar: owner, json: { name: free } }),
    ]);
    expect([[200, 409], [409, 201]]).toContainEqual([renamed.status, created.status]);
  });
});

describe("areas", () => {
  it("creates one area when the same name arrives several times at once (V2M-D3)", async () => {
    const name = `Wintergarten ${Date.now()}`;
    const answers = await Promise.all(
      [name, ` ${name} `, name.toUpperCase(), name, name.toLowerCase(), name].map((n) =>
        request("/api/admin/areas", { method: "POST", jar: owner, json: { name: n } }),
      ),
    );
    expect(answers.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409, 409]);
    expect(answers.find((r) => r.status === 409)?.json<{ code: string }>().code).toBe("NAME_TAKEN");
    const list = (await request("/api/admin/areas", { jar: owner })).json<{ id: string; name: string }[]>();
    expect(list.filter((a) => a.name.trim().toLowerCase() === name.toLowerCase())).toHaveLength(1);

    // Two renames onto one free name at the same moment: one of them wins.
    const made = await Promise.all(
      ["Links", "Rechts"].map((n) =>
        request("/api/admin/areas", { method: "POST", jar: owner, json: { name: `${n} ${Date.now()}` } }),
      ),
    );
    const target = `Mitte ${Date.now()}`;
    const renames = await Promise.all(
      made.map((r) =>
        request(`/api/admin/areas/${r.json<{ id: string }>().id}`, { method: "PUT", jar: owner, json: { name: target } }),
      ),
    );
    expect(renames.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it("refuses a second area with the same name on create and on rename", async () => {
    const name = world.a1.area.name;
    const create = await request("/api/admin/areas", { method: "POST", jar: owner, json: { name: ` ${name.toUpperCase()} ` } });
    expect(create.status, create.body).toBe(409);
    expect(create.json<Refusal>().code).toBe("NAME_TAKEN");

    const other = await request("/api/admin/areas", { method: "POST", jar: owner, json: { name: "Empore" } });
    expect(other.status, other.body).toBe(201);
    const id = other.json<{ id: string }>().id;
    const rename = await request(`/api/admin/areas/${id}`, { method: "PUT", jar: owner, json: { name } });
    expect(rename.status, rename.body).toBe(409);
    const same = await request(`/api/admin/areas/${id}`, { method: "PUT", jar: owner, json: { name: "Empore", sortOrder: 2 } });
    expect(same.status, same.body).toBe(200);
  });

  it("says how many tables keep an area from being deleted", async () => {
    const res = await request(`/api/admin/areas/${world.a1.area.id}`, { method: "DELETE", jar: owner });
    expect(res.status, res.body).toBe(409);
    const body = res.json<Refusal & { tables: number }>();
    expect(body.code).toBe("AREA_HAS_TABLES");
    expect(body.tables).toBeGreaterThan(0);
  });
});

// ── Reservations ────────────────────────────────────────────────────

describe("POST /api/admin/reservations", () => {
  const entry = (email: string) => ({
    date: "2031-05-06",
    time: "18:00",
    partySize: 2,
    guestFirstName: "Rita",
    guestLastName: "Rest",
    guestEmail: email,
    guestPhone: "0171 5550199",
    notifyGuest: false,
  });

  it("returns contact data to a role with guest access", async () => {
    const res = await request("/api/admin/reservations", { method: "POST", jar: owner, json: entry("rita.rest@example.com") });
    expect(res.status, res.body).toBe(201);
    expect(res.json<{ guest: Record<string, unknown> }>().guest.email).toBe("rita.rest@example.com");
  });

  it("returns the name only to a role that may create reservations but not read guests", async () => {
    const [role] = await db
      .insert(schema.customRoles)
      .values({
        restaurantId: world.a1.restaurant.id,
        name: "Telefon",
        permissions: ["reservations.read", "reservations.read_all", "reservations.create"],
      })
      .returning();
    const phone: TestUser = await createUser({ role: "viewer", orgId: world.orgA.id, lastName: "telefon" });
    await addMember(phone.user.id, world.a1.restaurant.id, "viewer", { customRoleId: role.id });
    const jar = await sessionOf(phone);

    const res = await request("/api/admin/reservations", { method: "POST", jar, json: { ...entry("rita.rest@example.com"), time: "20:00" } });
    expect(res.status, res.body).toBe(201);
    const created = res.json<{ id: string; guest: Record<string, unknown> }>();
    const guest = created.guest;
    // LT-002: the name, and whether a mail can reach the guest. The page
    // builds "Der Gast erhält eine E-Mail." from that; the address stays out.
    expect(guest).toEqual({ id: guest.id, firstName: guest.firstName, lastName: guest.lastName, hasEmail: true });
    expect(res.body).not.toContain("rita.rest@example.com");

    const noAddress = await request("/api/admin/reservations", {
      method: "POST",
      jar,
      json: { ...entry(""), guestFirstName: "Otto", guestLastName: "Ohne", guestPhone: "+49 30 5551234", date: "2031-05-07" },
    });
    expect(noAddress.status, noAddress.body).toBe(201);
    const second = noAddress.json<{ id: string; guest: Record<string, unknown> }>();
    expect(second.guest.hasEmail).toBe(false);

    type Listed = { id: string; guest: Record<string, unknown> };
    const one = await request(`/api/admin/reservations/${created.id}`, { jar });
    expect(one.json<Listed>().guest).toEqual(guest);
    const list = (await request(`/api/admin/reservations?date=${entry("x").date}`, { jar })).json<Listed[]>();
    expect(list.find((r) => r.id === created.id)?.guest).toEqual(guest);
    const nextDay = (await request("/api/admin/reservations?date=2031-05-07", { jar })).json<Listed[]>();
    expect(nextDay.find((r) => r.id === second.id)?.guest.hasEmail).toBe(false);
    // With guest data the flag is there as well.
    const full = (await request(`/api/admin/reservations/${created.id}`, { jar: owner })).json<Listed>();
    expect(full.guest).toMatchObject({ email: "rita.rest@example.com", hasEmail: true });
  });

  // W-119: zod's own sentence for a missing name is English.
  it("refuses a role without a name in German", async () => {
    for (const json of [{}, { permissions: ["reservations.read"] }, { name: 5 }, { name: "   " }, { name: "x".repeat(101) }]) {
      const res = await request("/api/admin/roles", { method: "POST", jar: owner, json });
      expect(res.status, res.body).toBe(400);
      const refusal = res.json<Refusal>();
      expect(refusal.code).toBe("VALIDATION_FAILED");
      expect(refusal.errors?.name).toMatch(/^(Bitte geben Sie einen Namen ein\.|Der Name darf höchstens 100 Zeichen lang sein\.)$/);
      expect(res.body).not.toMatch(ENGLISH);
      expect(res.body).not.toMatch(/expected|received|Too big/);
    }
    const made = await request("/api/admin/roles", { method: "POST", jar: owner, json: { name: "Empfang W-119", permissions: ["reservations.read"] } });
    expect(made.status, made.body).toBe(201);
    const renamed = await request(`/api/admin/roles/${made.json<{ id: string }>().id}`, { method: "PATCH", jar: owner, json: { name: 7 } });
    expect(renamed.status, renamed.body).toBe(400);
    expect(renamed.json<Refusal>().errors?.name).toBe("Bitte geben Sie einen Namen ein.");
  });

  // W-129: the refusal had no code.
  it("says with a code that no card is issued while the loyalty programme is off", async () => {
    await db.update(schema.loyaltyPrograms).set({ active: false }).where(eq(schema.loyaltyPrograms.restaurantId, world.a1.restaurant.id));
    try {
      const res = await request("/api/admin/loyalty/cards", {
        method: "POST",
        jar: owner,
        json: { email: "karte.aus@example.com", firstName: "Karla", lastName: "Aus", phone: "+49 30 5559876" },
      });
      expect(res.status, res.body).toBe(409);
      expect(res.json<Refusal>()).toEqual({
        error: "Das Treueprogramm ist ausgeschaltet. Schalten Sie es ein, um Karten auszugeben.",
        code: "LOYALTY_PROGRAM_OFF",
      });
    } finally {
      await db.update(schema.loyaltyPrograms).set({ active: true }).where(eq(schema.loyaltyPrograms.restaurantId, world.a1.restaurant.id));
    }
  });

  it("answers an unknown table and a missing date with codes", async () => {
    const table = await request("/api/admin/reservations", {
      method: "POST",
      jar: owner,
      json: { ...entry("tisch@example.com"), tableId: "abc" },
    });
    expect(table.status, table.body).toBe(400);
    const list = await request("/api/admin/reservations", { jar: owner });
    expect(list.status).toBe(400);
    expect(list.json<Refusal>().code).toBe("MISSING_PARAMETER");
  });
});

// ── Team ────────────────────────────────────────────────────────────

describe("GET /api/admin/team (RU-08)", () => {
  it("marks an invitation whose link has run out", async () => {
    const invited = await createUser({ role: "viewer", orgId: world.orgA.id, lastName: "eingeladen" });
    await addMember(invited.user.id, world.a1.restaurant.id, "host");
    const [token] = await db
      .insert(schema.passwordResetTokens)
      .values({
        userId: invited.user.id,
        token: `invite-${invited.user.id}`,
        purpose: "invite",
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      })
      .returning();

    type Member = { userId: string; pendingInvite: boolean; inviteExpired: boolean };
    const find = async () =>
      (await request("/api/admin/team", { jar: owner }))
        .json<{ members: Member[] }>()
        .members.find((m) => m.userId === invited.user.id)!;

    expect(await find()).toMatchObject({ pendingInvite: true, inviteExpired: false });
    await db
      .update(schema.passwordResetTokens)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.passwordResetTokens.id, token.id));
    expect(await find()).toMatchObject({ pendingInvite: true, inviteExpired: true });
  });
});

// ── Platform ────────────────────────────────────────────────────────

describe("platform: plan, organisation, custom domain", () => {
  const put = (path: string, json: unknown) => request(path, { method: "PUT", jar: admin, json });
  const overLimit = async (orgId: string) =>
    (await db.select().from(schema.restaurants).where(and(eq(schema.restaurants.orgId, orgId), eq(schema.restaurants.overPlanLimit, true))))
      .length;

  it("refuses a plan change while a subscription runs, and takes the plan it has", async () => {
    const org = await createOrganisation("Abo läuft");
    await db
      .update(schema.organisations)
      .set({ billingExempt: false, plan: "starter", stripeSubscriptionId: "sub_test_running", stripeSubscriptionStatus: "active" })
      .where(eq(schema.organisations.id, org.id));

    const res = await put(`/api/platform/organisations/${org.id}`, { plan: "kette" });
    expect(res.status, res.body).toBe(409);
    expect(res.json<Refusal>().code).toBe("PLAN_FOLLOWS_SUBSCRIPTION");
    const [row] = await db.select().from(schema.organisations).where(eq(schema.organisations.id, org.id));
    expect(row.plan).toBe("starter");

    const same = await put(`/api/platform/organisations/${org.id}`, { plan: "starter", name: "Abo läuft weiter" });
    expect(same.status, same.body).toBe(200);
  });

  it("applies the restaurant limit of the new plan when there is no subscription", async () => {
    const org = await createOrganisation("Ohne Abo");
    await db.update(schema.organisations).set({ billingExempt: false, plan: "pro" }).where(eq(schema.organisations.id, org.id));
    await createFullRestaurant(org.id, "ohne-abo-1");
    await createFullRestaurant(org.id, "ohne-abo-2");
    expect(await overLimit(org.id)).toBe(0);

    const down = await put(`/api/platform/organisations/${org.id}`, { plan: "starter" });
    expect(down.status, down.body).toBe(200);
    expect(await overLimit(org.id)).toBe(1);

    const up = await put(`/api/platform/organisations/${org.id}`, { plan: "pro" });
    expect(up.status, up.body).toBe(200);
    expect(await overLimit(org.id)).toBe(0);
  });

  it("does not delete an organisation whose subscription still runs", async () => {
    const org = await createOrganisation("Leer mit Abo");
    await db
      .update(schema.organisations)
      .set({ stripeSubscriptionId: "sub_test_empty", stripeSubscriptionStatus: "past_due" })
      .where(eq(schema.organisations.id, org.id));
    const res = await request(`/api/platform/organisations/${org.id}`, { method: "DELETE", jar: admin });
    expect(res.status, res.body).toBe(409);
    expect(res.json<Refusal>().code).toBe("ORGANISATION_HAS_SUBSCRIPTION");

    await db.update(schema.organisations).set({ stripeSubscriptionStatus: "canceled" }).where(eq(schema.organisations.id, org.id));
    // Deleting needs the typed name since S3PR-06.
    const gone = await request(`/api/platform/organisations/${org.id}`, { method: "DELETE", jar: admin, json: { confirmName: "Leer mit Abo" } });
    expect(gone.status, gone.body).toBe(200);
  });

  it("keeps the plan on a restaurant in line with its organisation", async () => {
    const restaurant = world.a1.restaurant;
    const [org] = await db.select().from(schema.organisations).where(eq(schema.organisations.id, world.orgA.id));
    const other = org.plan === "kette" ? "pro" : "kette";
    const res = await put(`/api/platform/restaurants/${restaurant.id}`, { plan: other });
    expect(res.status, res.body).toBe(409);
    expect(res.json<Refusal>().code).toBe("PLAN_BELONGS_TO_ORGANISATION");
    const ok = await put(`/api/platform/restaurants/${restaurant.id}`, { plan: org.plan, name: restaurant.name });
    expect(ok.status, ok.body).toBe(200);
  });

  it.each(["x.platzeo.de", "platzeo.de", "www.platzeo.de", "abc.platzeo.rbm.systems"])(
    "refuses the custom domain %s",
    async (customDomain) => {
      const res = await put(`/api/platform/restaurants/${world.a1.restaurant.id}`, { customDomain });
      expect(res.status, res.body).toBe(400);
      expect(res.json<Refusal>().code).toBe("DOMAIN_RESERVED");
      expect(res.json<Refusal>().errors?.customDomain).toBeTruthy();
    },
  );

  // MF-11: nothing serves a custom domain yet, so the route stores none.
  it("stores no new custom domain, keeps a stored one and still clears it", async () => {
    const id = world.a1.restaurant.id;
    const stored = async () =>
      (await db.select({ d: schema.restaurants.customDomain }).from(schema.restaurants).where(eq(schema.restaurants.id, id)))[0].d;
    const first = await put(`/api/platform/restaurants/${id}`, { customDomain: "tisch.gasthaus-a1.example" });
    expect(first.status, first.body).toBe(400);
    expect(first.json<Refusal>().code).toBe("CUSTOM_DOMAIN_NOT_AVAILABLE");
    expect(first.json<Refusal>().errors?.customDomain).toMatch(/eigene Domain/);
    expect(await stored()).toBeNull();

    // A domain from before the refusal: saving the form with it unchanged
    // works, another one is refused, "" and null clear it.
    await db.update(schema.restaurants).set({ customDomain: "alt.gasthaus-a1.example" }).where(eq(schema.restaurants.id, id));
    const same = await put(`/api/platform/restaurants/${id}`, { customDomain: "alt.gasthaus-a1.example", name: world.a1.restaurant.name });
    expect(same.status, same.body).toBe(200);
    expect((await put(`/api/platform/restaurants/${id}`, { customDomain: "neu.gasthaus-a1.example" })).status).toBe(400);
    expect(await stored()).toBe("alt.gasthaus-a1.example");
    expect((await put(`/api/platform/restaurants/${id}`, { customDomain: "" })).status).toBe(200);
    expect(await stored()).toBeNull();
    await db.update(schema.restaurants).set({ customDomain: "alt.gasthaus-a1.example" }).where(eq(schema.restaurants.id, id));
    expect((await put(`/api/platform/restaurants/${id}`, { customDomain: null })).status).toBe(200);
    expect(await stored()).toBeNull();
  });

  it("answers a help article in a category that does not exist with 400", async () => {
    const res = await request("/api/platform/documentation/articles", {
      method: "POST",
      jar: admin,
      json: { categoryId: "00000000-0000-4000-8000-000000000000", slug: "test", title: "Test" },
    });
    expect(res.status, res.body).toBe(400);
    expect(res.json<Refusal>().errors?.categoryId).toBeTruthy();
  });

  it("does not delete a help category together with its articles", async () => {
    const category = await request("/api/platform/documentation/categories", {
      method: "POST",
      jar: admin,
      json: { slug: "erste-schritte-test", title: "Erste Schritte" },
    });
    expect(category.status, category.body).toBe(201);
    const id = category.json<{ id: string }>().id;
    const article = await request("/api/platform/documentation/articles", {
      method: "POST",
      jar: admin,
      json: { categoryId: id, slug: "anmelden-test", title: "Anmelden" },
    });
    expect(article.status, article.body).toBe(201);

    const refused = await request(`/api/platform/documentation/categories/${id}`, { method: "DELETE", jar: admin });
    expect(refused.status, refused.body).toBe(409);
    expect(refused.json<Refusal>().code).toBe("DOC_CATEGORY_HAS_ARTICLES");

    const twice = await request("/api/platform/documentation/categories", {
      method: "POST",
      jar: admin,
      json: { slug: "erste-schritte-test", title: "Noch einmal" },
    });
    expect(twice.status, twice.body).toBe(409);
    expect(twice.json<Refusal>().code).toBe("SLUG_TAKEN");
  });

  it("refuses a status outside the list", async () => {
    const res = await request(`/api/platform/restaurants/${world.a2.restaurant.id}/status`, {
      method: "PATCH",
      jar: admin,
      json: { status: "bogus" },
    });
    expect(res.status, res.body).toBe(400);
    expect(res.json<Refusal>().errors?.status).toBeTruthy();
  });
});
