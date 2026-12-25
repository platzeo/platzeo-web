/**
 * The two-factor login: every way in stops before a session, a code works
 * once, and what setup, reset and the rule of an organisation do.
 */
import { and, eq, isNull } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { login, sessionOf, signInCode, tryLogin, tryProviderLogin } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { createPlatformAdmin, createUser, DEFAULT_PASSWORD, type TestUser } from "../helpers/fixtures";
import { CookieJar, randomIp, request } from "../helpers/http";
import { mailLink, waitForMail } from "../helpers/mailpit";
import { addMember, createFullRestaurant, createOrganisation, pairDevice, type RestaurantRows } from "../helpers/roles";
import { freshCode, giveTwoFactor, secretOf } from "../helpers/two-factor";
import { fromBase32, totpCode, totpStep } from "@/lib/two-factor/totp";

const OWN = "/api/platform/settings/two-factor";
const CODES = `${OWN}/backup-codes`;

let org: Awaited<ReturnType<typeof createOrganisation>>;
let house: RestaurantRows;

beforeAll(async () => {
  await resetDb();
  org = await createOrganisation("Zwei Schritte GmbH");
  house = await createFullRestaurant(org.id, "zwei");
});

/** A host of the house, who can reach the reservations. */
async function member(options: Parameters<typeof createUser>[0] = {}): Promise<TestUser> {
  const person = await createUser({ role: "host", orgId: org.id, ...options });
  await addMember(person.user.id, house.restaurant.id, "manager");
  return person;
}

const firstStep = (person: TestUser) =>
  tryProviderLogin("credentials", { email: person.email, password: person.password });
const secondStep = (jar: CookieJar, code: string, ip?: string) => tryProviderLogin("two-factor", { code }, ip, jar);

/** A code of the given step, 0 = now, as the app shows it. */
async function appCode(person: TestUser, drift = 0): Promise<string> {
  return totpCode(await secretOf(person.user.id), totpStep() + drift);
}

/** A code that is certainly none of the three valid ones. */
async function wrongCode(person: TestUser): Promise<string> {
  const valid = await Promise.all([-2, -1, 0, 1, 2].map((d) => appCode(person, d)));
  return ["000000", "111111", "222222", "333333", "444444", "555555"].find((c) => !valid.includes(c))!;
}

/** Sets the login up through the API. Returns the backup codes. */
async function setUp(jar: CookieJar, confirm: Record<string, string> = { currentPassword: DEFAULT_PASSWORD }): Promise<string[]> {
  const begin = await request(OWN, { method: "POST", jar, json: confirm });
  expect(begin.status, begin.body).toBe(200);
  const code = totpCode(fromBase32(begin.json<{ key: string }>().key), totpStep());
  const done = await request(OWN, { method: "PUT", jar, json: { code } });
  expect(done.status, done.body).toBe(200);
  return done.json<{ backupCodes: string[] }>().backupCodes;
}

const works = async (jar: CookieJar) => (await request("/api/admin/tables", { jar })).status;
const auditOf = (userId: string, action: string) =>
  db.select().from(schema.auditLog).where(and(eq(schema.auditLog.entityId, userId), eq(schema.auditLog.action, action)));

