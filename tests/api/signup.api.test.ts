import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { PLAN_IDS, TRIAL_DAYS } from "@/lib/billing/plans";
import { addDaysStr, dateStrInTz, todayStr } from "@/lib/dates";
import { login, sessionOf, tryLogin, tryProviderLogin } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { TEST_ORIGIN, uniqueEmail, uniqueSlug } from "../helpers/env";
import { auditOf } from "../helpers/events";
import { request, tenantRequest } from "../helpers/http";
import { clearInbox, mailLink, toTestUrl, waitForMail, type Mail } from "../helpers/mailpit";
import { giveImpressum } from "../helpers/impressum";

const PASSWORD = "Sicheres-Passwort-2026";

function signupBody(overrides: Record<string, unknown> = {}) {
  return {
    firstName: "Maria",
    lastName: "Müller",
    email: uniqueEmail("signup"),
    password: PASSWORD,
    restaurantName: "Bella Italia Mitte",
    slug: uniqueSlug("bella"),
    city: "Berlin",
    ...overrides,
  };
}

type Created = { restaurantId: string; userId: string; slug: string; ticket: string };

beforeAll(async () => {
  await resetDb();
  await clearInbox();
});

describe("signup to a live booking page", () => {
  const body = signupBody();
  let created: Created;
  let verify: Mail;

  it("creates the restaurant on a 14 day trial with its owner, the address not yet confirmed", async () => {
    const res = await request("/api/signup", { json: body });
    expect(res.status, res.body).toBe(201);
    created = res.json();
    expect(created.slug).toBe(body.slug);
    expect(typeof created.ticket).toBe("string");

    const [restaurant] = await db
      .select()
      .from(schema.restaurants)
      .where(eq(schema.restaurants.id, created.restaurantId));
    // The restaurant starts in setup with its booking page off (decision
    // B21); the trial lives on its organisation and ends at 23:59:59 Berlin
    // time on day 14. Booking settings start with their defaults.
    expect(restaurant).toMatchObject({
      name: body.restaurantName,
      status: "setup",
      bookingPageActive: false,
      confirmationMode: "instant",
      slotIntervalMinutes: 30,
      maxPartySize: 8,
    });
    // The plan lives on the organisation only (W-101, migration 0071).
    expect(restaurant).not.toHaveProperty("plan");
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
    // Day 14 counted in Berlin calendar days: a clock change in between
    // makes the trial an hour longer or shorter than 14 x 24 hours.
    expect(dateStrInTz(org.trialEndsAt!, "Europe/Berlin")).toBe(addDaysStr(todayStr(), 14));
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
    expect(user).toMatchObject({ email: body.email, role: "org_owner", orgId: org.id, emailVerifiedAt: null });
    const memberships = await db
      .select()
      .from(schema.userRestaurants)
      .where(eq(schema.userRestaurants.userId, created.userId));
    expect(memberships).toMatchObject([{ restaurantId: created.restaurantId, role: "restaurant_owner" }]);
  });

  it("the ticket in the answer signs the owner in, once", async () => {
    const first = await tryProviderLogin("ticket", { ticket: created.ticket });
    expect(first.user).toMatchObject({ id: created.userId, email: body.email, role: "org_owner" });
    expect((await tryProviderLogin("ticket", { ticket: created.ticket })).ok).toBe(false);
    expect((await tryProviderLogin("ticket", { ticket: "nicht-das-richtige-ticket-0123456789" })).ok).toBe(false);
  });

  it("the password works at once, and the owner reaches the dashboard", async () => {
    const jar = await login(body.email, PASSWORD);
    expect(await sessionOf(jar)).toMatchObject({
      id: created.userId,
      email: body.email,
      role: "org_owner",
      restaurantId: created.restaurantId,
    });
    const dashboard = await request("/admin/dashboard", { jar });
    expect(dashboard.status).toBe(200);
    expect(dashboard.body).toContain("Bitte bestätigen Sie Ihre E-Mail-Adresse");

    const api = await request("/api/admin/restaurant", { jar });
    expect(api.status).toBe(200);
    expect(api.json<{ slug: string }>().slug).toBe(body.slug);
    expect((await tryLogin(body.email, "Falsches-Passwort-1")).ok).toBe(false);
  });

  it("sends a mail with a link that confirms the address", async () => {
    verify = await waitForMail({ to: body.email, subject: "Bitte bestätigen Sie Ihre E-Mail-Adresse" });
    const link = mailLink(verify, "/invite/verify?token=");
    expect(toTestUrl(link).startsWith(`${TEST_ORIGIN}/invite/verify?token=`), link).toBe(true);
    expect(verify.html).toContain("Maria");
    expect(verify.html).toContain("Bella Italia Mitte");
    expect(verify.html).toContain("sieben Tagen");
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
      emailVerified: false,
      steps: [
        { id: "hours", done: false },
        { id: "tables", done: false },
        { id: "imprint", done: false }, // M-015: an Impressum is a step
        { id: "bookingPage", done: false },
      ],
    });

    // The switch of the booking-page editor follows the same rule as the guide.
    for (const res of [
      await request("/api/admin/restaurant", { method: "PUT", jar, json: { bookingPageActive: true } }),
      await request("/api/admin/setup", { method: "POST", jar, json: { bookingPageActive: true } }),
    ]) {
      expect(res.status, res.body).toBe(409);
      expect(res.json()).toMatchObject({ code: "SETUP_INCOMPLETE", missing: ["hours", "tables", "imprint"] });
      expect(res.json<{ error: string }>().error).toContain("Öffnungszeiten, mindestens ein Tisch und ein Impressum");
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
    expect(oneLeft.json()).toMatchObject({ code: "SETUP_INCOMPLETE", missing: ["tables", "imprint"] });
    expect(oneLeft.json<{ errors: Record<string, string> }>().errors.bookingPageActive).toContain("fehlen noch: mindestens ein Tisch und ein Impressum");

    // Other settings are saved as before while the page is off.
    const other = await request("/api/admin/restaurant", { method: "PUT", jar, json: { maxPartySize: 10 } });
    expect(other.status, other.body).toBe(200);
    const [still] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.id, created.restaurantId));
    expect(still).toMatchObject({ status: "setup", bookingPageActive: false, maxPartySize: 10 });
  });

  it("refuses to go live while the address is not confirmed", async () => {
    const jar = await login(body.email, PASSWORD);
    await db.insert(schema.tables).values({ restaurantId: created.restaurantId, name: "T1", minCapacity: 1, maxCapacity: 4 });
    await giveImpressum(created.restaurantId);

    for (const res of [
      await request("/api/admin/restaurant", { method: "PUT", jar, json: { bookingPageActive: true } }),
      await request("/api/admin/setup", { method: "POST", jar, json: { bookingPageActive: true } }),
    ]) {
      expect(res.status, res.body).toBe(409);
      expect(res.json()).toMatchObject({ code: "EMAIL_UNVERIFIED" });
    }
    const [row] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.id, created.restaurantId));
    expect(row).toMatchObject({ status: "setup", bookingPageActive: false });
  });

  it("confirms the address with the link from the mail, once", async () => {
    const token = new URL(mailLink(verify, "/invite/verify?token=")).searchParams.get("token");
    const page = await request(`/invite/verify?token=${encodeURIComponent(token!)}`);
    expect(page.status).toBe(200);

    expect((await request("/api/auth/verify-email", { json: { token } })).status).toBe(200);
    const [user] = await db.select().from(schema.users).where(eq(schema.users.id, created.userId));
    expect(user.emailVerifiedAt).not.toBeNull();
    const again = await request("/api/auth/verify-email", { json: { token } });
    expect(again.status).toBe(400);
    expect(again.json()).toMatchObject({ code: "INVALID_LINK" });

    const jar = await login(body.email, PASSWORD);
    expect((await request("/admin/dashboard", { jar })).body).not.toContain("Bitte bestätigen Sie Ihre E-Mail-Adresse");
    // Nothing to send again any more.
    const resend = await request("/api/auth/verify-email", { jar, json: {} });
    expect(resend.status).toBe(409);
    expect(resend.json()).toMatchObject({ code: "ALREADY_VERIFIED" });
  });

  it("goes live from the booking-page editor once all is there, and ends the setup status", async () => {
    const jar = await login(body.email, PASSWORD);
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

describe("the confirmation mail can be sent again from the admin", () => {
  it("replaces the earlier link, at most three times an hour", async () => {
    const body = signupBody();
    expect((await request("/api/signup", { json: body })).status).toBe(201);
    const first = await waitForMail({ to: body.email, subject: "Bitte bestätigen Sie Ihre E-Mail-Adresse" });
    const oldToken = new URL(mailLink(first, "/invite/verify?token=")).searchParams.get("token");

    const jar = await login(body.email, PASSWORD);
    await clearInbox(body.email);
    expect((await request("/api/auth/verify-email", { jar, json: {} })).status).toBe(200);
    const second = await waitForMail({ to: body.email, subject: "Bitte bestätigen Sie Ihre E-Mail-Adresse" });
    const newToken = new URL(mailLink(second, "/invite/verify?token=")).searchParams.get("token");
    expect(newToken).not.toBe(oldToken);
    expect((await request("/api/auth/verify-email", { json: { token: oldToken } })).status).toBe(400);

    expect((await request("/api/auth/verify-email", { jar, json: {} })).status).toBe(200);
    expect((await request("/api/auth/verify-email", { jar, json: {} })).status).toBe(200);
    expect((await request("/api/auth/verify-email", { jar, json: {} })).status).toBe(429);
  });
});

// The pricing page sends visitors to /signup?plan=<id>, and the form passes
// the plan on. It is only noted: every plan starts with the same trial.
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
    const { org } = await organisationOf(res.json<{ restaurantId: string }>().restaurantId);
    expect(org).toMatchObject({
      plan,
      billingStatus: "trialing",
      billingExempt: false,
      stripeSubscriptionId: null,
    });
    expect(dateStrInTz(org.trialEndsAt!, "Europe/Berlin")).toBe(addDaysStr(todayStr(), TRIAL_DAYS));
  });

  it("starts as Starter when no plan is sent", async () => {
    const res = await request("/api/signup", { json: signupBody() });
    expect(res.status, res.body).toBe(201);
    const { org } = await organisationOf(res.json<{ restaurantId: string }>().restaurantId);
    expect(org.plan).toBe("starter");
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

  it("refuses a known address when a plan is sent, and leaves its plan alone", async () => {
    const first = signupBody({ plan: "starter" });
    const created = await request("/api/signup", { json: first });
    expect(created.status).toBe(201);

    const again = await request("/api/signup", { json: signupBody({ email: first.email, plan: "kette" }) });
    expect(again.status).toBe(409);
    const { org } = await organisationOf(created.json<{ restaurantId: string }>().restaurantId);
    expect(org.plan).toBe("starter");
  });
});

