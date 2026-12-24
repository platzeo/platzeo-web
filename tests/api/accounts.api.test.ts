/**
 * Accounts and sessions, second hardening pass:
 *
 *  - "Abmelden" in the admin ends that browser's session on the server;
 *  - a staff-app device ends its own session (R1-06) and may repeat a login
 *    exchange whose answer was lost (R1-08);
 *  - a used, missing or broken activation link says what to do next;
 *  - a login refused by the rate limit says so;
 *  - one CSRF cookie and one session cookie per answer (seed 6);
 *  - invite and reset links only work where they belong (seed 7);
 *  - guests can reset their password (seed 9);
 *  - junk bodies get a 4xx, never a 500 (api-auth 50).
 */
import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { and, eq, isNull } from "drizzle-orm";
import { decode, encode } from "next-auth/jwt";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { testServerEnv } from "../../scripts/test-env.mjs";
import { db, resetDb, schema } from "../helpers/db";
import { TEST_ORIGIN, uniqueEmail } from "../helpers/env";
import { createOwnedRestaurant, createUser, type OwnedRestaurant, type TestUser } from "../helpers/fixtures";
import { CookieJar, randomIp, request, type TestResponse } from "../helpers/http";
import { mailLink, mailsTo, waitForMail } from "../helpers/mailpit";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const SESSION_COOKIE = /session-token$/;
const GUEST_COOKIE = "platzeo_guest_session";

let home: OwnedRestaurant;
let host: TestUser;

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant();
  host = await createUser({ role: "host", restaurantId: home.restaurant.id });
});

/** The login page's flow, with a client address the test chooses. */
async function signIn(email: string, password: string, ip = randomIp()) {
  const jar = new CookieJar();
  const csrf = await request("/api/auth/csrf", { jar, ip });
  const csrfToken = csrf.json<{ csrfToken: string }>().csrfToken;
  const res = await request("/api/auth/callback/credentials", {
    jar,
    ip,
    form: { csrfToken, email, password, callbackUrl: `${TEST_ORIGIN}/admin/dashboard` },
    headers: { origin: TEST_ORIGIN },
  });
  return { jar, res, csrfToken, signedIn: jar.find(SESSION_COOKIE) !== undefined };
}

function copyOf(jar: CookieJar): CookieJar {
  const copy = new CookieJar();
  for (const name of jar.names()) copy.set(name, jar.get(name)!);
  return copy;
}

// ── Abmelden in the admin ───────────────────────────────────────────

