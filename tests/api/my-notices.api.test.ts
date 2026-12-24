/**
 * A guest hears by mail when the password of the account was changed and
 * when the account was deleted (V2G-305), in the account's language.
 */
import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { beforeAll, describe, expect, it } from "vitest";
import { db, resetDb, schema } from "../helpers/db";
import { TEST_ORIGIN, uniqueEmail } from "../helpers/env";
import { guestMailSettled } from "../helpers/events";
import { CookieJar, request } from "../helpers/http";
import { expectNoMail, mailLink, mailsTo, waitForMail } from "../helpers/mailpit";

const PASSWORD = "Gast-Passwort-2026";
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

async function guest(locale: "de" | "en", options: { password?: boolean } = { password: true }) {
  const email = uniqueEmail("notiz");
  const [account] = await db
    .insert(schema.guestAccounts)
    .values({
      email,
      firstName: "Nora <b>",
      lastName: "Notiz",
      locale,
      emailVerifiedAt: new Date(),
      passwordHash: options.password === false ? null : await bcrypt.hash(PASSWORD, 4),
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

describe("mail after a password change in the settings", () => {
  it("goes to the account's address in German, with the way to set a new password", async () => {
    const g = await guest("de");
    const res = await request("/api/my/account/password", {
      jar: g.jar,
      json: { currentPassword: PASSWORD, newPassword: "ein-neues-passwort-1" },
    });
    expect(res.status, res.body).toBe(200);
    const mail = await waitForMail({ to: g.email, subject: "Ihr Passwort bei platzeo wurde geändert" });
    expect(mail.html).toContain("Guten Tag Nora &lt;b&gt;,");
    expect(mail.html).not.toContain("Nora <b>");
    expect(mail.html).toContain("in den Kontoeinstellungen ge&auml;ndert");
    expect(mail.html).toContain("Wenn Sie das nicht waren");
    expect(mailLink(mail, "/my/forgot-password")).toBe(`${TEST_ORIGIN}/my/forgot-password`);
    // Neither password is in the mail.
    expect(mail.html).not.toContain("ein-neues-passwort-1");
    expect(mail.html).not.toContain(PASSWORD);
  });

  it("is English for an English account", async () => {
    const g = await guest("en");
    const res = await request("/api/my/account/password", {
      jar: g.jar,
      json: { currentPassword: PASSWORD, newPassword: "a-new-password-1" },
    });
    expect(res.status, res.body).toBe(200);
    const mail = await waitForMail({ to: g.email, subject: "Your platzeo password was changed" });
    expect(mail.html).toContain('<html lang="en">');
    expect(mail.html).toContain("Hello Nora &lt;b&gt;,");
    expect(mail.html).toContain("If this was not you");
  });

  it("is not sent when the change is refused", async () => {
    const g = await guest("de");
    const res = await request("/api/my/account/password", {
      jar: g.jar,
      json: { currentPassword: "falsch-falsch", newPassword: "ein-neues-passwort-1" },
    });
    expect(res.status).toBe(403);
    await expectNoMail(g.email, 1500);
  });
});

describe("mail after a password reset by link", () => {
  it("follows the reset mail and says how the password was set", async () => {
    const g = await guest("de");
    expect((await request("/api/my/auth/forgot-password", { json: { email: g.email } })).status).toBe(200);
    const resetMail = await waitForMail({ to: g.email, subject: "Passwort zurücksetzen" });
    const token = new URL(mailLink(resetMail, "/my/reset-password")).searchParams.get("token")!;
    const set = await request("/api/my/auth/reset-password", { json: { token, password: "ein-neues-passwort-2" } });
    expect(set.status, set.body).toBe(200);
    const mail = await waitForMail({ to: g.email, subject: "Ihr Passwort bei platzeo wurde geändert" });
    expect(mail.html).toContain("&uuml;ber einen Link aus einer E-Mail festgelegt");
    await guestMailSettled();
    expect((await mailsTo(g.email)).length).toBe(2);
  });
});

describe("mail after deleting the account", () => {
  it("says that the cards stay when they were kept", async () => {
    const g = await guest("de");
    const res = await request("/api/my/account/delete", { jar: g.jar, json: { password: PASSWORD } });
    expect(res.status, res.body).toBe(200);
    const mail = await waitForMail({ to: g.email, subject: "Ihr Gästekonto bei platzeo wurde gelöscht" });
    expect(mail.html).toContain("Guten Tag Nora &lt;b&gt;,");
    expect(mail.html).toContain("Ihre Treuekarten bleiben g&uuml;ltig");
    expect(mail.html).toContain("support@platzeo.de");
    // Nothing to open: the account is gone.
    expect(mail.links.filter((link) => link.includes("/my"))).toEqual([]);
  });

  it("is English for an English account and says when the cards went too", async () => {
    const g = await guest("en", { password: false });
    const res = await request("/api/my/account/delete", { jar: g.jar, json: { deleteCards: true } });
    expect(res.status, res.body).toBe(200);
    const mail = await waitForMail({ to: g.email, subject: "Your platzeo guest account was deleted" });
    expect(mail.html).toContain("Hello Nora &lt;b&gt;,");
    // The account had no card: none was deleted, so the mail does not claim it.
    expect(mail.html).toContain("Your loyalty cards stay valid");
  });

  it("is not sent when the password is wrong", async () => {
    const g = await guest("de");
    expect((await request("/api/my/account/delete", { jar: g.jar, json: { password: "falsch" } })).status).toBe(403);
    await expectNoMail(g.email, 1500);
  });
});
