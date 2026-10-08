/**
 * Login and mail limits per client address and account (findings VG-02 and
 * VG-08): one address must not be able to lock the owner of an account out,
 * or use up the mails meant for a guest, and nobody is told that a mail was
 * sent when none was.
 */
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db, resetDb, schema } from "../helpers/db";
import { TEST_ORIGIN, uniqueEmail } from "../helpers/env";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { CookieJar, request } from "../helpers/http";
import { mailsTo } from "../helpers/mailpit";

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
  return { signedIn, limited: /rate_limited/.test(res.location ?? ""), location: res.location };
}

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

  it("the ceiling per account still holds against many addresses, each of which adds at most ten", async () => {
    const other = await createOwnedRestaurant();
    const { email, password } = other.owner;
    for (let address = 0; address < 10; address++) {
      for (let i = 0; i < 10; i++) {
        await staffLogin(email, "falsches-passwort", `185.199.45.${address + 1}`);
      }
    }
    expect(await counter(`login:account:${email}`)).toBe(100);
    const late = await staffLogin(email, password, "185.199.45.99");
    expect(late).toMatchObject({ signedIn: false, limited: true });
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