describe("logging out of the admin", () => {
  it("ends that session on the server and leaves the person's other browser alone", async () => {
    const person = await createUser({ role: "host", restaurantId: home.restaurant.id });
    const a = await signIn(person.email, person.password);
    const b = await signIn(person.email, person.password);
    expect(a.signedIn && b.signedIn).toBe(true);

    const copied = copyOf(a.jar);
    expect((await request("/api/admin/dashboard", { jar: copied })).status).toBe(200);

    const out = await request("/api/auth/signout", {
      jar: a.jar,
      form: { csrfToken: a.csrfToken, callbackUrl: `${TEST_ORIGIN}/login` },
      headers: { origin: TEST_ORIGIN },
    });
    expect(out.status).toBe(302);
    expect(a.jar.find(SESSION_COOKIE)).toBeUndefined();

    // The copy of the cookie is worth nothing any more: API, session and page.
    expect((await request("/api/admin/dashboard", { jar: copyOf(copied) })).status).toBe(401);
    const session = await request("/api/auth/session", { jar: copyOf(copied) });
    expect(session.body.trim()).toBe("null");
    const page = await request("/admin/dashboard", { jar: copyOf(copied) });
    expect(page.status).toBe(307);
    expect(page.location).toMatch(/\/login$/);

    // The other browser of the same person is still signed in.
    expect((await request("/api/admin/dashboard", { jar: b.jar })).status).toBe(200);

    const revoked = await db
      .select()
      .from(schema.revokedSessions)
      .where(eq(schema.revokedSessions.userId, person.user.id));
    expect(revoked).toHaveLength(1);
    expect(revoked[0].expiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
  });

  describe("a session from before sessions had an id", () => {
    const secret = String(testServerEnv().AUTH_SECRET);

    /** A session cookie as the server issued it before this change: no `sid`. */
    async function oldSession(person: TestUser, cookieName: string): Promise<CookieJar> {
      const value = await encode({
        secret,
        salt: cookieName,
        maxAge: 30 * 24 * 60 * 60,
        token: {
          sub: person.user.id,
          email: person.email,
          id: person.user.id,
          role: person.user.role,
          firstName: person.user.firstName,
          lastName: person.user.lastName,
          restaurantId: home.restaurant.id,
          sessionVersion: person.user.sessionVersion,
          freshUntil: Date.now() + 300_000,
        },
      });
      const jar = new CookieJar();
      jar.set(cookieName, value);
      return jar;
    }

    it("keeps working and gets an id on the next page request", async () => {
      const person = await createUser({ role: "host", restaurantId: home.restaurant.id });
      const cookieName = (await signIn(person.email, person.password)).jar.find(SESSION_COOKIE)!.name;
      const old = await oldSession(person, cookieName);
      expect((await request("/api/admin/dashboard", { jar: copyOf(old) })).status).toBe(200);

      const page = await request("/admin/dashboard", { jar: old });
      expect(page.status).toBe(200);
      const stored = await decode({ secret, salt: cookieName, token: old.get(cookieName)! });
      expect(typeof stored?.sid).toBe("string");

      // From here on it is logged out like any other session.
      const csrf = await request("/api/auth/csrf", { jar: old });
      await request("/api/auth/signout", {
        jar: copyOf(old),
        form: { csrfToken: csrf.json<{ csrfToken: string }>().csrfToken, callbackUrl: `${TEST_ORIGIN}/login` },
        headers: { origin: TEST_ORIGIN },
      });
      expect((await request("/api/admin/dashboard", { jar: old })).status).toBe(401);
    });

    it("logged out before it got one, ends every session of the account", async () => {
      const person = await createUser({ role: "host", restaurantId: home.restaurant.id });
      const other = await signIn(person.email, person.password);
      const cookieName = other.jar.find(SESSION_COOKIE)!.name;
      const old = await oldSession(person, cookieName);
      const copied = copyOf(old);

      const csrf = await request("/api/auth/csrf", { jar: old });
      const out = await request("/api/auth/signout", {
        jar: old,
        form: { csrfToken: csrf.json<{ csrfToken: string }>().csrfToken, callbackUrl: `${TEST_ORIGIN}/login` },
        headers: { origin: TEST_ORIGIN },
      });
      expect(out.status).toBe(302);

      expect((await request("/api/admin/dashboard", { jar: copied })).status).toBe(401);
      expect((await request("/api/admin/dashboard", { jar: other.jar })).status).toBe(401);
      const [row] = await db.select().from(schema.users).where(eq(schema.users.id, person.user.id));
      expect(row.sessionVersion).toBe(person.user.sessionVersion + 1);
      // Signing in again works as usual.
      expect((await signIn(person.email, person.password)).signedIn).toBe(true);
    });
  });

  it("a session can not bring itself back through the session update call", async () => {
    const person = await createUser({ role: "host", restaurantId: home.restaurant.id });
    const a = await signIn(person.email, person.password);
    const copied = copyOf(a.jar);
    await request("/api/auth/signout", {
      jar: a.jar,
      form: { csrfToken: a.csrfToken, callbackUrl: `${TEST_ORIGIN}/login` },
      headers: { origin: TEST_ORIGIN },
    });
    const csrf = await request("/api/auth/csrf", { jar: copied });
    const update = await request("/api/auth/session", {
      jar: copied,
      json: { csrfToken: csrf.json<{ csrfToken: string }>().csrfToken, data: { sid: "another" } },
      headers: { origin: TEST_ORIGIN },
    });
    expect(update.status).toBeLessThan(500);
    expect((await request("/api/admin/dashboard", { jar: copied })).status).toBe(401);
  });
});

// ── Staff app ───────────────────────────────────────────────────────

describe("staff app session", () => {
  let owner: CookieJar;

  beforeAll(async () => {
    owner = (await signIn(home.owner.email, home.owner.password)).jar;
  });

  async function pairingCode(): Promise<string> {
    const res = await request("/api/admin/staff-app/generate", { jar: owner, json: { userId: host.user.id } });
    expect(res.status, res.body).toBe(200);
    return res.json<{ token: string }>().token;
  }
  const fingerprint = () => `test-${randomBytes(12).toString("hex")}`;
  const exchange = (token: string, fp: string) =>
    request("/api/admin/staff-app/exchange", {
      json: { token, device: { fingerprint: fp, name: "Testtablet", platform: "android", appVersion: "1.0.0" } },
    });
  type Exchange = { sessionToken: string; expiresAt: string; device: { id: string }; permissions: string[] };
  async function liveSessions(fp: string): Promise<number> {
    const rows = await db
      .select({ id: schema.oauthTokens.id })
      .from(schema.oauthTokens)
      .innerJoin(schema.staffDevices, eq(schema.staffDevices.id, schema.oauthTokens.deviceId))
      .where(and(eq(schema.staffDevices.fingerprint, fp), isNull(schema.oauthTokens.revokedAt)));
    return rows.length;
  }

  it("the same device may repeat an exchange for a few minutes and gets the same session", async () => {
    const code = await pairingCode();
    const fp = fingerprint();
    const first = await exchange(code, fp);
    expect(first.status, first.body).toBe(200);
    const again = await exchange(code, fp);
    expect(again.status, again.body).toBe(200);
    expect(again.json<Exchange>()).toEqual(first.json<Exchange>());
    expect(await liveSessions(fp)).toBe(1);
    const session = await request("/api/admin/staff-app/session", { bearer: again.json<Exchange>().sessionToken });
    expect(session.status).toBe(200);

    // Somebody else who saw the code gets nothing, and creates nothing.
    const stranger = fingerprint();
    expect((await exchange(code, stranger)).status).toBe(401);
    expect(await liveSessions(stranger)).toBe(0);

    // After the window the device needs a new code as well.
    await db
      .update(schema.staffLoginTokens)
      .set({ usedAt: new Date(Date.now() - 6 * 60_000) })
      .where(eq(schema.staffLoginTokens.token, sha256(code)));
    expect((await exchange(code, fp)).status).toBe(401);
    expect(await liveSessions(fp)).toBe(1);
  });

  it("a repeat does not bring back a session that was ended in between", async () => {
    const code = await pairingCode();
    const fp = fingerprint();
    const first = await exchange(code, fp);
    const token = first.json<Exchange>().sessionToken;
    expect((await request("/api/admin/staff-app/session", { method: "DELETE", bearer: token })).status).toBe(200);
    expect((await exchange(code, fp)).status).toBe(401);
    expect(await liveSessions(fp)).toBe(0);
  });

  it("two exchanges of one code at the same moment create one session", async () => {
    for (let run = 0; run < 3; run++) {
      const code = await pairingCode();
      const fp = fingerprint();
      const [x, y] = await Promise.all([exchange(code, fp), exchange(code, fp)]);
      expect([x.status, y.status], `${x.body} | ${y.body}`).toEqual([200, 200]);
      expect(x.json<Exchange>().sessionToken).toBe(y.json<Exchange>().sessionToken);
      expect(await liveSessions(fp)).toBe(1);
    }
    // The loser waits four seconds for the winner's session, so all runs go at once.
    await Promise.all(
      Array.from({ length: 3 }, async () => {
        const code = await pairingCode();
        const fp1 = fingerprint();
        const fp2 = fingerprint();
        const [x, y] = await Promise.all([exchange(code, fp1), exchange(code, fp2)]);
        expect([x.status, y.status].sort()).toEqual([200, 401]);
        expect((await liveSessions(fp1)) + (await liveSessions(fp2))).toBe(1);
      }),
    );
  }, 60_000);

  it("an expired code that was never used stays refused", async () => {
    const code = await pairingCode();
    await db
      .update(schema.staffLoginTokens)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.staffLoginTokens.token, sha256(code)));
    expect((await exchange(code, fingerprint())).status).toBe(401);
  });

  it("counts exchanges per client address in the database", async () => {
    const ip = "198.51.100.61";
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const res = await request("/api/admin/staff-app/exchange", { ip, json: { token: "x".repeat(64), device: { fingerprint: "f" } } });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses[10]).toBe(429);
    const [row] = await db.select().from(schema.rateLimits).where(eq(schema.rateLimits.key, `staff-exchange:${ip}`));
    expect(row?.count).toBe(11);
  });

  it("a device ends its own session and nobody else's", async () => {
    const fpA = fingerprint();
    const fpB = fingerprint();
    const a = (await exchange(await pairingCode(), fpA)).json<Exchange>();
    const b = (await exchange(await pairingCode(), fpB)).json<Exchange>();

    const out = await request("/api/admin/staff-app/session", { method: "DELETE", bearer: a.sessionToken });
    expect(out.status, out.body).toBe(200);
    expect(out.json<{ ok: boolean }>().ok).toBe(true);

    const gone = await request("/api/admin/staff-app/session", { bearer: a.sessionToken });
    expect(gone.status).toBe(401);
    expect(gone.json<{ code: string }>().code).toBe("UNAUTHENTICATED");
    expect((await request("/api/admin/tables", { bearer: a.sessionToken })).status).toBe(401);

    // Asking again is not an error: the app may repeat the call.
    expect((await request("/api/admin/staff-app/session", { method: "DELETE", bearer: a.sessionToken })).status).toBe(200);

    // The other tablet of the same person keeps working, and the device row
    // stays, so the tablet can be paired again with its name and settings.
    expect((await request("/api/admin/staff-app/session", { bearer: b.sessionToken })).status).toBe(200);
    const [device] = await db.select().from(schema.staffDevices).where(eq(schema.staffDevices.id, a.device.id));
    expect(device).toBeDefined();

    const entries = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, a.device.id), eq(schema.auditLog.action, "device.sessions.revoked")));
    expect(entries).toHaveLength(1);
    expect(entries[0].actorKind).toBe("device");
    expect(entries[0].restaurantId).toBe(home.restaurant.id);
    expect(JSON.stringify(entries[0])).not.toContain(a.sessionToken);
  });

  it("only a staff-app token can do that", async () => {
    const none = await request("/api/admin/staff-app/session", { method: "DELETE" });
    expect(none.status).toBe(401);
    const browser = await request("/api/admin/staff-app/session", { method: "DELETE", jar: owner });
    expect(browser.status).toBe(401);
    const made = await request("/api/admin/staff-app/session", { method: "DELETE", bearer: "plz_staff_not-a-real-token" });
    expect(made.status).toBe(401);
    // The browser session is untouched by the attempt.
    expect((await request("/api/admin/dashboard", { jar: owner })).status).toBe(200);
  });
});

