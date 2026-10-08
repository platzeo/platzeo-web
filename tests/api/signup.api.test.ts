import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { PLAN_IDS, TRIAL_DAYS } from "@/lib/billing/plans";
import { login, sessionOf, tryLogin } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { TEST_ORIGIN, uniqueEmail, uniqueSlug } from "../helpers/env";
import { auditOf } from "../helpers/events";
import { createPlatformAdmin } from "../helpers/fixtures";
import { request, requestUrl, tenantRequest } from "../helpers/http";
import { clearInbox, mailLink, toTestUrl, waitForMail, type Mail } from "../helpers/mailpit";

const PASSWORD = "Sicheres-Passwort-2026";

function signupBody(overrides: Record<string, unknown> = {}) {
  return {
    firstName: "Maria",
    lastName: "Müller",
    email: uniqueEmail("signup"),
    restaurantName: "Bella Italia Mitte",
    slug: uniqueSlug("bella"),
    city: "Berlin",
    confirmationMode: "instant",
    slotIntervalMinutes: 30,
    maxPartySize: 8,
    ...overrides,
  };
}

/** Sign up, read the invite mail and set the password. */
async function signUpAndActivate(overrides: Record<string, unknown> = {}) {
  const body = signupBody(overrides);
  const res = await request("/api/signup", { json: body });
  expect(res.status, res.body).toBe(201);
  const mail = await waitForMail({ to: body.email as string, subject: "Konto aktivieren" });
  const token = new URL(mailLink(mail, "/invite?token=")).searchParams.get("token")!;
  const accept = await request("/api/auth/accept-invite", { json: { token, password: PASSWORD } });
  expect(accept.status, accept.body).toBe(200);
  return { body, token, mail, created: res.json<{ restaurantId: string; userId: string; slug: string }>() };
}

beforeAll(async () => {
  await resetDb();
  await clearInbox();
});

