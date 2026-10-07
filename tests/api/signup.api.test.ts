import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { login, sessionOf, tryLogin } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { TEST_ORIGIN, uniqueEmail, uniqueSlug } from "../helpers/env";
import { request, requestUrl, tenantRequest } from "../helpers/http";
import { knownBug } from "../helpers/known-bug";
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
    expect(restaurant).toMatchObject({ name: body.restaurantName, status: "trial", plan: "starter" });
    const trialDays = (restaurant.trialEndsAt!.getTime() - Date.now()) / 86_400_000;
    expect(trialDays).toBeGreaterThan(13.9);
    expect(trialDays).toBeLessThan(14.1);

    const [user] = await db.select().from(schema.users).where(eq(schema.users.id, created.userId));
    expect(user).toMatchObject({ email: body.email, role: "restaurant_owner" });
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
    expect(check.json()).toMatchObject({ valid: true, firstName: "Maria", lastName: "Müller" });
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
      role: "restaurant_owner",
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

  it("serves the new restaurant's booking page on its own host", async () => {
    const res = await tenantRequest(body.slug, "/");
    expect(res.status).toBe(200);
    expect(res.body).toContain(body.restaurantName);
  });
});

describe("signup validation", () => {
  it("refuses an address or a slug that is already taken", async () => {
    const first = signupBody();
    expect((await request("/api/signup", { json: first })).status).toBe(201);

    const sameEmail = await request("/api/signup", { json: signupBody({ email: first.email }) });
    expect(sameEmail.status).toBe(409);
    expect(sameEmail.json()).toMatchObject({ error: "email_taken" });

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
  knownBug("TT-008", "an owner who signed up with capitals in the address can log in", async () => {
    const email = uniqueEmail("Maria.Gross");
    expect(email).not.toBe(email.toLowerCase());
    await signUpAndActivate({ email });
    expect((await tryLogin(email, PASSWORD)).ok).toBe(true);
  });

  // "preise", "admin", "api" … are reserved in proxy.ts and always answer
  // 404 as a tenant host, so a restaurant with such a slug has no booking page.
  knownBug("TT-009", "refuses a slug that is reserved for the main site", async () => {
    const res = await request("/api/signup", { json: signupBody({ slug: "preise" }) });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  // Signup is open to the internet, creates rows and sends mail, and has no
  // rate limit, unlike login, booking and the guest account routes.
  knownBug("TT-010", "limits how many accounts one address can create per minute", async () => {
    const ip = "203.0.113.77";
    const statuses: number[] = [];
    for (let i = 0; i < 15; i++) {
      statuses.push((await request("/api/signup", { json: signupBody(), ip })).status);
    }
    expect(statuses).toContain(429);
  }, 120_000);
});
