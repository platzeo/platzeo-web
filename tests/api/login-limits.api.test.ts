/**
 * Login and mail limits per client address and account (findings VG-02 and
 * VG-08): one address must not be able to lock the owner of an account out,
 * or use up the mails meant for a guest, and nobody is told that a mail was
 * sent when none was.
 *
 * And the ceiling per account (V2M-D2): once many addresses together have
 * reached it, the owner of the account still gets in, from an address they
 * used before at once and from a new one after a confirmation by mail,
 * while a stranger learns nothing and causes no mail.
 */
import { createHmac } from "node:crypto";
import bcrypt from "bcryptjs";
import { eq, like } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db, resetDb, schema } from "../helpers/db";
import { TEST_ORIGIN, uniqueEmail } from "../helpers/env";
import { auditMark, auditSince, secretsIn } from "../helpers/events";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { CookieJar, request } from "../helpers/http";
import { mailLink, mailsTo, waitForMail } from "../helpers/mailpit";
import { testServerEnv } from "../../scripts/test-env.mjs";

let home: OwnedRestaurant;

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant();
});

/** One attempt at the staff login from a given client address. */
async function staffLogin(email: string, password: string, ip: string) {
  const jar = new CookieJar();
  const csrf = await request("/api/auth/csrf", { jar, ip });
  const res = await request("/api/auth/callback/credentials", {
    jar,
    ip,
    form: { csrfToken: csrf.json<{ csrfToken: string }>().csrfToken, email, password, callbackUrl: `${TEST_ORIGIN}/admin/dashboard` },
    headers: { origin: TEST_ORIGIN },
  });
  const signedIn = jar.names().some((name) => name.endsWith("session-token"));
  const code = new URL(res.location ?? "", TEST_ORIGIN).searchParams.get("code");
  return { signedIn, limited: /rate_limited/.test(res.location ?? ""), location: res.location, code };
}

/** Puts a counter of the limiter where `count` attempts would have left it. */
async function setCounter(key: string, count: number) {
  const resetAt = new Date(Date.now() + 60 * 60_000);
  await db
    .insert(schema.rateLimits)
    .values({ key, count, resetAt })
    .onConflictDoUpdate({ target: schema.rateLimits.key, set: { count, resetAt } });
}

/** A confirmation link as lib/login-address.ts signs it, with any content. */
function addressToken(userId: string, sessionVersion: number, address: string, expiresAt: number): string {
  const payload = Buffer.from(JSON.stringify([userId, sessionVersion, address, expiresAt])).toString("base64url");
  const secret = testServerEnv().AUTH_SECRET as string;
  return `${payload}.${createHmac("sha256", secret).update(`login-address:${payload}`).digest("base64url")}`;
}
const tokenOf = (link: string) => new URL(link).searchParams.get("token") ?? "";
const lookAt = (token: string) => request(`/api/auth/login-address?token=${encodeURIComponent(token)}`);
const confirm = (token: unknown) => request("/api/auth/login-address", { method: "POST", json: { token } });
const CONFIRM_SUBJECT = "Bitte bestätigen Sie Ihre Anmeldung";

async function counter(key: string): Promise<number> {
  const [row] = await db.select().from(schema.rateLimits).where(eq(schema.rateLimits.key, key));
  return row?.count ?? 0;
}