describe("signup to first login", () => {
  const body = signupBody();
  let created: { restaurantId: string; userId: string; slug: string };
  let invite: Mail;
  let token: string;

  it("creates the restaurant on a 14 day trial with its owner", async () => {
    const res = await request("/api/signup", { json: body });
    expect(res.status, res.body).toBe(201);
    created = res.json();
    expect(created.slug).toBe(body.slug);

    const [restaurant] = await db
      .select()
      .from(schema.restaurants)
      .where(eq(schema.restaurants.id, created.restaurantId));
    // The restaurant starts in setup with its booking page off (decision
    // B21); the trial lives on its organisation and ends at 23:59:59 Berlin
    // time on day 14.
    expect(restaurant).toMatchObject({
      name: body.restaurantName,
      status: "setup",
      bookingPageActive: false,
      plan: "starter",
    });
    const [org] = await db
      .select()
      .from(schema.organisations)
      .where(eq(schema.organisations.id, restaurant.orgId!));
    expect(org).toMatchObject({
      name: body.restaurantName,
      billingEmail: body.email,
      billingStatus: "trialing",
      billingExempt: false,
      plan: "starter",
    });
    const trialDays = (org.trialEndsAt!.getTime() - Date.now()) / 86_400_000;
    expect(trialDays).toBeGreaterThan(14);
    expect(trialDays).toBeLessThanOrEqual(15);
    const berlinTime = new Intl.DateTimeFormat("de-DE", {
      timeZone: "Europe/Berlin",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).format(org.trialEndsAt!);
    expect(berlinTime).toBe("23:59:59");

    const [user] = await db.select().from(schema.users).where(eq(schema.users.id, created.userId));
    // Whoever signs up owns the organisation (decision B18) and, by
    // membership, the first restaurant.
    expect(user).toMatchObject({ email: body.email, role: "org_owner", orgId: org.id });
    const memberships = await db
      .select()
      .from(schema.userRestaurants)
      .where(eq(schema.userRestaurants.userId, created.userId));
    expect(memberships).toMatchObject([{ restaurantId: created.restaurantId, role: "restaurant_owner" }]);
  });

  it("sends an invite mail with a link to set the password", async () => {
    invite = await waitForMail({ to: body.email, subject: "Konto aktivieren" });
    const link = mailLink(invite, "/invite?token=");
    expect(toTestUrl(link).startsWith(`${TEST_ORIGIN}/invite?token=`), link).toBe(true);
    token = new URL(link).searchParams.get("token")!;
    expect(token.length).toBeGreaterThan(20);
    expect(invite.html).toContain("Maria");
    // It is a registration, not an invitation (S2AC-3).
    expect(invite.subject).toBe("Ihre Registrierung bei platzeo – Konto aktivieren");
    expect(invite.html).toContain("Registrierung bei platzeo");
    expect(invite.html).toContain("Bella Italia Mitte");
    expect(invite.html).not.toContain("Einladung");
  });

  it("does not allow a login before the password is set", async () => {
    for (const password of ["", "password", PASSWORD]) {
      expect((await tryLogin(body.email, password)).ok).toBe(false);
    }
  });

  it("shows the invite page and accepts the token", async () => {
    const page = await requestUrl(toTestUrl(mailLink(invite, "/invite?token=")));
    expect(page.status).toBe(200);
    const check = await request(`/api/auth/accept-invite?token=${encodeURIComponent(token)}`);
    // The first name for the greeting and nothing else about the account (ddcbe7f).
    expect(check.json()).toEqual({ valid: true, firstName: "Maria" });
  });

  it("rejects a password that is too short and keeps the token valid", async () => {
    const res = await request("/api/auth/accept-invite", { json: { token, password: "kurz" } });
    expect(res.status).toBe(400);
    const check = await request(`/api/auth/accept-invite?token=${encodeURIComponent(token)}`);
    expect(check.json()).toMatchObject({ valid: true });
  });

  it("sets the password, after which the owner can log in and reach the dashboard", async () => {
    const accept = await request("/api/auth/accept-invite", { json: { token, password: PASSWORD } });
    expect(accept.status, accept.body).toBe(200);

    const jar = await login(body.email, PASSWORD);
    expect(await sessionOf(jar)).toMatchObject({
      id: created.userId,
      email: body.email,
      role: "org_owner",
      restaurantId: created.restaurantId,
    });

    const dashboard = await request("/admin/dashboard", { jar });
    expect(dashboard.status).toBe(200);
    expect(dashboard.headers["content-type"]).toContain("text/html");

    const api = await request("/api/admin/restaurant", { jar });
    expect(api.status).toBe(200);
    expect(api.json<{ slug: string }>().slug).toBe(body.slug);
  });

  it("the invite link works only once", async () => {
    const again = await request("/api/auth/accept-invite", { json: { token, password: "Anderes-Passwort-1" } });
    expect(again.status).toBe(400);
    const check = await request(`/api/auth/accept-invite?token=${encodeURIComponent(token)}`);
    expect(check.json()).toMatchObject({ valid: false });
    expect((await tryLogin(body.email, "Anderes-Passwort-1")).ok).toBe(false);
  });

  it("rejects a wrong password", async () => {
    expect((await tryLogin(body.email, "Falsches-Passwort-1")).ok).toBe(false);
  });

  const availability = () => {
    const now = new Date();
    return tenantRequest(
      body.slug,
      `/api/booking/${body.slug}/availability?year=${now.getUTCFullYear()}&month=${now.getUTCMonth() + 1}&partySize=2`,
    );
  };

  it("serves the new restaurant's page on its own host, without a calendar yet", async () => {
    const res = await tenantRequest(body.slug, "/");
    expect(res.status).toBe(200);
    expect(res.body).toContain(body.restaurantName);
    expect((await availability()).json()).toMatchObject({ availableDays: [], bookingOpen: false });
  });

  it("lists the three first steps and refuses to go live before hours and a table exist", async () => {
    const jar = await login(body.email, PASSWORD);
    const state = await request("/api/admin/setup", { jar });
    expect(state.json()).toMatchObject({
      status: "setup",
      hasHours: false,
      hasTables: false,
      bookingPageActive: false,
      complete: false,
      steps: [
        { id: "hours", done: false },
        { id: "tables", done: false },
        { id: "bookingPage", done: false },
      ],
    });

    // The switch of the booking-page editor follows the same rule as the guide.
    for (const res of [
      await request("/api/admin/restaurant", { method: "PUT", jar, json: { bookingPageActive: true } }),
      await request("/api/admin/setup", { method: "POST", jar, json: { bookingPageActive: true } }),
    ]) {
      expect(res.status, res.body).toBe(409);
      expect(res.json()).toMatchObject({ code: "SETUP_INCOMPLETE", missing: ["hours", "tables"] });
      expect(res.json<{ error: string }>().error).toContain("Öffnungszeiten und mindestens ein Tisch");
    }

    await db.insert(schema.shifts).values({
      restaurantId: created.restaurantId,
      dayOfWeek: 4,
      name: "Abend",
      startTime: "17:00",
      endTime: "22:00",
    });
    const oneLeft = await request("/api/admin/restaurant", { method: "PUT", jar, json: { bookingPageActive: true } });
    expect(oneLeft.status, oneLeft.body).toBe(409);
    expect(oneLeft.json()).toMatchObject({ code: "SETUP_INCOMPLETE", missing: ["tables"] });
    expect(oneLeft.json<{ errors: Record<string, string> }>().errors.bookingPageActive).toContain("fehlt noch: mindestens ein Tisch");

    // Other settings are saved as before while the page is off.
    const other = await request("/api/admin/restaurant", { method: "PUT", jar, json: { maxPartySize: 10 } });
    expect(other.status, other.body).toBe(200);
    const [still] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.id, created.restaurantId));
    expect(still).toMatchObject({ status: "setup", bookingPageActive: false, maxPartySize: 10 });
  });

  it("goes live from the booking-page editor once both exist, and ends the setup status", async () => {
    const jar = await login(body.email, PASSWORD);
    await db.insert(schema.tables).values({ restaurantId: created.restaurantId, name: "T1", minCapacity: 1, maxCapacity: 4 });

    const live = await request("/api/admin/restaurant", { method: "PUT", jar, json: { bookingPageActive: true } });
    expect(live.status, live.body).toBe(200);
    const [row] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.id, created.restaurantId));
    expect(row).toMatchObject({ status: "active", bookingPageActive: true });
    expect(await auditOf(created.restaurantId, "restaurant.setup.completed")).toHaveLength(1);
    expect((await request("/api/admin/setup", { jar })).json()).toMatchObject({ complete: true, steps: null });

    // Guests get free times now.
    expect((await availability()).json<{ availableDays: unknown[] }>().availableDays.length).toBeGreaterThan(0);

    // Off and on again is an ordinary switch afterwards: no second entry.
    expect((await request("/api/admin/restaurant", { method: "PUT", jar, json: { bookingPageActive: false } })).status).toBe(200);
    expect((await request("/api/admin/restaurant", { method: "PUT", jar, json: { bookingPageActive: true } })).status).toBe(200);
    expect(await auditOf(created.restaurantId, "restaurant.setup.completed")).toHaveLength(1);
  });
});