// ── Activation and reset links ──────────────────────────────────────

describe("activation and reset links", () => {
  async function token(userId: string, purpose: "invite" | "reset", options: { expired?: boolean } = {}) {
    const value = randomBytes(32).toString("hex");
    await db.insert(schema.passwordResetTokens).values({
      userId,
      token: sha256(value),
      purpose,
      expiresAt: new Date(Date.now() + (options.expired ? -3_600_000 : 3_600_000)),
    });
    return value;
  }
  type Check = { valid: boolean; state?: string; firstName?: string; lastName?: string; error?: string };
  const check = async (value: string) =>
    (await request(`/api/auth/accept-invite?token=${encodeURIComponent(value)}`)).json<Check>();
  const passwordHash = async (userId: string) =>
    (await db.select({ h: schema.users.passwordHash }).from(schema.users).where(eq(schema.users.id, userId)))[0].h;

  it("a fresh activation link greets by first name and nothing else", async () => {
    const person = await createUser({ role: "host", restaurantId: home.restaurant.id, firstName: "Ilse", lastName: "Geheim" });
    const answer = await check(await token(person.user.id, "invite"));
    expect(answer).toEqual({ valid: true, firstName: "Ilse" });
  });

  it("a used activation link says the account is active", async () => {
    const person = await createUser({ role: "host", restaurantId: home.restaurant.id });
    const invite = await token(person.user.id, "invite");
    const accept = await request("/api/auth/accept-invite", { json: { token: invite, password: "Erstes-Passwort-2026" } });
    expect(accept.status, accept.body).toBe(200);
    // For the login form, should the sign-in with the ticket fail (M-038).
    expect(accept.json<{ email: string }>().email).toBe(person.email.toLowerCase());
    expect((await signIn(person.email, "Erstes-Passwort-2026")).signedIn).toBe(true);

    const again = await check(invite);
    expect(again.valid).toBe(false);
    expect(again.state).toBe("active");
    expect(again.error).toContain("bereits aktiv");
    expect(JSON.stringify(again)).not.toContain(person.user.lastName);

    const second = await request("/api/auth/accept-invite", { json: { token: invite, password: "Zweites-Passwort-2026" } });
    expect(second.status).toBe(400);
    expect(second.json<Check>().state).toBe("active");
    expect((await signIn(person.email, "Erstes-Passwort-2026")).signedIn).toBe(true);
  });

  it("a link that a newer invitation replaced points to the newer mail", async () => {
    const person = await createUser({ role: "host", restaurantId: home.restaurant.id });
    const old = await token(person.user.id, "invite");
    await db
      .update(schema.passwordResetTokens)
      .set({ usedAt: new Date() })
      .where(eq(schema.passwordResetTokens.token, sha256(old)));
    await token(person.user.id, "invite");
    expect((await check(old)).state).toBe("replaced");
  });

  it("expired, unknown and missing links each get a way forward", async () => {
    const person = await createUser({ role: "host", restaurantId: home.restaurant.id });
    expect((await check(await token(person.user.id, "invite", { expired: true }))).state).toBe("expired");
    expect((await check("a".repeat(64))).state).toBe("invalid");
    expect((await check("abc")).state).toBe("invalid");
    const missing = await request("/api/auth/accept-invite");
    expect(missing.status).toBe(400);
    expect(missing.json<Check>().state).toBe("missing");
  });

  it("a reset link is not an activation link, and the other way round", async () => {
    const person = await createUser({ role: "host", restaurantId: home.restaurant.id, firstName: "Fenja", lastName: "Verborgen" });
    const before = await passwordHash(person.user.id);
    const reset = await token(person.user.id, "reset");
    const invite = await token(person.user.id, "invite");

    // The check of the activation page tells a reset link nothing.
    const peek = await request(`/api/auth/accept-invite?token=${reset}`);
    expect(peek.json<Check>()).toMatchObject({ valid: false, state: "invalid" });
    expect(peek.body).not.toContain("Fenja");
    expect(peek.body).not.toContain("Verborgen");

    const wrongA = await request("/api/auth/accept-invite", { json: { token: reset, password: "Neues-Passwort-2026" } });
    expect(wrongA.status).toBe(400);
    const wrongB = await request("/api/auth/reset-password", { json: { token: invite, password: "Neues-Passwort-2026" } });
    expect(wrongB.status).toBe(400);
    expect(await passwordHash(person.user.id)).toBe(before);

    // Each still works where it belongs.
    const ok = await request("/api/auth/reset-password", { json: { token: reset, password: "Neues-Passwort-2026" } });
    expect(ok.status, ok.body).toBe(200);
    expect(await passwordHash(person.user.id)).not.toBe(before);
    const actions = await db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entityId, person.user.id));
    expect(actions.map((a) => a.action)).toContain("auth.password_reset");
    expect(actions.map((a) => a.action)).not.toContain("auth.invite_accepted");
  });

  it("two requests with one activation link set one password", async () => {
    const person = await createUser({ role: "host", restaurantId: home.restaurant.id });
    const invite = await token(person.user.id, "invite");
    const [x, y] = await Promise.all([
      request("/api/auth/accept-invite", { json: { token: invite, password: "Passwort-Eins-2026" } }),
      request("/api/auth/accept-invite", { json: { token: invite, password: "Passwort-Zwei-2026" } }),
    ]);
    expect([x.status, y.status].sort()).toEqual([200, 400]);
    const winner = x.status === 200 ? "Passwort-Eins-2026" : "Passwort-Zwei-2026";
    expect((await signIn(person.email, winner)).signedIn).toBe(true);
  });
});