describe("staff login", () => {
  it("a hundred wrong passwords from one address do not lock the owner out", async () => {
    const { email, password } = home.owner;
    const attacker = "185.199.44.10";
    let refused = 0;
    for (let i = 0; i < 100; i++) {
      const attempt = await staffLogin(email, "falsches-passwort", attacker);
      expect(attempt.signedIn).toBe(false);
      if (attempt.limited) refused++;
    }
    // The attacker is stopped after ten attempts ...
    expect(refused).toBe(90);
    // ... and only those ten count against the account, of a hundred it may take.
    expect(await counter(`login:account:${email}`)).toBe(10);

    const ownerAtHome = await staffLogin(email, password, "185.199.44.20");
    expect(ownerAtHome).toMatchObject({ signedIn: true, limited: false });
    // The attacker stays out with the right password too, for now.
    expect((await staffLogin(email, password, attacker)).signedIn).toBe(false);
  });

  it("at the ceiling a new address is asked to confirm by mail, whatever its password, and a known one gets in", async () => {
    const other = await createOwnedRestaurant();
    const { email, password } = other.owner;
    // Before anything happens the owner signs in at home once.
    const homeAddress = "185.199.45.200";
    expect((await staffLogin(email, password, homeAddress)).signedIn).toBe(true);

    // Ten addresses, ten wrong passwords each; the owner's own login was the
    // first of the hundred the account may take in an hour.
    for (let n = 0; n < 99; n++) {
      const attempt = await staffLogin(email, "falsches-passwort", `185.199.45.${Math.floor(n / 10) + 1}`);
      // Up to the ceiling every answer is the truthful one.
      expect(attempt.code).toBe("credentials");
    }
    expect(await counter(`login:account:${email}`)).toBe(100);

    // A stranger's eleventh address, wrong password: no "wrong password" any more.
    const stranger = await staffLogin(email, "falsches-passwort", "185.199.45.98");
    expect(stranger).toMatchObject({ signedIn: false, limited: false, code: "confirm_by_mail" });
    // The owner from a new address with the right password: the very same answer.
    const fresh = "185.199.45.99";
    const late = await staffLogin(email, password, fresh);
    expect(late).toMatchObject({ signedIn: false, limited: false, code: "confirm_by_mail" });
    expect(late.location).toBe(stranger.location);

    // Only the right password caused a mail: exactly one, naming the address.
    const mail = await waitForMail({ to: email, subject: CONFIRM_SUBJECT });
    expect(mail.html).toContain(fresh);
    expect(mail.html).not.toContain("185.199.45.98");
    expect((await mailsTo(email)).filter((m) => m.subject.includes(CONFIRM_SUBJECT))).toHaveLength(1);
    const token = tokenOf(mailLink(mail, "/invite/login"));

    // From the address the owner used before, nothing is in the way, and a
    // typo there is called a typo.
    expect((await staffLogin(email, "vertippt", homeAddress)).code).toBe("credentials");
    expect((await staffLogin(email, password, homeAddress)).signedIn).toBe(true);
    // Known addresses do not feed the ceiling; the two new ones did.
    expect(await counter(`login:account:${email}`)).toBe(102);

    // Opening the link changes nothing (mail scanners do that).
    for (let i = 0; i < 2; i++) {
      expect((await lookAt(token)).json()).toEqual({ state: "pending", address: fresh });
    }
    expect((await request(`/invite/login?token=${encodeURIComponent(token)}`)).status).toBe(200);
    expect((await staffLogin(email, password, fresh)).code).toBe("confirm_by_mail");

    // The button does.
    const mark = await auditMark();
    const confirmed = await confirm(token);
    expect(confirmed.status, confirmed.body).toBe(200);
    expect(confirmed.json()).toEqual({ state: "confirmed", address: fresh });
    const entries = await auditSince(mark);
    expect(entries.map((e) => e.action)).toEqual(["auth.login_address_confirmed"]);
    expect(entries[0]).toMatchObject({
      area: "access",
      actorUserId: other.owner.user.id,
      actorVia: "email_link",
      restaurantId: null,
    });
    expect(secretsIn(entries, [token, fresh])).toEqual([]);
    expect((await lookAt(token)).json()).toMatchObject({ state: "confirmed" });
    // Pressed twice: the same answer, no second entry.
    expect((await confirm(token)).status).toBe(200);
    expect(await auditSince(mark)).toHaveLength(1);

    expect(await staffLogin(email, password, fresh)).toMatchObject({ signedIn: true, code: null });
    // It let that one address in and nobody else.
    expect((await staffLogin(email, password, "185.199.45.97")).code).toBe("confirm_by_mail");
    // Nothing readable about who signed in from where is kept.
    const known = await db.select().from(schema.rateLimits).where(like(schema.rateLimits.key, "login:known:%"));
    expect(known.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(known)).not.toContain(email);
    expect(known.every((row) => row.resetAt.getTime() - Date.now() > 89 * 24 * 3600_000)).toBe(true);
  }, 120_000);

  it("an address without an account gets the same answer at the ceiling, and no mail", async () => {
    const nobody = uniqueEmail("niemand");
    await setCounter(`login:account:${nobody}`, 100);
    const attempt = await staffLogin(nobody, "egal-12345", "185.199.49.10");
    expect(attempt).toMatchObject({ signedIn: false, limited: false, code: "confirm_by_mail" });
    expect(await mailsTo(nobody)).toEqual([]);
  });

  it("a confirmation link is refused when it is forged, too old or older than the password", async () => {
    const other = await createOwnedRestaurant();
    const { email, password, user } = other.owner;
    const address = "185.199.50.10";
    await setCounter(`login:account:${email}`, 100);
    const soon = Date.now() + 20 * 60_000;

    const good = addressToken(user.id, user.sessionVersion, address, soon);
    expect((await lookAt(good)).json()).toEqual({ state: "pending", address });

    const forged = `${good.slice(0, -3)}${good.endsWith("AAA") ? "BBB" : "AAA"}`;
    const otherAddress = `${addressToken(user.id, user.sessionVersion, "185.199.50.11", soon).split(".")[0]}.${good.split(".")[1]}`;
    for (const token of [forged, otherAddress, "x".repeat(60), `${"x".repeat(40)}.${"y".repeat(43)}`]) {
      expect((await lookAt(token)).json()).toMatchObject({ state: "invalid" });
      expect((await confirm(token)).status).toBe(404);
    }
    expect((await request("/api/auth/login-address")).json()).toMatchObject({ state: "missing" });
    for (const body of [null, [], { token: 5 }, {}]) {
      expect((await request("/api/auth/login-address", { method: "POST", json: body })).status).toBe(400);
    }
    // A link that names no real client address (the shared key of requests without one).
    expect((await confirm(addressToken(user.id, user.sessionVersion, "local", soon))).status).toBe(404);

    const old = addressToken(user.id, user.sessionVersion, address, Date.now() - 1000);
    expect((await lookAt(old)).json()).toMatchObject({ state: "expired" });
    expect((await confirm(old)).status).toBe(410);

    // A new password since the login: whoever asked knew the old one.
    await db.update(schema.users).set({ sessionVersion: user.sessionVersion + 1 }).where(eq(schema.users.id, user.id));
    expect((await lookAt(good)).json()).toMatchObject({ state: "expired" });
    expect((await confirm(good)).status).toBe(410);

    // None of that made the address known.
    expect((await staffLogin(email, password, address)).code).toBe("confirm_by_mail");
  });

  it("without a usable client address the ceiling refuses as before", async () => {
    const other = await createOwnedRestaurant();
    const { email, password } = other.owner;
    await setCounter(`login:account:${email}`, 100);
    // A loopback peer names nobody: nothing to remember, nothing to confirm.
    const attempt = await staffLogin(email, password, "127.0.0.1");
    expect(attempt).toMatchObject({ signedIn: false, limited: true });
    expect((await mailsTo(email)).filter((m) => m.subject.includes(CONFIRM_SUBJECT))).toEqual([]);
  });
});