// The pricing page sends visitors to /signup?plan=<id>, and the form passes
// the plan on. It is only noted: every plan starts with the same trial.
describe("a new activation link (S2AC-3)", () => {
  it("says that the link is new and names the restaurant, and the old link stops working", async () => {
    const body = signupBody({ restaurantName: "Trattoria Nuova" });
    const res = await request("/api/signup", { json: body });
    expect(res.status, res.body).toBe(201);
    const first = await waitForMail({ to: body.email, subject: "Konto aktivieren" });
    const oldToken = new URL(mailLink(first, "/invite?token=")).searchParams.get("token")!;

    const admin = await createPlatformAdmin();
    const jar = await login(admin.email, admin.password);
    const userId = res.json<{ userId: string }>().userId;
    const again = await request(`/api/platform/users/${userId}/resend-invite`, { method: "POST", jar, json: {} });
    expect(again.status, again.body).toBe(200);

    const mail = await waitForMail({ to: body.email, subject: "Ihr neuer Aktivierungslink für platzeo" });
    expect(mail.html).toContain("ein neuer Link");
    expect(mail.html).toContain("Trattoria Nuova");
    expect(mail.html).not.toContain("Einladung");
    const token = new URL(mailLink(mail, "/invite?token=")).searchParams.get("token")!;
    expect(token).not.toBe(oldToken);
    expect((await request("/api/auth/accept-invite", { json: { token: oldToken, password: PASSWORD } })).status).not.toBe(200);
    expect((await request("/api/auth/accept-invite", { json: { token, password: PASSWORD } })).status).toBe(200);
  });
});

describe("signup with a plan from the pricing page", () => {
  async function organisationOf(restaurantId: string) {
    const [restaurant] = await db
      .select()
      .from(schema.restaurants)
      .where(eq(schema.restaurants.id, restaurantId));
    const [org] = await db
      .select()
      .from(schema.organisations)
      .where(eq(schema.organisations.id, restaurant.orgId!));
    return { restaurant, org };
  }

  it.each(PLAN_IDS)("stores the plan %s on the organisation and starts the same trial", async (plan) => {
    const res = await request("/api/signup", { json: signupBody({ plan }) });
    expect(res.status, res.body).toBe(201);
    const { restaurant, org } = await organisationOf(res.json<{ restaurantId: string }>().restaurantId);
    expect(org).toMatchObject({
      plan,
      billingStatus: "trialing",
      billingExempt: false,
      stripeSubscriptionId: null,
    });
    expect(restaurant.plan).toBe(plan);
    const trialDays = (org.trialEndsAt!.getTime() - Date.now()) / 86_400_000;
    expect(trialDays).toBeGreaterThan(TRIAL_DAYS);
    expect(trialDays).toBeLessThanOrEqual(TRIAL_DAYS + 1);
  });

  it("starts as Starter when no plan is sent", async () => {
    const res = await request("/api/signup", { json: signupBody() });
    expect(res.status, res.body).toBe(201);
    const { restaurant, org } = await organisationOf(res.json<{ restaurantId: string }>().restaurantId);
    expect(org.plan).toBe("starter");
    expect(restaurant.plan).toBe("starter");
  });

  it.each([["a name that is no plan", "gold"], ["the display name instead of the id", "Max"], ["a number", 2], ["null", null]])(
    "refuses %s, names the field and creates nothing",
    async (_label, plan) => {
      const body = signupBody({ plan });
      const res = await request("/api/signup", { json: body });
      expect(res.status).toBe(400);
      expect(res.json<{ errors: Record<string, string> }>().errors).toEqual({ plan: "Unbekannter Tarif" });
      expect(await db.select().from(schema.users).where(eq(schema.users.email, body.email))).toEqual([]);
      expect(await db.select().from(schema.restaurants).where(eq(schema.restaurants.slug, body.slug))).toEqual([]);
    },
  );

  it("answers a known address the same way when a plan is sent, and leaves its plan alone", async () => {
    const first = signupBody({ plan: "starter" });
    const created = await request("/api/signup", { json: first });
    expect(created.status).toBe(201);

    const again = await request("/api/signup", { json: signupBody({ email: first.email, plan: "kette" }) });
    expect(again.status).toBe(201);
    expect(Object.keys(again.json<object>()).sort()).toEqual(Object.keys(created.json<object>()).sort());
    const { org } = await organisationOf(created.json<{ restaurantId: string }>().restaurantId);
    expect(org.plan).toBe("starter");
  });
});

