/**
 * Signing up for a guest account must not tell whether the address has one
 * already (G-35): the answer for a known address has the same body and the
 * same headers as the answer for a new one, the cookie included.
 */
import bcrypt from "bcryptjs";
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { CookieJar, request, type TestResponse } from "../helpers/http";
import { mailLink, mailsTo, waitForMail } from "../helpers/mailpit";

const SIGNUP_COOKIE = "platzeo_guest_signup";
const SESSION_COOKIE = "platzeo_guest_session";

const signup = (email: string, password: string | undefined, jar?: CookieJar) =>
  request("/api/my/auth/signup", {
    jar,
    json: { email, firstName: "Gesa", lastName: "Gleich", ...(password ? { password } : {}) },
  });

async function account(values: { verified: boolean; password?: string }) {
  const email = uniqueEmail("gleich");
  const [row] = await db
    .insert(schema.guestAccounts)
    .values({
      email,
      firstName: "Gesa",
      lastName: "Gleich",
      emailVerifiedAt: values.verified ? new Date() : null,
      passwordHash: values.password ? await bcrypt.hash(values.password, 12) : null,
    })
    .returning();
  return row;
}

const row = async (id: string) =>
  (await db.select().from(schema.guestAccounts).where(eq(schema.guestAccounts.id, id)))[0];

/** What a caller can compare: status, body, header names, the cookie's shape. */
function shape(res: TestResponse) {
  const cookie = res.setCookies.find((c) => c.startsWith(`${SIGNUP_COOKIE}=`)) ?? "";
  const [pair, ...attributes] = cookie.split(";").map((part) => part.trim());
  return {
    status: res.status,
    body: res.body,
    headers: Object.keys(res.headers)
      .filter((name) => !["date", "content-length", "etag"].includes(name))
      .sort(),
    // The login wrapper of proxy.ts adds its own cookies to both answers alike.
    otherCookies: res.setCookies.filter((c) => !c.startsWith(`${SIGNUP_COOKIE}=`)).map((c) => c.split("=")[0]).sort(),
    cookies: res.setCookies.filter((c) => c.startsWith(`${SIGNUP_COOKIE}=`)).length,
    valueLength: pair.slice(SIGNUP_COOKIE.length + 1).length,
    attributes: attributes.map((a) => a.toLowerCase().replace(/^expires=.*/, "expires")).sort(),
  };
}

beforeAll(async () => {
  await resetDb();
}, 120_000);

