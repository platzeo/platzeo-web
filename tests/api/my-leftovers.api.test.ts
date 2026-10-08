/**
 * Small things of the guest account:
 *  - a signed-in guest who opens the login or the sign-up lands in the account;
 *  - an account without a password sets one, it does not "reset" one;
 *  - opening a login link makes the client address known for the account (S2LO-1);
 *  - "not found" inside the account is the account's page, in its language (S2GU-01).
 */
import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { beforeAll, describe, expect, it } from "vitest";
import { like } from "drizzle-orm";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { CookieJar, request } from "../helpers/http";
import { mailLink, waitForMail } from "../helpers/mailpit";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

async function guest(options: { locale?: "de" | "en"; password?: string | null } = {}) {
  const email = uniqueEmail("rest");
  const [account] = await db
    .insert(schema.guestAccounts)
    .values({
      email,
      firstName: "Rosa",
      lastName: "Rest",
      locale: options.locale ?? "de",
      emailVerifiedAt: new Date(),
      passwordHash: options.password ? await bcrypt.hash(options.password, 4) : null,
    })
    .returning();
  const value = randomBytes(48).toString("base64url");
  await db.insert(schema.guestSessions).values({
    accountId: account.id,
    token: sha256(value),
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  const jar = new CookieJar();
  jar.set("platzeo_guest_session", value);
  return { email, jar, account };
}

beforeAll(async () => {
  await resetDb();
}, 120_000);

describe("login and sign-up page for a signed-in guest", () => {
  it("lead into the account", async () => {
    const g = await guest();
    for (const path of ["/my/login", "/my/signup"]) {
      const res = await request(path, { jar: g.jar });
      expect(res.status, path).toBe(307);
      expect(res.location, path).toBe("/my");
    }
  });

  it("the login follows ?next= inside the account only", async () => {
    const g = await guest();
    const to = async (next: string) =>
      (await request(`/my/login?next=${encodeURIComponent(next)}`, { jar: g.jar })).location;
    expect(await to("/my/settings")).toBe("/my/settings");
    expect(await to("/my/login")).toBe("/my");
    expect(await to("/my/login?next=/my/login")).toBe("/my");
    expect(await to("/my/signup")).toBe("/my");
    expect(await to("https://evil.example/my")).toBe("/my");
    expect(await to("//evil.example")).toBe("/my");
    expect(await to("/admin")).toBe("/my");
  });

  it("show their form to everybody else, also with a cookie that is no session", async () => {
    expect((await request("/my/login")).status).toBe(200);
    expect((await request("/my/signup")).status).toBe(200);
    const stale = new CookieJar();
    stale.set("platzeo_guest_session", "nothing-behind-this");
    expect((await request("/my/login", { jar: stale })).status).toBe(200);
  });
});

describe("first password of an account that signs in by link", () => {
  const heading = (body: string) => /<h1[^>]*>([^<]*)<\/h1>/.exec(body)?.[1];

  it("mail and page speak of setting a password", async () => {
    const g = await guest({ password: null });
    expect((await request("/api/my/auth/forgot-password", { json: { email: g.email } })).status).toBe(200);
    const mail = await waitForMail({ to: g.email });
    expect(mail.subject).toBe("Passwort festlegen – platzeo");
    expect(mail.html).toContain("Guten Tag Rosa,");
    expect(mail.html).toContain("hat bisher kein Passwort");
    expect(mail.html).not.toContain("zur&uuml;ck");
    const link = new URL(mailLink(mail, "/my/reset-password"));
    const page = await request(`${link.pathname}${link.search}`, { headers: { "accept-language": "de" } });
    expect(heading(page.body)).toBe("Passwort festlegen");

    const token = link.searchParams.get("token")!;
    const set = await request("/api/my/auth/reset-password", { json: { token, password: "mein-erstes-passwort" } });
    expect(set.status, set.body).toBe(200);
    expect((await request("/api/my/auth/login", { json: { email: g.email, password: "mein-erstes-passwort" } })).status).toBe(200);
  });

  it("is English for an English account", async () => {
    const g = await guest({ password: null, locale: "en" });
    await request("/api/my/auth/forgot-password", { json: { email: g.email } });
    const mail = await waitForMail({ to: g.email });
    expect(mail.subject).toBe("Set a password – platzeo");
    const link = new URL(mailLink(mail, "/my/reset-password"));
    const page = await request(`${link.pathname}${link.search}`, { headers: { "accept-language": "en" } });
    expect(heading(page.body)).toBe("Set a password");
  });

  it("an account with a password still gets the reset wording", async () => {
    const g = await guest({ password: "altes-passwort-1" });
    await request("/api/my/auth/forgot-password", { json: { email: g.email } });
    const mail = await waitForMail({ to: g.email });
    expect(mail.subject).toBe("Passwort zurücksetzen – platzeo");
    const link = new URL(mailLink(mail, "/my/reset-password"));
    const page = await request(`${link.pathname}${link.search}`, { headers: { "accept-language": "de" } });
    expect(heading(page.body)).toBe("Neues Passwort festlegen");
  });
});

describe("a login link makes the client address known (S2LO-1)", () => {
  const known = () => db.select().from(schema.rateLimits).where(like(schema.rateLimits.key, "my:login:known:%"));

  it("stores the address the link was opened from, as a password login does", async () => {
    const g = await guest();
    const before = (await known()).length;
    expect((await request("/api/my/auth/magic-link", { json: { email: g.email } })).status).toBe(200);
    const mail = await waitForMail({ to: g.email });
    const token = new URL(mailLink(mail, "/my/magic/")).pathname.split("/").pop()!;

    const ip = "203.0.113.77";
    const expected = `my:login:known:${sha256(`${g.email}\n${ip}`)}`;
    const jar = new CookieJar();
    const res = await request("/api/my/auth/magic-consume", { ip, jar, json: { token } });
    expect(res.status, res.body).toBe(200);
    const rows = await known();
    expect(rows.length).toBe(before + 1);
    expect(rows.map((r) => r.key)).toContain(expected);
  });

  it("a link that is refused makes nothing known", async () => {
    const before = (await known()).length;
    const res = await request("/api/my/auth/magic-consume", { ip: "203.0.113.78", json: { token: "x".repeat(43) } });
    expect(res.status).toBe(400);
    expect((await known()).length).toBe(before);
  });
});

describe("not found inside the guest account (S2GU-01)", () => {
  const GONE = "/my/cards/00000000-0000-4000-8000-000000000000";

  it("is the account's page in German, with the way back to the cards", async () => {
    const g = await guest({ locale: "de" });
    for (const path of [GONE, "/my/gibt-es-nicht", "/my/cards/keine-karte"]) {
      const res = await request(path, { jar: g.jar });
      expect(res.status, path).toBe(404);
      // Next answers a "not found" with a shell and the page as data for the
      // browser; what the browser then shows is checked in tests/e2e and by
      // hand. Here: the account's page is what was sent.
      expect(res.body, path).toContain("my-not-found");
      expect(res.body, path).toContain("Unter dieser Adresse ist in Ihrem Konto nichts zu finden");
      expect(res.body, path).toContain("Alle Karten");
    }
  });

  it("is English for an English account", async () => {
    const g = await guest({ locale: "en" });
    const res = await request(GONE, { jar: g.jar, headers: { "accept-language": "de" } });
    expect(res.status).toBe(404);
    expect(res.body).toContain("my-not-found");
    expect(res.body).toContain("This page does not exist");
    expect(res.body).toContain("There is nothing at this address in your account");
    expect(res.body).toContain("All cards");
    expect(res.body).not.toContain("Unter dieser Adresse");
  });
});
