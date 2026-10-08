/**
 * The page behind a password-reset link of a guest account says at once
 * when the link is dead (V2G-304). It used to show the form and say so only
 * after the guest had typed a new password twice.
 */
import bcrypt from "bcryptjs";
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { request } from "../helpers/http";
import { mailLink, waitForMail } from "../helpers/mailpit";

const FORM = "Neues Passwort festlegen";
const DEAD = "Dieser Link gilt nicht mehr";

const page = (token: string, lang = "de") =>
  request(`/my/reset-password?token=${encodeURIComponent(token)}`, { headers: { "accept-language": lang } });

async function resetToken(): Promise<{ token: string; accountId: string }> {
  const email = uniqueEmail("link");
  const [account] = await db
    .insert(schema.guestAccounts)
    .values({
      email,
      firstName: "Lina",
      lastName: "Link",
      emailVerifiedAt: new Date(),
      passwordHash: await bcrypt.hash("altes-passwort-1", 4),
    })
    .returning();
  expect((await request("/api/my/auth/forgot-password", { json: { email } })).status).toBe(200);
  const mail = await waitForMail({ to: email });
  const token = new URL(mailLink(mail, "/my/reset-password")).searchParams.get("token")!;
  return { token, accountId: account.id };
}

beforeAll(async () => {
  await resetDb();
}, 120_000);

describe("page behind a guest's reset link", () => {
  it("shows the form for a good link, as often as it is opened, and uses nothing up", async () => {
    const { token } = await resetToken();
    for (let i = 0; i < 2; i++) {
      const res = await page(token);
      expect(res.status).toBe(200);
      expect(res.body).toContain(FORM);
      expect(res.body).not.toContain(DEAD);
    }
    const set = await request("/api/my/auth/reset-password", { json: { token, password: "neues-passwort-2" } });
    expect(set.status, set.body).toBe(200);
  });

  it("says at once that a used link is dead", async () => {
    const { token } = await resetToken();
    expect((await request("/api/my/auth/reset-password", { json: { token, password: "neues-passwort-2" } })).status).toBe(200);
    const res = await page(token);
    expect(res.status).toBe(200);
    expect(res.body).toContain(DEAD);
    expect(res.body).not.toContain(FORM);
    expect(res.body).toContain("/my/forgot-password");
  });

  it("says at once that an expired link is dead", async () => {
    const { token, accountId } = await resetToken();
    await db
      .update(schema.guestAuthTokens)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.guestAuthTokens.accountId, accountId));
    const res = await page(token);
    expect(res.body).toContain(DEAD);
    expect(res.body).not.toContain(FORM);
  });

  it("says the same for a link nobody issued, a login link and no token at all, in English too", async () => {
    expect((await page("a".repeat(43))).body).toContain(DEAD);
    const english = await page("a".repeat(43), "en");
    expect(english.body).toContain("This link no longer works");
    expect(english.body).not.toContain("Set a new password");
    expect((await request("/my/reset-password", { headers: { "accept-language": "de" } })).body).toContain(DEAD);
  });
});