describe("guest account", () => {
  const PASSWORD = "Gast-Passwort-2026";
  async function guestAccount() {
    const email = uniqueEmail("gastkonto");
    await db.insert(schema.guestAccounts).values({
      email,
      firstName: "Gesa",
      lastName: "Gast",
      passwordHash: await bcrypt.hash(PASSWORD, 4),
      emailVerifiedAt: new Date(),
    });
    return email;
  }
  const login = (email: string, password: string, ip: string) =>
    request("/api/my/auth/login", { ip, json: { email, password } });

  it("wrong passwords from one address do not keep the guest out", async () => {
    const email = await guestAccount();
    const statuses: number[] = [];
    for (let i = 0; i < 15; i++) statuses.push((await login(email, "falsch", "185.199.46.10")).status);
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses.slice(10).every((s) => s === 429)).toBe(true);

    const guest = await login(email, PASSWORD, "185.199.46.20");
    expect(guest.status, guest.body).toBe(200);
    expect((await login(email, PASSWORD, "185.199.46.10")).status).toBe(429);
  });

  it("at the ceiling a new address gets one answer for every password and the guest a login link; a known address gets in", async () => {
    const email = await guestAccount();
    const homeAddress = "185.199.51.20";
    expect((await login(email, PASSWORD, homeAddress)).status).toBe(200);
    await setCounter(`my:login:account:${email}`, 50);

    const wrong = await login(email, "falsch", "185.199.51.30");
    const right = await login(email, PASSWORD, "185.199.51.31");
    const nobody = await login(uniqueEmail("niemand"), "falsch", "185.199.51.32");
    for (const res of [wrong, right]) {
      expect(res.status).toBe(403);
      expect(res.json()).toEqual({ error: "confirm_by_mail" });
      // No guest cookie either way (the login routes' own CSRF cookies aside).
      expect((res.headers["set-cookie"] ?? []).filter((cookie) => cookie.startsWith("platzeo_"))).toEqual([]);
    }
    // Another address has its own ceiling, which is not reached.
    expect(nobody.status).toBe(401);

    // One mail, for the right password: the ordinary login link.
    await expect.poll(async () => (await mailsTo(email)).length, { timeout: 8000 }).toBe(1);
    const [mail] = await mailsTo(email);
    expect(mail.links.some((href) => /\/my\/magic\/[A-Za-z0-9_-]+$/.test(href))).toBe(true);

    // Where the guest signed in before, the password is enough, and a typo is a typo.
    expect((await login(email, "falsch", homeAddress)).status).toBe(401);
    expect((await login(email, PASSWORD, homeAddress)).status).toBe(200);
    expect((await mailsTo(email)).length).toBe(1);
  });

  it("a stranger cannot use up the guest's login links, and nobody is told a mail went out when none did", async () => {
    const email = await guestAccount();
    const link = (ip: string) => request("/api/my/auth/magic-link", { ip, json: { email } });
    const stranger = "185.199.47.10";
    const answers = [];
    for (let i = 0; i < 5; i++) answers.push(await link(stranger));
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200, 429, 429]);
    expect(answers[3].json()).toMatchObject({ error: "too_many_requests" });
    expect(Number(answers[3].headers["retry-after"])).toBeGreaterThan(0);
    await expect.poll(async () => (await mailsTo(email)).length, { timeout: 8000 }).toBe(3);

    // The guest, from their own address: a link is sent.
    expect((await link("185.199.47.20")).status).toBe(200);
    await expect.poll(async () => (await mailsTo(email)).length, { timeout: 8000 }).toBe(4);

    // An address without an account is answered the same way: 200, then 429.
    const nobody = uniqueEmail("niemand");
    const blind = [];
    for (let i = 0; i < 4; i++) blind.push((await request("/api/my/auth/magic-link", { ip: "185.199.47.30", json: { email: nobody } })).status);
    expect(blind).toEqual([200, 200, 200, 429]);
    expect(await mailsTo(nobody)).toEqual([]);
  });

  it("the same holds for the reset mail", async () => {
    const email = await guestAccount();
    const forgot = (ip: string) => request("/api/my/auth/forgot-password", { ip, json: { email } });
    const statuses = [];
    for (let i = 0; i < 4; i++) statuses.push((await forgot("185.199.48.10")).status);
    expect(statuses).toEqual([200, 200, 200, 429]);
    expect((await forgot("185.199.48.20")).status).toBe(200);
    await expect.poll(async () => (await mailsTo(email)).length, { timeout: 8000 }).toBe(4);
  });
});