// ── Login throttle ──────────────────────────────────────────────────

describe("a login refused by the rate limit", () => {
  const codeOf = (res: TestResponse) => new URL(res.location ?? "", TEST_ORIGIN).searchParams.get("code");

  it("says so, with the waiting time, also when the password is right", async () => {
    const person = await createUser({ role: "host", restaurantId: home.restaurant.id });
    const ip = "198.51.100.23";
    for (let i = 0; i < 10; i++) {
      const wrong = await signIn(person.email, `falsch-${i}`, ip);
      expect(codeOf(wrong.res)).toBe("credentials");
    }
    const eleventh = await signIn(person.email, "falsch-10", ip);
    expect(codeOf(eleventh.res)).toMatch(/^rate_limited_\d+$/);
    const minutes = Number(codeOf(eleventh.res)!.split("_")[2]);
    expect(minutes).toBeGreaterThanOrEqual(1);
    expect(minutes).toBeLessThanOrEqual(15);

    const right = await signIn(person.email, person.password, ip);
    expect(right.signedIn).toBe(false);
    expect(codeOf(right.res)).toMatch(/^rate_limited_\d+$/);

    // The login form asks for JSON instead of a redirect and reads the same code.
    const jar = new CookieJar();
    const csrf = await request("/api/auth/csrf", { jar, ip });
    const form = await request("/api/auth/callback/credentials", {
      jar,
      ip,
      form: { csrfToken: csrf.json<{ csrfToken: string }>().csrfToken, email: person.email, password: person.password, callbackUrl: `${TEST_ORIGIN}/login` },
      headers: { origin: TEST_ORIGIN, "x-auth-return-redirect": "1" },
    });
    expect(new URL(form.json<{ url: string }>().url).searchParams.get("code")).toMatch(/^rate_limited_\d+$/);

    // From another address the person gets in.
    expect((await signIn(person.email, person.password, "198.51.100.24")).signedIn).toBe(true);
  }, 60_000);

  it("answers the same for an address without an account", async () => {
    const nobody = uniqueEmail("niemand");
    const ip = "198.51.100.25";
    let last: Awaited<ReturnType<typeof signIn>> | undefined;
    for (let i = 0; i < 11; i++) last = await signIn(nobody, "egal-12345", ip);
    expect(codeOf(last!.res)).toMatch(/^rate_limited_\d+$/);
  }, 60_000);
});