describe("the ways in", () => {
  let person: TestUser;
  beforeEach(async () => {
    person = await member({ twoFactor: true });
  });

  async function byResetLink() {
    expect((await request("/api/auth/forgot-password", { json: { email: person.email } })).status).toBe(200);
    const mail = await waitForMail({ to: person.email, subject: "Passwort zurücksetzen" });
    const token = new URL(mailLink(mail, "/reset-password?token=")).searchParams.get("token")!;
    const reset = await request("/api/auth/reset-password", { json: { token, password: "Neues-Passwort-2026" } });
    return tryProviderLogin("ticket", { ticket: reset.json<{ ticket: string }>().ticket });
  }
  async function byActivationLink() {
    const { issueToken } = await activation(person.user.id);
    const accepted = await request("/api/auth/accept-invite", { json: { token: issueToken, password: "Neues-Passwort-2026" } });
    expect(accepted.status, accepted.body).toBe(200);
    return tryProviderLogin("ticket", { ticket: accepted.json<{ ticket: string }>().ticket });
  }
  async function byMailCode() {
    expect((await request("/api/auth/login-code", { json: { email: person.email } })).status).toBe(200);
    const mail = await waitForMail({ to: person.email, subject: "Ihr Anmeldecode" });
    return tryProviderLogin("email-code", { email: person.email, code: /(\d{6})/.exec(mail.subject)![1] });
  }

  it.each([
    ["the password", () => firstStep(person)],
    ["a reset link", byResetLink],
    ["an activation link", byActivationLink],
    ["a code by mail", byMailCode],
  ])("%s gives a challenge, and only the code a session", async (_name, start) => {
    const first = await start();
    expect(signInCode(first)).toBe("second_step");
    expect(first.user).toBeNull();
    expect(first.jar.find(/session-token/)).toBeUndefined();

    // The challenge opens no API and no page, neither here nor for the tools
    // that sign people in with their account.
    expect(await works(first.jar)).toBe(401);
    expect((await request(OWN, { jar: first.jar })).status).toBe(401);
    expect((await request("/admin/dashboard", { jar: first.jar })).location).toContain("/login");
    const sso = await request(
      `/api/sso/authorize?${new URLSearchParams({
        response_type: "code",
        client_id: "zammad",
        redirect_uri: "https://support.platzeo.de/auth/openid_connect/callback",
        scope: "openid",
        code_challenge: "a".repeat(43),
        code_challenge_method: "S256",
      })}`,
      { jar: first.jar },
    );
    expect(new URL(sso.location!).pathname).toBe("/login");

    const done = await secondStep(first.jar, await appCode(person));
    expect(done.user).toMatchObject({ id: person.user.id });
    expect(await works(done.jar)).toBe(200);
  });

  it("a session that never went through the second step is refused", async () => {
    const plain = await member();
    const jar = await login(plain.email, plain.password);
    expect(await works(jar)).toBe(200);
    await giveTwoFactor(plain.user.id);
    expect(await works(jar)).toBe(401);
    expect(await sessionOf(jar)).toBeNull();
  });

  it("the code step opens while somebody else is signed in in the browser", async () => {
    const other = await member();
    const jar = new CookieJar();
    await tryProviderLogin("credentials", { email: other.email, password: other.password }, undefined, jar);
    expect((await request("/login?step=code", { jar })).status).toBe(307);
    await tryProviderLogin("credentials", { email: person.email, password: person.password }, undefined, jar);
    expect((await request("/login?step=code", { jar })).status).toBe(200);
    expect((await secondStep(jar, await appCode(person))).user).toMatchObject({ id: person.user.id });
  });

  it("a code without a first step gets nobody in", async () => {
    const res = await secondStep(new CookieJar(), await appCode(person));
    expect(res.ok).toBe(false);
    expect(signInCode(res)).toBe("second_step_expired");
  });
});