describe("signup validation", () => {
  it("refuses a slug that is taken, and does not reveal that an address has an account", async () => {
    const first = signupBody();
    const created = await request("/api/signup", { json: first });
    expect(created.status).toBe(201);

    // Same answer as for a new address; nothing is created, and the owner of
    // the address is told by mail.
    const again = signupBody({ email: first.email });
    const sameEmail = await request("/api/signup", { json: again });
    expect(sameEmail.status).toBe(201);
    expect(Object.keys(sameEmail.json<object>()).sort()).toEqual(Object.keys(created.json<object>()).sort());
    expect(await db.select().from(schema.users).where(eq(schema.users.email, first.email))).toHaveLength(1);
    expect(await db.select().from(schema.restaurants).where(eq(schema.restaurants.slug, again.slug))).toEqual([]);
    const known = await waitForMail({ to: first.email, subject: "Sie haben bereits ein platzeo-Konto" });
    // V2A-207: the text part read "Hier setzen Sie es zurück.: http://…".
    expect(known.text).toMatch(/Passwort vergessen\? Neues Passwort festlegen: http\S+\/forgot-password\S*\s/);
    expect(known.text).not.toMatch(/\.: http/);

    const sameSlug = await request("/api/signup", { json: signupBody({ slug: first.slug }) });
    expect(sameSlug.status).toBe(409);
    expect(sameSlug.json()).toMatchObject({ error: "slug_taken" });
  });

  it("names the invalid fields", async () => {
    const res = await request("/api/signup", {
      json: { firstName: "", lastName: "Müller", email: "keine-adresse", restaurantName: "", slug: "Mit Leerzeichen" },
    });
    expect(res.status).toBe(400);
    expect(Object.keys(res.json<{ errors: Record<string, string> }>().errors).sort()).toEqual([
      "email", "firstName", "restaurantName", "slug",
    ]);
  });

  it("answers 400 to a body that is not JSON", async () => {
    const res = await request("/api/signup", { method: "POST", body: "{nope", headers: { "content-type": "application/json" } });
    expect(res.status).toBe(400);
  });

  it("creates nothing when validation fails", async () => {
    const email = uniqueEmail("invalid");
    await request("/api/signup", { json: signupBody({ email, slug: "UPPER" }) });
    const users = await db.select().from(schema.users).where(eq(schema.users.email, email));
    expect(users).toEqual([]);
  });

  // The login looks accounts up by the lower-cased address, signup stores
  // the address as typed. Someone who signs up as Maria@… can never log in.
  it("an owner who signed up with capitals in the address can log in (TT-008)", async () => {
    const email = uniqueEmail("Maria.Gross");
    expect(email).not.toBe(email.toLowerCase());
    await signUpAndActivate({ email });
    expect((await tryLogin(email, PASSWORD)).ok).toBe(true);
  });

  // "preise", "admin", "api" … are reserved in proxy.ts and always answer
  // 404 as a tenant host, so a restaurant with such a slug has no booking page.
  it("refuses a slug that is reserved for the main site (TT-009)", async () => {
    const res = await request("/api/signup", { json: signupBody({ slug: "preise" }) });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  // Signup is open to the internet, creates rows and sends mail, and has no
  // rate limit, unlike login, booking and the guest account routes.
  it("limits how many accounts one address can create (TT-010)", async () => {
    const ip = "203.0.113.77";
    const statuses: number[] = [];
    for (let i = 0; i < 15; i++) {
      statuses.push((await request("/api/signup", { json: signupBody(), ip })).status);
    }
    expect(statuses).toContain(429);
  }, 120_000);
});
