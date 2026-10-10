import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { login, tryLogin, tryProviderLogin } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail, uniqueSlug } from "../helpers/env";
import { CRON_SECRET } from "../helpers/events";
import { createPlatformAdmin, createUser } from "../helpers/fixtures";
import { request } from "../helpers/http";
import { expectNoMail, mailLink, mailsTo, waitForMail } from "../helpers/mailpit";

const PASSWORD = "Sicheres-Passwort-2026";

const tokenOf = (link: string) => new URL(link).searchParams.get("token")!;

async function verifiedAt(userId: string): Promise<Date | null> {
  const [row] = await db
    .select({ at: schema.users.emailVerifiedAt })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  return row.at;
}

/** A restaurant the platform creates, with a new owner who gets an activation link. */
async function ownerWithActivationLink() {
  const admin = await createPlatformAdmin();
  const jar = await login(admin.email, admin.password);
  const email = uniqueEmail("inhaberin");
  const res = await request("/api/platform/restaurants", {
    method: "POST",
    jar,
    json: { name: "Haus am Markt", slug: uniqueSlug("markt"), city: "Mainz", ownerEmail: email, ownerFirstName: "Ida", ownerLastName: "Inhaberin" },
  });
  expect(res.status, res.body).toBe(201);
  const userId = res.json<{ owner: { userId: string } }>().owner.userId;
  const mail = await waitForMail({ to: email, subject: "Konto aktivieren" });
  return { email, userId, token: tokenOf(mailLink(mail, "/invite?token=")) };
}

beforeAll(async () => {
  await resetDb();
});

describe("the activation link", () => {
  it("signs the owner in after the password is set, and confirms the address", async () => {
    const owner = await ownerWithActivationLink();
    expect(await verifiedAt(owner.userId)).toBeNull();

    const accept = await request("/api/auth/accept-invite", { json: { token: owner.token, password: PASSWORD } });
    expect(accept.status, accept.body).toBe(200);
    const { ticket } = accept.json<{ ticket: string }>();
    expect(typeof ticket).toBe("string");
    expect(await verifiedAt(owner.userId)).not.toBeNull();

    const signedIn = await tryProviderLogin("ticket", { ticket });
    expect(signedIn.user).toMatchObject({ id: owner.userId, email: owner.email });
    // Once only.
    expect((await tryProviderLogin("ticket", { ticket })).ok).toBe(false);
  });

  it("that expired sends a new one from the page, and only while the account is not active", async () => {
    const owner = await ownerWithActivationLink();
    await db
      .update(schema.passwordResetTokens)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.passwordResetTokens.userId, owner.userId));
    expect((await request(`/api/auth/accept-invite?token=${encodeURIComponent(owner.token)}`)).json()).toMatchObject({
      valid: false,
      state: "expired",
    });

    const renew = await request("/api/auth/accept-invite/renew", { json: { token: owner.token } });
    expect(renew.status, renew.body).toBe(200);
    const mail = await waitForMail({ to: owner.email, subject: "Ihr neuer Aktivierungslink für platzeo" });
    const fresh = tokenOf(mailLink(mail, "/invite?token="));
    expect(fresh).not.toBe(owner.token);
    expect((await request("/api/auth/accept-invite", { json: { token: fresh, password: PASSWORD } })).status).toBe(200);

    // Active now: the old link sends nothing any more.
    const late = await request("/api/auth/accept-invite/renew", { json: { token: owner.token } });
    expect(late.status).toBe(409);
    expect(late.json()).toMatchObject({ code: "ALREADY_ACTIVE" });
    expect((await request("/api/auth/accept-invite/renew", { json: { token: "kein-echter-link-0123456789" } })).status).toBe(400);
  });
});

describe("a password reset", () => {
  it("signs the person in with the new password set, and confirms the address", async () => {
    const person = await createUser();
    await db.update(schema.users).set({ emailVerifiedAt: null }).where(eq(schema.users.id, person.user.id));
    expect((await request("/api/auth/forgot-password", { json: { email: person.email } })).status).toBe(200);
    const mail = await waitForMail({ to: person.email, subject: "Passwort zurücksetzen" });
    const token = tokenOf(mailLink(mail, "/reset-password?token="));

    const reset = await request("/api/auth/reset-password", { json: { token, password: PASSWORD } });
    expect(reset.status, reset.body).toBe(200);
    const signedIn = await tryProviderLogin("ticket", { ticket: reset.json<{ ticket: string }>().ticket });
    expect(signedIn.user).toMatchObject({ id: person.user.id });
    expect(await verifiedAt(person.user.id)).not.toBeNull();
  });
});