describe("sign-up answer for a known and an unknown address (G-35)", () => {
  it("is the same with a password: body, header names and the cookie's shape", async () => {
    const fresh = shape(await signup(uniqueEmail("neu"), "ein-passwort-1"));
    expect(fresh.status).toBe(200);
    expect(fresh.cookies).toBe(1);
    expect(fresh.valueLength).toBe(43);

    const withPassword = await account({ verified: true, password: "das-echte-passwort" });
    const linkOnly = await account({ verified: true });
    const unverified = await account({ verified: false, password: "noch-ein-passwort" });
    for (const known of [withPassword, linkOnly, unverified]) {
      expect(shape(await signup(known.email, "ein-passwort-1")), known.email).toEqual(fresh);
    }
    // Nothing about the known accounts changed.
    expect((await row(withPassword.id)).passwordHash).toBe(withPassword.passwordHash);
    expect((await row(linkOnly.id)).passwordHash).toBeNull();
    expect((await row(unverified.id)).passwordHash).toBe(unverified.passwordHash);
  });

  it("is the same without a password: no cookie either way", async () => {
    const fresh = shape(await signup(uniqueEmail("neu"), undefined));
    const known = await account({ verified: true, password: "das-echte-passwort" });
    expect(fresh.cookies).toBe(0);
    expect(shape(await signup(known.email, undefined))).toEqual(fresh);
  });

  it("the cookie for a known address proves nothing: a stranger's password does not survive", async () => {
    // Somebody registered the address with a password of their own; it was
    // never confirmed. The owner signs up with another password.
    const known = await account({ verified: false, password: "passwort-des-fremden" });
    const jar = new CookieJar();
    expect((await signup(known.email, "passwort-der-inhaberin", jar)).status).toBe(200);
    expect(jar.get(SIGNUP_COOKIE)).toBeDefined();

    const mail = await waitForMail({ to: known.email });
    const link = new URL(mailLink(mail, "/my/magic/"));
    const token = link.pathname.split("/").pop()!;
    const purpose = link.searchParams.get("purpose") ?? undefined;
    const consumed = await request("/api/my/auth/magic-consume", { jar, json: { token, purpose } });
    expect(consumed.status, consumed.body).toBe(200);
    expect(jar.get(SESSION_COOKIE)).toBeDefined();

    const after = await row(known.id);
    expect(after.emailVerifiedAt).not.toBeNull();
    expect(after.passwordHash).toBeNull();
  });

  it("a guest who signs up again with the same password before confirming keeps it", async () => {
    const email = uniqueEmail("zweimal");
    const jar = new CookieJar();
    expect((await signup(email, "mein-passwort-22", jar)).status).toBe(200);
    await waitForMail({ to: email });

    // The mail did not arrive (or so it seemed): the same form again, in a
    // browser that has lost the first cookie.
    const again = new CookieJar();
    expect((await signup(email, "mein-passwort-22", again)).status).toBe(200);
    const [created] = await db.select().from(schema.guestAccounts).where(eq(schema.guestAccounts.email, email));
    const tokens = await db
      .select()
      .from(schema.guestAuthTokens)
      .where(eq(schema.guestAuthTokens.accountId, created.id));
    expect(tokens.map((t) => t.purpose)).toEqual(["verify", "verify"]);

    // The second mail's link, opened in the second browser.
    let inbox = await mailsTo(email);
    for (let i = 0; i < 20 && inbox.length < 2; i++) {
      await new Promise((r) => setTimeout(r, 250));
      inbox = await mailsTo(email);
    }
    expect(inbox.length).toBe(2);
    const newest = [...inbox].sort((a, b) => b.date.getTime() - a.date.getTime())[0];
    const link = new URL(mailLink(newest, "/my/magic/"));
    expect(link.searchParams.get("purpose")).toBe("verify");
    const token = link.pathname.split("/").pop()!;
    const consumed = await request("/api/my/auth/magic-consume", { jar: again, json: { token, purpose: "verify" } });
    expect(consumed.status, consumed.body).toBe(200);
    expect(consumed.json()).toMatchObject({ ok: true, passwordDropped: false });

    const after = await row(created.id);
    expect(after.emailVerifiedAt).not.toBeNull();
    expect(after.passwordHash).toBe(created.passwordHash);
    const login = await request("/api/my/auth/login", { json: { email, password: "mein-passwort-22" } });
    expect(login.status).toBe(200);
  });
});

describe("a confirmation link that drops the chosen password says so (S2LO-2)", () => {
  const NOTICE = "Aus Sicherheitsgründen gilt das Passwort, das bei der Registrierung gewählt wurde, nicht mehr.";

  it("tells the link's page, and /my shows the notice with the way to set a password once", async () => {
    const email = uniqueEmail("anderer-browser");
    expect((await signup(email, "gewaehltes-passwort-7", new CookieJar())).status).toBe(200);
    const link = new URL(mailLink(await waitForMail({ to: email }), "/my/magic/"));
    const token = link.pathname.split("/").pop()!;

    // Opened in another browser: no sign-up cookie.
    const other = new CookieJar();
    const consumed = await request("/api/my/auth/magic-consume", {
      jar: other,
      json: { token, purpose: link.searchParams.get("purpose") ?? undefined },
    });
    expect(consumed.status, consumed.body).toBe(200);
    expect(consumed.json()).toMatchObject({ ok: true, passwordDropped: true });
    const [created] = await db.select().from(schema.guestAccounts).where(eq(schema.guestAccounts.email, email));
    expect(created.passwordHash).toBeNull();

    // The link's page sends the guest to /my with the notice.
    const page = await request("/my?notice=password-dropped", { jar: other });
    expect(page.status).toBe(200);
    expect(page.body).toContain(NOTICE);
    expect(page.body).toContain('href="/my/settings#password"');
    // Without the parameter (a reload after the page removed it) it is gone.
    expect((await request("/my", { jar: other })).body).not.toContain(NOTICE);

    // The settings show how to set one.
    const settings = await request("/my/settings", { jar: other });
    expect(settings.body).toContain('id="password"');
    expect(settings.body).toContain("Passwort festlegen");
  });
});