// ── Cookies of the login routes (seed 6) ────────────────────────────

describe("cookies of the login routes", () => {
  const named = (res: TestResponse, pattern: RegExp) => res.setCookies.filter((c) => pattern.test(c.split("=")[0]));

  it("a first request for the CSRF token sets one cookie, and it matches the body", async () => {
    const res = await request("/api/auth/csrf");
    const cookies = named(res, /csrf-token$/);
    expect(cookies).toHaveLength(1);
    const value = decodeURIComponent(cookies[0].split(";")[0].split("=").slice(1).join("="));
    expect(value.split("|")[0]).toBe(res.json<{ csrfToken: string }>().csrfToken);
  });

  it("a login answer carries one session cookie, also for a browser that held an ended session", async () => {
    const person = await createUser({ role: "host", restaurantId: home.restaurant.id });
    const first = await signIn(person.email, person.password);
    expect(named(first.res, SESSION_COOKIE)).toHaveLength(1);

    // The password changes elsewhere: this browser's session is over.
    await db
      .update(schema.users)
      .set({ sessionVersion: person.user.sessionVersion + 1 })
      .where(eq(schema.users.id, person.user.id));
    const stale = copyOf(first.jar);
    const session = await request("/api/auth/session", { jar: copyOf(stale) });
    expect(session.body.trim()).toBe("null");
    // The login page is shown, not a redirect into the admin.
    expect((await request("/login", { jar: copyOf(stale) })).status).toBe(200);

    const csrf = await request("/api/auth/csrf", { jar: stale });
    const again = await request("/api/auth/callback/credentials", {
      jar: stale,
      form: {
        csrfToken: csrf.json<{ csrfToken: string }>().csrfToken,
        email: person.email,
        password: person.password,
        callbackUrl: `${TEST_ORIGIN}/admin/dashboard`,
      },
      headers: { origin: TEST_ORIGIN },
    });
    expect(named(again, SESSION_COOKIE)).toHaveLength(1);
    expect((await request("/api/admin/dashboard", { jar: stale })).status).toBe(200);
  });

  it("a fresh session cookie is left alone, so a late answer cannot bring back the one from before a new password", async () => {
    const person = await createUser({ role: "host", restaurantId: home.restaurant.id });
    const { jar } = await signIn(person.email, person.password);
    const sessionCookies = async (path: string) => named(await request(path, { jar: copyOf(jar) }), SESSION_COOKIE);
    for (const path of ["/api/auth/session", "/admin/dashboard", "/api/admin/dashboard"]) {
      expect(await sessionCookies(path), path).toEqual([]);
    }

    // The account data in it is due: every way renews it, once.
    const { name, value } = jar.find(SESSION_COOKIE)!;
    const secret = String(testServerEnv().AUTH_SECRET);
    const token = await decode({ secret, salt: name, token: value });
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() - 6 * 60_000 });
    jar.set(name, await encode({ secret, salt: name, token: token!, maxAge: 30 * 24 * 60 * 60 }));
    vi.useRealTimers();
    for (const path of ["/api/auth/session", "/admin/dashboard", "/api/admin/dashboard"]) {
      expect(await sessionCookies(path), path).toHaveLength(1);
    }
  });
});