describe("signup validation", () => {
  it("refuses an address that has an account and a slug that is taken, and creates nothing", async () => {
    const first = signupBody();
    const created = await request("/api/signup", { json: first });
    expect(created.status).toBe(201);

    // The new account signs in at once, so a known address cannot get the
    // answer of a new one: it is refused at its field, with no mail.
    const again = signupBody({ email: first.email, password: "Anderes-Passwort-1" });
    const sameEmail = await request("/api/signup", { json: again });
    expect(sameEmail.status).toBe(409);
    expect(sameEmail.json()).toMatchObject({ error: "email_taken", errors: { email: expect.any(String) } });
    expect(sameEmail.json<object>()).not.toHaveProperty("ticket");
    expect(await db.select().from(schema.users).where(eq(schema.users.email, first.email))).toHaveLength(1);
    expect(await db.select().from(schema.restaurants).where(eq(schema.restaurants.slug, again.slug))).toEqual([]);
    expect((await tryLogin(first.email, "Anderes-Passwort-1")).ok).toBe(false);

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

  it("asks for a password of at least eight characters", async () => {
    for (const password of [undefined, "kurz"]) {
      const body = signupBody({ password });
      const res = await request("/api/signup", { json: body });
      expect(res.status, String(password)).toBe(400);
      expect(Object.keys(res.json<{ errors: Record<string, string> }>().errors)).toEqual(["password"]);
      expect(await db.select().from(schema.users).where(eq(schema.users.email, body.email))).toEqual([]);
    }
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
    expect((await request("/api/signup", { json: signupBody({ email }) })).status).toBe(201);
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