describe("a login code by mail", () => {
  async function requestCode(email: string): Promise<string> {
    const res = await request("/api/auth/login-code", { json: { email } });
    expect(res.status, res.body).toBe(200);
    const mail = await waitForMail({ to: email, subject: "Ihr Anmeldecode" });
    return /(\d{6})/.exec(mail.subject)![1];
  }

  it("signs in once with the six digits from the mail and confirms the address", async () => {
    const person = await createUser();
    await db.update(schema.users).set({ emailVerifiedAt: null }).where(eq(schema.users.id, person.user.id));
    const code = await requestCode(person.email);
    const wrong = code === "000000" ? "111111" : "000000";

    expect((await tryProviderLogin("email-code", { email: person.email, code: wrong })).ok).toBe(false);
    const signedIn = await tryProviderLogin("email-code", { email: person.email.toUpperCase(), code });
    expect(signedIn.user).toMatchObject({ id: person.user.id });
    expect(await verifiedAt(person.user.id)).not.toBeNull();
    expect((await tryProviderLogin("email-code", { email: person.email, code })).ok).toBe(false);
  });

  it("answers an address without an account the same way and sends nothing", async () => {
    const nobody = uniqueEmail("niemand");
    const res = await request("/api/auth/login-code", { json: { email: nobody } });
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({ ok: true, minutes: 10 });
    await expectNoMail(nobody);
  });

  it("a newer code replaces the older one", async () => {
    const person = await createUser();
    const first = await requestCode(person.email);
    expect((await request("/api/auth/login-code", { json: { email: person.email } })).status).toBe(200);
    let second = first;
    for (let i = 0; i < 60 && second === first; i++) {
      const codes = (await mailsTo(person.email)).map((m) => /(\d{6})/.exec(m.subject)?.[1]);
      second = codes.find((c) => c && c !== first) ?? first;
      if (second === first) await new Promise((resolve) => setTimeout(resolve, 250));
    }
    expect(second).not.toBe(first);
    expect((await tryProviderLogin("email-code", { email: person.email, code: first })).ok).toBe(false);
    expect((await tryProviderLogin("email-code", { email: person.email, code: second })).ok).toBe(true);
  });

  it("stops after five wrong tries, even for the right code", async () => {
    const person = await createUser();
    const code = await requestCode(person.email);
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) {
      expect((await tryProviderLogin("email-code", { email: person.email, code: wrong })).ok).toBe(false);
    }
    const blocked = await tryProviderLogin("email-code", { email: person.email, code });
    expect(blocked.ok).toBe(false);
    expect(blocked.location ?? "").toContain("rate_limited");
    // The password still works.
    expect((await tryLogin(person.email, person.password)).ok).toBe(true);
  });
});

describe("a signup that never confirms its address", () => {
  it("is removed by the nightly job after seven days, and only then", async () => {
    const fresh = { email: uniqueEmail("frisch"), slug: uniqueSlug("frisch") };
    const stale = { email: uniqueEmail("alt"), slug: uniqueSlug("alt") };
    const confirmed = { email: uniqueEmail("bestaetigt"), slug: uniqueSlug("bestaetigt") };
    const ids: Record<string, { userId: string; restaurantId: string; orgId: string }> = {};
    for (const [key, who] of Object.entries({ fresh, stale, confirmed })) {
      const res = await request("/api/signup", {
        json: { firstName: "Nora", lastName: "Neu", email: who.email, password: PASSWORD, restaurantName: "Haus", slug: who.slug },
      });
      expect(res.status, res.body).toBe(201);
      const { userId, restaurantId } = res.json<{ userId: string; restaurantId: string }>();
      const [user] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
      ids[key] = { userId, restaurantId, orgId: user.orgId! };
    }
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    for (const key of ["stale", "confirmed"]) {
      await db.update(schema.users).set({ createdAt: eightDaysAgo }).where(eq(schema.users.id, ids[key].userId));
      await db.update(schema.organisations).set({ createdAt: eightDaysAgo }).where(eq(schema.organisations.id, ids[key].orgId));
    }
    await db.update(schema.users).set({ emailVerifiedAt: new Date() }).where(eq(schema.users.id, ids.confirmed.userId));

    const res = await request("/api/cron/billing?job=nightly", { headers: { Authorization: `Bearer ${CRON_SECRET}` } });
    expect(res.status, res.body).toBe(200);
    expect(res.json<{ unconfirmedSignupsRemoved: number }>().unconfirmedSignupsRemoved).toBeGreaterThanOrEqual(1);

    const restaurantOf = async (key: string) =>
      db.select().from(schema.restaurants).where(eq(schema.restaurants.id, ids[key].restaurantId));
    expect(await restaurantOf("stale")).toEqual([]);
    expect(await db.select().from(schema.users).where(eq(schema.users.id, ids.stale.userId))).toEqual([]);
    expect(await db.select().from(schema.organisations).where(eq(schema.organisations.id, ids.stale.orgId))).toEqual([]);
    expect(await restaurantOf("fresh")).toHaveLength(1);
    expect(await restaurantOf("confirmed")).toHaveLength(1);

    // The address of the removed signup can be used again.
    const again = await request("/api/signup", {
      json: { firstName: "Nora", lastName: "Neu", email: stale.email, password: PASSWORD, restaurantName: "Haus", slug: stale.slug },
    });
    expect(again.status, again.body).toBe(201);
  });
});