/** An activation link for an account that exists, as the platform mails it. */
async function activation(userId: string) {
  const { generateSecureToken, hashToken } = await import("@/lib/security");
  const issueToken = generateSecureToken(32);
  await db.insert(schema.passwordResetTokens).values({
    userId,
    token: hashToken(issueToken),
    purpose: "invite",
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  return { issueToken };
}

describe("the code", () => {
  it("works once, and the one before the last used is gone too", async () => {
    const person = await member({ twoFactor: true });
    const code = await appCode(person);
    const previous = await appCode(person, -1);
    expect((await secondStep((await firstStep(person)).jar, code)).ok).toBe(true);
    for (const old of [code, previous]) {
      const again = await secondStep((await firstStep(person)).jar, old);
      expect(again.ok).toBe(false);
      expect(signInCode(again)).toBe("second_step_used");
    }
  });

  it("a wrong one keeps the challenge open and is in the activity log", async () => {
    const person = await member({ twoFactor: true });
    const { jar } = await firstStep(person);
    const wrong = await secondStep(jar, await wrongCode(person));
    expect(wrong.ok).toBe(false);
    expect(signInCode(wrong)).toBe("second_step_wrong");
    expect((await secondStep(jar, await appCode(person))).ok).toBe(true);
    await expect.poll(async () => (await auditOf(person.user.id, "auth.login_failed")).length).toBe(1);
  });

  it("the challenge runs out, and a new password ends it", async () => {
    const person = await member({ twoFactor: true });
    const challenges = and(
      eq(schema.passwordResetTokens.userId, person.user.id),
      eq(schema.passwordResetTokens.purpose, "two_factor"),
      isNull(schema.passwordResetTokens.usedAt),
    );
    const { jar } = await firstStep(person);
    const [open] = await db.select().from(schema.passwordResetTokens).where(challenges);
    const minutes = (open.expiresAt.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(8);
    expect(minutes).toBeLessThanOrEqual(10);
    await db.update(schema.passwordResetTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(challenges);
    expect(signInCode(await secondStep(jar, await appCode(person)))).toBe("second_step_expired");

    const second = await firstStep(person);
    const { issueToken } = await activation(person.user.id);
    await request("/api/auth/accept-invite", { json: { token: issueToken, password: "Neues-Passwort-2026" } });
    expect(signInCode(await secondStep(second.jar, await appCode(person)))).toBe("second_step_expired");
  });

  it("a stranger with the password uses up their own tries, not the owner's", async () => {
    const person = await member({ twoFactor: true });
    const home = randomIp();
    expect((await secondStep((await firstStep(person)).jar, await freshCode(person.email), home)).ok).toBe(true);
    const wrong = await wrongCode(person);

    const { jar } = await firstStep(person);
    const refusedAt: number[] = [];
    for (const ip of Array.from({ length: 6 }, randomIp)) {
      let tries = 0;
      while (signInCode(await secondStep(jar, wrong, ip)) === "second_step_wrong") tries++;
      refusedAt.push(tries);
    }
    // Ten per address, fifty for all of them together. The first of the
    // fifty was the owner's, from an address that was new then.
    expect(refusedAt).toEqual([10, 10, 10, 10, 9, 0]);
    const code = await freshCode(person.email);
    expect(signInCode(await secondStep(jar, code, randomIp()))).toMatch(/^rate_limited_\d+$/);

    // The owner gets in where they signed in before, with the same code.
    expect((await secondStep((await firstStep(person)).jar, code, home)).ok).toBe(true);

    // Anywhere else a new password is enough.
    const { issueToken } = await activation(person.user.id);
    const password = "Neues-Passwort-2026";
    await request("/api/auth/accept-invite", { json: { token: issueToken, password } });
    const again = await firstStep({ ...person, password });
    expect((await secondStep(again.jar, await freshCode(person.email), randomIp())).ok).toBe(true);
  });

  it("stops after thirty tries from one address, whatever the account", async () => {
    const ip = randomIp();
    for (let i = 0; i < 4; i++) {
      const person = await member({ twoFactor: true });
      const { jar } = await firstStep(person);
      const wrong = await wrongCode(person);
      for (let n = 0; n < 8 && i * 8 + n < 30; n++) {
        expect(signInCode(await secondStep(jar, wrong, ip))).toBe("second_step_wrong");
      }
      if (i === 3) expect(signInCode(await secondStep(jar, await appCode(person), ip))).toMatch(/^rate_limited_/);
    }
  });
});

describe("the own account", () => {
  it("sets it up: other browsers end, this one and the staff devices stay, the person gets a mail", async () => {
    const person = await member();
    const here = await login(person.email, person.password);
    const other = (await tryLogin(person.email, person.password)).jar;
    const device = await pairDevice(person.user.id, house.restaurant.id);
    expect((await request(OWN, { jar: here })).json()).toEqual({
      available: true, enabledAt: null, backupCodesLeft: 0, requiredBy: null, hasPassword: true, email: person.email,
    });

    // A browser left open is not enough to begin.
    const begin = async (json: Record<string, string>) => request(OWN, { method: "POST", jar: here, json });
    expect((await begin({})).json()).toMatchObject({ code: "PASSWORD_REQUIRED" });
    expect((await begin({ currentPassword: "falsch-falsch" })).json()).toMatchObject({ code: "PASSWORD_WRONG" });
    // Begun but not confirmed: the login asks for nothing yet.
    expect((await begin({ currentPassword: person.password })).status).toBe(200);
    const refused = await request(OWN, { method: "PUT", jar: here, json: { code: "12345" } });
    expect(refused.json()).toMatchObject({ code: "TWO_FACTOR_CODE_WRONG" });
    expect((await firstStep(person)).ok).toBe(true);

    const codes = await setUp(here);
    expect(new Set(codes).size).toBe(10);
    expect(await works(here)).toBe(200);
    expect(await works(other)).toBe(401);
    expect((await request("/api/admin/tables", { bearer: device.token })).status).toBe(200);
    expect((await request(OWN, { jar: here })).json()).toMatchObject({ backupCodesLeft: 10, enabledAt: expect.any(String) });
    await waitForMail({ to: person.email, subject: "Zwei-Faktor-Anmeldung eingeschaltet" });
    expect(await auditOf(person.user.id, "account.two_factor.enabled")).toHaveLength(1);

    // Nothing in the database can be read or used as it is.
    const [row] = await db.select().from(schema.userTwoFactor).where(eq(schema.userTwoFactor.userId, person.user.id));
    expect(row.secret).toMatch(/^v1\./);
    const stored = await db.select().from(schema.twoFactorBackupCodes).where(eq(schema.twoFactorBackupCodes.userId, person.user.id));
    for (const { codeHash } of stored) expect(codes.join().replaceAll("-", "")).not.toContain(codeHash);

    // The code of the setup is used up as well; a backup code works once.
    expect((await begin({ currentPassword: person.password })).json()).toMatchObject({ code: "TWO_FACTOR_ALREADY_ON" });
    const used = totpCode(await secretOf(person.user.id), row.lastStep!);
    expect(signInCode(await secondStep((await firstStep(person)).jar, used))).toBe("second_step_used");
    expect((await secondStep((await firstStep(person)).jar, codes[0].toUpperCase())).ok).toBe(true);
    expect(signInCode(await secondStep((await firstStep(person)).jar, codes[0]))).toBe("second_step_used");
    const mail = await waitForMail({ to: person.email, subject: "Anmeldung mit einem Ersatzcode" });
    expect(mail.html).toContain("noch 9 Ersatzcodes");
  });

  it("new backup codes need password and code, and replace the old ones", async () => {
    const person = await member();
    const here = await login(person.email, person.password);
    const old = await setUp(here);
    const post = async (json: Record<string, unknown>) => request(CODES, { method: "POST", jar: here, json });

    expect((await post({ code: old[0] })).json()).toMatchObject({ code: "PASSWORD_REQUIRED" });
    expect((await post({ code: old[0], currentPassword: "falsch-falsch" })).json()).toMatchObject({ code: "PASSWORD_WRONG" });
    expect((await post({ code: await wrongCode(person), currentPassword: person.password })).json()).toMatchObject({
      code: "TWO_FACTOR_CODE_WRONG",
    });
    // The wrong password did not use the backup code up.
    const done = await post({ code: old[0], currentPassword: person.password });
    expect(done.status, done.body).toBe(200);
    const fresh = done.json<{ backupCodes: string[] }>().backupCodes;
    expect(await works(here)).toBe(200);
    expect(signInCode(await secondStep((await firstStep(person)).jar, old[1]))).toBe("second_step_wrong");
    expect((await secondStep((await firstStep(person)).jar, fresh[1])).ok).toBe(true);
  });

  it("switching off needs both too, and the password alone signs in again", async () => {
    const person = await member({ twoFactor: true });
    const here = await login(person.email, person.password);
    const other = (await tryLogin(person.email, person.password)).jar;
    const remove = async (json: Record<string, unknown>) => request(OWN, { method: "DELETE", jar: here, json });
    expect((await remove({ code: await freshCode(person.email) })).status).toBe(400);
    expect((await remove({ currentPassword: person.password })).status).toBe(400);
    const done = await remove({ code: await freshCode(person.email), currentPassword: person.password });
    expect(done.status, done.body).toBe(200);
    expect(await works(here)).toBe(200);
    expect(await works(other)).toBe(401);
    expect((await firstStep(person)).ok).toBe(true);
    await waitForMail({ to: person.email, subject: "Zwei-Faktor-Anmeldung ausgeschaltet" });
  });

  it("an account without a password begins with a code by mail and switches off with the code alone", async () => {
    const person = await member();
    const here = await login(person.email, person.password);
    await db.update(schema.users).set({ hasPassword: false }).where(eq(schema.users.id, person.user.id));
    expect((await request(OWN, { method: "POST", jar: here, json: {} })).status).toBe(400);
    expect((await request("/api/auth/login-code", { json: { email: person.email } })).status).toBe(200);
    const mail = await waitForMail({ to: person.email, subject: "Ihr Anmeldecode" });
    await setUp(here, { mailCode: /(\d{6})/.exec(mail.subject)![1] });
    const done = await request(OWN, { method: "DELETE", jar: here, json: { code: await freshCode(person.email) } });
    expect(done.status, done.body).toBe(200);
  });
});

describe("who must have one", () => {
  it("a platform admin without it reaches only the setup, and everything after it", async () => {
    const admin = await createPlatformAdmin({ twoFactor: false });
    const { jar, user } = await tryLogin(admin.email, admin.password);
    expect(user).toMatchObject({ id: admin.user.id });

    const calls: [string, string][] = [
      ["GET", "/api/platform/users"], ["GET", "/api/platform/settings"], ["GET", "/api/admin/me"],
      ["GET", "/api/admin/support/tickets"], ["GET", "/api/admin/export"], ["POST", "/api/platform/impersonate"],
      ["POST", CODES], ["DELETE", OWN],
    ];
    for (const [method, path] of calls) {
      const res = await request(path, { method, jar, ...(method === "GET" ? {} : { json: { restaurantId: house.restaurant.id } }) });
      expect([401, 403], `${method} ${path} answered ${res.status}`).toContain(res.status);
    }
    expect((await request("/api/platform/users", { jar })).json()).toMatchObject({ code: "TWO_FACTOR_SETUP_REQUIRED" });
    for (const page of ["/platform", "/platform/users", "/admin/dashboard"]) {
      const res = await request(page, { jar });
      // With the page as the target after the setup.
      expect(`${res.location} ${res.body}`, page).toContain(`/login/two-factor?callbackUrl=${encodeURIComponent(page)}`);
      expect(res.body, page).not.toContain("Abrechnung");
    }
    expect((await request("/login/two-factor", { jar })).status).toBe(200);
    expect((await request(OWN, { jar })).json()).toMatchObject({ requiredBy: "platform", enabledAt: null });

    await setUp(jar);
    expect((await request("/api/platform/users", { jar })).status).toBe(200);
    expect((await request("/login/two-factor", { jar })).location).toContain("/login");
    const off = await request(OWN, { method: "DELETE", jar, json: { code: await freshCode(admin.email), currentPassword: admin.password } });
    expect(off.status).toBe(409);
    expect(off.json()).toMatchObject({ code: "TWO_FACTOR_REQUIRED" });
  });

  it("an organisation owner asks the whole team, devices stay signed in", async () => {
    const rule = "/api/platform/my-organisation/two-factor";
    const strict = await createOrganisation("Strenge GmbH");
    const place = await createFullRestaurant(strict.id, "streng");
    const owner = await createUser({ role: "org_owner", orgId: strict.id });
    await addMember(owner.user.id, place.restaurant.id, "restaurant_owner");
    const inside = await createUser({ role: "host", orgId: strict.id, firstName: "Mia", lastName: "Mit" });
    await addMember(inside.user.id, place.restaurant.id, "manager");
    // Belongs to it only through the membership.
    const guest = await createUser({ role: "host", firstName: "Gast", lastName: "Arbeiter" });
    await addMember(guest.user.id, place.restaurant.id, "manager");
    const outside = await member();
    const [ownerJar, insideJar, guestJar, outsideJar] = await Promise.all(
      [owner, inside, guest, outside].map((p) => login(p.email, p.password)),
    );
    const device = await pairDevice(inside.user.id, place.restaurant.id);

    expect((await request(rule, { jar: insideJar })).status).toBe(403);
    expect((await request(rule, { jar: ownerJar })).json()).toEqual({
      required: false,
      without: expect.arrayContaining(["Mia Mit", "Gast Arbeiter"]),
    });
    // Not before the owner has one: they would lock themselves into the setup.
    expect((await request(rule, { method: "PUT", jar: ownerJar, json: { required: true } })).status).toBe(409);
    await setUp(ownerJar);
    expect((await request(rule, { method: "PUT", jar: ownerJar, json: { required: true } })).status).toBe(200);

    for (const jar of [insideJar, guestJar]) {
      expect((await request("/api/admin/tables", { jar })).json()).toMatchObject({ code: "TWO_FACTOR_SETUP_REQUIRED" });
    }
    expect(await works(outsideJar)).toBe(200);
    expect(await works(ownerJar)).toBe(200);
    expect((await request("/api/admin/tables", { bearer: device.token })).status).toBe(200);
    await setUp(insideJar);
    expect(await works(insideJar)).toBe(200);

    expect((await request(rule, { method: "PUT", jar: ownerJar, json: { required: false } })).status).toBe(200);
    expect(await works(guestJar)).toBe(200);
  });
});

describe("a reset by the platform", () => {
  it("needs a reason, ends every session, is in the log and mails the person", async () => {
    const admin = await createPlatformAdmin();
    const adminJar = await login(admin.email, admin.password);
    const person = await member({ twoFactor: true, firstName: "Vera", lastName: "Verloren" });
    const jar = await login(person.email, person.password);
    const device = await pairDevice(person.user.id, house.restaurant.id);
    const url = `/api/platform/users/${person.user.id}/reset-two-factor`;
    const open = await firstStep(person);

    const owner = await createUser({ role: "org_owner", orgId: org.id });
    const ownerJar = await login(owner.email, owner.password);
    expect((await request(url, { method: "POST", jar: ownerJar, json: { reason: "Handy weg" } })).status).toBe(403);
    for (const reason of [undefined, "", "  \u200b "]) {
      expect((await request(url, { method: "POST", jar: adminJar, json: { reason } })).status).toBe(400);
    }
    expect(await works(jar)).toBe(200);

    const done = await request(url, { method: "POST", jar: adminJar, json: { reason: "Handy verloren, am Telefon geprüft" } });
    expect(done.status, done.body).toBe(200);
    expect(done.json()).toEqual({ success: true, mailed: true });
    expect(await works(jar)).toBe(401);
    expect((await request("/api/admin/tables", { bearer: device.token })).status).toBe(401);
    expect(signInCode(await secondStep(open.jar, "000000"))).toBe("second_step_expired");
    expect((await firstStep(person)).ok).toBe(true);

    const [entry] = await auditOf(person.user.id, "platform.user.two_factor_reset");
    expect(entry).toMatchObject({ actorUserId: admin.user.id, meta: { reason: "Handy verloren, am Telefon geprüft" } });
    expect(entry.summary).toContain("Handy verloren");
    await waitForMail({ to: person.email, subject: "Zwei-Faktor-Anmeldung zurückgesetzt" });

    expect((await request(url, { method: "POST", jar: adminJar, json: { reason: "noch einmal" } })).status).toBe(409);
    const self = await request(`/api/platform/users/${admin.user.id}/reset-two-factor`, { method: "POST", jar: adminJar, json: { reason: "ich" } });
    expect(self.status).toBe(403);
  });
});

describe("a server without TWO_FACTOR_KEY", () => {
  it("sets nothing up and still asks for the second step", async () => {
    const { TEST_DATABASE_URL } = await import("../helpers/env");
    Object.assign(process.env, { DATABASE_URL: TEST_DATABASE_URL, TWO_FACTOR_KEY: "" });
    const store = await import("@/lib/two-factor/store");
    const person = await createUser({ twoFactor: true, password: DEFAULT_PASSWORD });
    expect(await store.hasTwoFactor(person.user.id)).toBe(true);
    expect(await store.checkTwoFactorCode(person.user.id, await appCode(person))).toEqual({ ok: false, reason: "unavailable" });
    const { backupCodes } = await store.renewBackupCodes(person.user.id);
    expect(await store.checkTwoFactorCode(person.user.id, backupCodes[0])).toEqual({ ok: true, via: "backup", left: 9 });
    const plain = await createUser();
    expect(await store.beginTwoFactorSetup(plain.user.id)).toEqual({ ok: false, reason: "unavailable" });
  });
});