// ── Guest account: password reset (seed 9) ──────────────────────────

describe("guest password reset", () => {
  async function guestAccount(options: { password?: string | null; locale?: string; verified?: boolean } = {}) {
    const email = uniqueEmail("gast");
    const [account] = await db
      .insert(schema.guestAccounts)
      .values({
        email,
        firstName: "Rita",
        lastName: "Reset",
        locale: options.locale ?? "de",
        emailVerifiedAt: options.verified === false ? null : new Date(),
        passwordHash: options.password === null ? null : await bcrypt.hash(options.password ?? "altes-passwort-1", 4),
      })
      .returning();
    return { email, id: account.id };
  }
  const guestLogin = (email: string, password: string, jar?: CookieJar) =>
    request("/api/my/auth/login", { json: { email, password }, jar });
  const tokenOf = (link: string) => new URL(link).searchParams.get("token")!;

  it("sends a link, sets the new password, signs in and ends the other sessions", async () => {
    const guest = await guestAccount();
    const elsewhere = new CookieJar();
    expect((await guestLogin(guest.email, "altes-passwort-1", elsewhere)).status).toBe(200);

    const asked = await request("/api/my/auth/forgot-password", { json: { email: guest.email } });
    expect(asked.status).toBe(200);
    expect(asked.json()).toEqual({ ok: true });
    const mail = await waitForMail({ to: guest.email, subject: "Passwort zurücksetzen" });
    expect(mail.html).toContain("Rita");
    expect(mail.html).toContain("1 Stunde");
    const link = mailLink(mail, "/my/reset-password");
    const token = tokenOf(link);

    // The page behind the link is reachable without a login.
    const page = await request(`/my/reset-password?token=${token}`, { headers: { "accept-language": "de" } });
    expect(page.status).toBe(200);
    expect(page.body).toContain("Neues Passwort festlegen");

    // The link is for setting a password only; it does not sign anybody in.
    expect((await request("/api/my/auth/magic-consume", { json: { token, purpose: "reset" } })).status).toBe(400);
    expect((await request("/api/my/auth/magic-consume", { json: { token } })).status).toBe(400);

    // A password that is too short does not use the link up.
    const short = await request("/api/my/auth/reset-password", { json: { token, password: "kurz" } });
    expect(short.status).toBe(400);
    expect(short.json<{ error: string }>().error).toBe("validation_failed");

    const here = new CookieJar();
    const set = await request("/api/my/auth/reset-password", { json: { token, password: "neues-passwort-2" }, jar: here });
    expect(set.status, set.body).toBe(200);
    expect(here.get(GUEST_COOKIE)).toBeDefined();
    expect((await request("/api/my/account", { method: "PATCH", jar: here, json: { firstName: "Rita", lastName: "Reset" } })).status).toBe(200);

    expect((await guestLogin(guest.email, "altes-passwort-1")).status).toBe(401);
    expect((await guestLogin(guest.email, "neues-passwort-2")).status).toBe(200);

    // The session on the other device is over.
    const old = await request("/api/my/account", { method: "PATCH", jar: elsewhere, json: { firstName: "Rita", lastName: "Reset" } });
    expect(old.status).toBe(401);

    // One use only.
    const reuse = await request("/api/my/auth/reset-password", { json: { token, password: "drittes-passwort-3" } });
    expect(reuse.status).toBe(400);
    expect(reuse.json<{ error: string }>().error).toBe("invalid_token");
    expect((await guestLogin(guest.email, "neues-passwort-2")).status).toBe(200);

    const entries = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, guest.id));
    expect(entries.map((e) => e.action)).toEqual(["auth.password_reset"]);
    expect(entries[0].actorKind).toBe("guest");
    expect(JSON.stringify(entries[0])).not.toContain(guest.email);
    expect(JSON.stringify(entries[0])).not.toContain(token);
  });

  it("answers the same for an unknown address and sends nothing", async () => {
    const guest = await guestAccount();
    const unknown = uniqueEmail("niemand");
    const a = await request("/api/my/auth/forgot-password", { json: { email: guest.email } });
    const b = await request("/api/my/auth/forgot-password", { json: { email: unknown } });
    expect(b.status).toBe(a.status);
    expect(b.body).toBe(a.body);
    await waitForMail({ to: guest.email, subject: "Passwort zurücksetzen" });
    expect(await mailsTo(unknown)).toHaveLength(0);
  });

  it("writes in English to an account with that language, and lets an account without a password set one", async () => {
    const guest = await guestAccount({ password: null, locale: "en" });
    await request("/api/my/auth/forgot-password", { json: { email: guest.email } });
    // Nothing is reset for an account without a password: mail and page speak of setting one.
    const mail = await waitForMail({ to: guest.email, subject: "Set a password" });
    expect(mail.html).toContain("has no password so far");
    const link = mailLink(mail, "/my/reset-password");
    const page = await request(`/my/reset-password?token=${tokenOf(link)}`, { headers: { "accept-language": "en-GB,en;q=0.9" } });
    expect(page.body).toContain("Set a password");
    const set = await request("/api/my/auth/reset-password", { json: { token: tokenOf(link), password: "first-password-1" } });
    expect(set.status, set.body).toBe(200);
    expect((await guestLogin(guest.email, "first-password-1")).status).toBe(200);
  });

  it("a reset proves the address: a password somebody else chose before is gone", async () => {
    // A stranger registered the address with a password of their own.
    const guest = await guestAccount({ password: "passwort-des-fremden", verified: false });
    await request("/api/my/auth/forgot-password", { json: { email: guest.email } });
    const mail = await waitForMail({ to: guest.email, subject: "Passwort zurücksetzen" });
    const token = tokenOf(mailLink(mail, "/my/reset-password"));
    expect((await request("/api/my/auth/reset-password", { json: { token, password: "passwort-der-inhaberin" } })).status).toBe(200);
    expect((await guestLogin(guest.email, "passwort-des-fremden")).status).toBe(401);
    expect((await guestLogin(guest.email, "passwort-der-inhaberin")).status).toBe(200);
    const [row] = await db.select().from(schema.guestAccounts).where(eq(schema.guestAccounts.id, guest.id));
    expect(row.emailVerifiedAt).not.toBeNull();
  });

  it("limits requests per address and per client", async () => {
    const guest = await guestAccount();
    // Three mails an hour per client address and account. Beyond that the
    // answer is 429, not "sent" (VG-08); another address is not affected
    // (tests/api/login-limits.api.test.ts).
    const sender = "198.51.100.40";
    const answers: number[] = [];
    for (let i = 0; i < 6; i++) {
      answers.push((await request("/api/my/auth/forgot-password", { ip: sender, json: { email: guest.email } })).status);
    }
    expect(answers).toEqual([200, 200, 200, 429, 429, 429]);
    // Mails are sent after the answer: wait for the third, then make sure no fourth follows.
    const deadline = Date.now() + 15_000;
    while ((await mailsTo(guest.email)).length < 3 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect((await mailsTo(guest.email)).length).toBe(3);

    const ip = "198.51.100.41";
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      statuses.push((await request("/api/my/auth/forgot-password", { ip, json: { email: uniqueEmail("flut") } })).status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(statuses.slice(10)).toEqual([429, 429]);
  });

  it("both pages are open without a login, in German and in English", async () => {
    const de = await request("/my/forgot-password", { headers: { "accept-language": "de-DE,de;q=0.9" } });
    expect(de.status).toBe(200);
    expect(de.body).toContain("Passwort zurücksetzen");
    const en = await request("/my/forgot-password", { headers: { "accept-language": "en-GB,en;q=0.9" } });
    expect(en.body).toContain("Reset your password");
    // The old shape of the link from the seed still leads somewhere useful.
    expect((await request("/my/magic/abc?purpose=reset")).status).toBe(200);
  });
});

// ── Junk input (api-auth 50) ────────────────────────────────────────

describe("junk input", () => {
  let guestJar: CookieJar;
  let staffJar: CookieJar;
  let guestId: string;

  beforeAll(async () => {
    const email = uniqueEmail("junk");
    const [account] = await db
      .insert(schema.guestAccounts)
      .values({ email, firstName: "Jule", lastName: "Junk", emailVerifiedAt: new Date() })
      .returning();
    guestId = account.id;
    const value = randomBytes(48).toString("base64url");
    await db
      .insert(schema.guestSessions)
      .values({ accountId: account.id, token: sha256(value), expiresAt: new Date(Date.now() + 3_600_000) });
    guestJar = new CookieJar();
    guestJar.set(GUEST_COOKIE, value);
    staffJar = (await signIn(host.email, host.password)).jar;
  });

  const BODIES: [string, string | undefined][] = [
    ["no body", undefined],
    ["null", "null"],
    ["a list", "[]"],
    ["a string", '"x"'],
    ["a number", "123"],
    ["broken JSON", "{broken"],
    ["plain text", "hello"],
    ["numbers for strings", '{"email":5,"token":5,"password":5,"firstName":5,"lastName":5}'],
    ["objects for strings", '{"email":{"a":1},"token":["x"],"password":{"b":2},"device":"x","firstName":{"toString":1},"lastName":["a"],"phone":{}}'],
    ["a device with numbers", '{"token":"abc","device":{"fingerprint":5,"name":7,"platform":[],"model":{}}}'],
    [
      "very long strings",
      JSON.stringify({
        email: `${"a".repeat(400)}@example.org`,
        token: "t".repeat(5000),
        password: "p".repeat(5000),
        firstName: "f".repeat(5000),
        lastName: "l".repeat(5000),
        phone: "1".repeat(5000),
        device: { fingerprint: "f".repeat(5000), name: "n".repeat(5000), platform: "p".repeat(500), appVersion: "v".repeat(500), model: "m".repeat(500) },
      }),
    ],
    [
      "NUL bytes",
      JSON.stringify({
        email: "a\u0000b@example.org",
        token: "tok\u0000en-aaaaaaaaaaaaaaaa",
        password: "pass\u0000word-1",
        firstName: "A\u0000",
        lastName: "B\u0000",
        phone: "0\u0000",
        device: { fingerprint: "fp-\u0000x", name: "n\u0000" },
      }),
    ],
    [
      // The address passes the e-mail check, so the NUL bytes get as far as the database layer.
      "NUL bytes behind a valid address",
      JSON.stringify({
        email: uniqueEmail("nul"),
        token: "t".repeat(40),
        password: "pass\u0000word-12",
        firstName: "A\u0000",
        lastName: "B\u0000",
        phone: "0\u0000",
        device: { fingerprint: "fp-nul", name: "n\u0000", model: "m\u0000" },
      }),
    ],
  ];

  const ROUTES: [string, string, "guest" | "staff" | "none"][] = [
    ["PATCH", "/api/my/account", "guest"],
    ["POST", "/api/my/account/password", "guest"],
    ["POST", "/api/my/auth/login", "none"],
    ["POST", "/api/my/auth/logout", "none"],
    ["POST", "/api/my/auth/magic-consume", "none"],
    ["POST", "/api/my/auth/magic-link", "none"],
    ["POST", "/api/my/auth/signup", "none"],
    ["POST", "/api/my/auth/forgot-password", "none"],
    ["POST", "/api/my/auth/reset-password", "none"],
    ["POST", "/api/auth/accept-invite", "none"],
    ["POST", "/api/auth/forgot-password", "none"],
    ["POST", "/api/auth/reset-password", "none"],
    ["POST", "/api/auth/resend-invite", "staff"],
    ["POST", "/api/admin/staff-app/exchange", "none"],
    ["DELETE", "/api/admin/staff-app/session", "none"],
  ];

  it.each(ROUTES)("%s %s never answers 500", async (method, path, as) => {
    const failures: string[] = [];
    for (const [label, body] of BODIES) {
      const res = await request(path, {
        method,
        body,
        headers: body === undefined ? {} : { "content-type": "application/json" },
        jar: as === "guest" ? copyOf(guestJar) : as === "staff" ? copyOf(staffJar) : undefined,
      });
      if (res.status >= 500) failures.push(`${label} -> ${res.status} ${res.body.slice(0, 120)}`);
    }
    expect(failures).toEqual([]);
  }, 60_000);

  it("PATCH /api/my/account answers 400 to a body that is no object and changes nothing", async () => {
    for (const body of ["null", "[]", '"x"', "{broken", '{"firstName":{"toString":1},"lastName":["a"]}']) {
      const res = await request("/api/my/account", {
        method: "PATCH",
        body,
        headers: { "content-type": "application/json" },
        jar: copyOf(guestJar),
      });
      expect(res.status, `${body} -> ${res.body}`).toBe(400);
    }
    const [row] = await db.select().from(schema.guestAccounts).where(eq(schema.guestAccounts.id, guestId));
    expect(`${row.firstName} ${row.lastName}`).toBe("Jule Junk");
    const ok = await request("/api/my/account", { method: "PATCH", jar: copyOf(guestJar), json: { firstName: "Jule", lastName: "Junker", phone: "030 1234" } });
    expect(ok.status).toBe(200);
  });

  it.each([
    "/api/auth/accept-invite?token=",
    "/api/auth/accept-invite?token=%00",
    `/api/auth/accept-invite?token=${"x".repeat(6000)}`,
    "/api/auth/accept-invite?token=a&token=b",
    "/my/reset-password?token=%00",
    "/my/magic/%00",
  ])("GET %s never answers 500", async (path) => {
    const res = await request(path);
    expect(res.status, res.body.slice(0, 200)).toBeLessThan(500);
  });

  it.each([
    ["an escaped NUL byte in the token", "Bearer plz_staff_%00"],
    ["a very long token", `Bearer plz_staff_${"a".repeat(6000)}`],
    ["another scheme", "Basic xyz"],
  ])("the staff-app session route answers 401 to %s", async (_name, authorization) => {
    for (const method of ["GET", "DELETE"]) {
      const res = await request("/api/admin/staff-app/session", { method, headers: { authorization } });
      expect(res.status, `${method}: ${res.body.slice(0, 120)}`).toBe(401);
    }
  });
});
