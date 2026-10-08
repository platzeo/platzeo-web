/**
 * A guest's own data in the guest account (finding ORG-010): the export of
 * everything that hangs on the account (GET /api/my/account/export) and
 * deleting the account (POST /api/my/account/delete), and changing the
 * password in the settings (POST /api/my/account/password, G-35).
 *
 * The world: restaurants A1 and B1 of two organisations. The guest has a
 * guest row with a reservation and a loyalty card at A1, linked to the
 * account. B1 has a guest with the same address that is NOT linked.
 */
import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { CookieJar, request } from "../helpers/http";
import { buildRolesWorld, type RolesWorld } from "../helpers/roles";
import { todayStr } from "@/lib/dates";

const GUEST_COOKIE = "platzeo_guest_session";
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const PASSWORD = "Gast-Passwort-2026";

let world: RolesWorld;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** An account with a session, a linked guest row at A1 with a reservation and a card. */
async function guestWithData(options: { password?: boolean; sessionAgeMs?: number } = {}) {
  const email = uniqueEmail("konto");
  const [account] = await db
    .insert(schema.guestAccounts)
    .values({
      email,
      firstName: "Greta",
      lastName: "Gastkonto",
      phone: "+49 30 5550100",
      emailVerifiedAt: new Date(),
      passwordHash: options.password ? await bcrypt.hash(PASSWORD, 4) : null,
    })
    .returning();

  const value = randomBytes(48).toString("base64url");
  await db.insert(schema.guestSessions).values({
    accountId: account.id,
    token: sha256(value),
    expiresAt: new Date(Date.now() + 3_600_000),
    createdAt: new Date(Date.now() - (options.sessionAgeMs ?? 0)),
  });
  const jar = new CookieJar();
  jar.set(GUEST_COOKIE, value);

  const restaurantId = world.a1.restaurant.id;
  const [guest] = await db
    .insert(schema.guests)
    .values({
      restaurantId,
      firstName: "Greta",
      lastName: "Gastkonto",
      email,
      phone: "+49 30 5550100",
      notes: "Interne Notiz des Restaurants",
      accountId: account.id,
    })
    .returning();
  await db.insert(schema.reservations).values({
    restaurantId,
    guestId: guest.id,
    tableId: world.a1.table.id,
    date: todayStr(),
    time: "19:00",
    partySize: 2,
    durationMinutes: 90,
    status: "confirmed",
    notes: "Fensterplatz bitte",
  });
  const [card] = await db
    .insert(schema.loyaltyCards)
    .values({
      programId: world.a1.program.id,
      guestId: guest.id,
      accountId: account.id,
      cardNumber: `K-${randomBytes(4).toString("hex")}`,
      qrToken: randomBytes(24).toString("base64url"),
      stampCount: 4,
      adminNotes: "Nur für das Team",
    })
    .returning();
  await db.insert(schema.loyaltyTransactions).values({ cardId: card.id, type: "earn", delta: 1, note: "Besuch" });

  // Same address at another restaurant, not linked to the account.
  await db.insert(schema.guests).values({
    restaurantId: world.b1.restaurant.id,
    firstName: "Greta",
    lastName: "Fremd",
    email,
    phone: "",
  });

  return { account, jar, guest, card, email };
}

const accountRow = async (id: string) =>
  (await db.select().from(schema.guestAccounts).where(eq(schema.guestAccounts.id, id)))[0];

beforeAll(async () => {
  await resetDb();
  world = await buildRolesWorld();
}, 120_000);

describe("export of the guest's own data", () => {
  it("needs a session", async () => {
    expect((await request("/api/my/account/export")).status).toBe(401);
  });

  it("is a JSON file with the account and what each linked restaurant holds", async () => {
    const g = await guestWithData();
    const res = await request("/api/my/account/export", { jar: g.jar });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("application/json");
    expect(res.headers["content-disposition"]).toMatch(/attachment; filename="platzeo-meine-daten-\d{4}-\d{2}-\d{2}\.json"/);

    const data = res.json<Json>();
    expect(data.konto).toMatchObject({ email: g.email, vorname: "Greta", nachname: "Gastkonto", passwortGesetzt: false });
    expect(data.restaurants).toHaveLength(1);
    const a1 = data.restaurants[0];
    expect(a1.restaurant).toBe(world.a1.restaurant.name);
    expect(a1.reservierungen).toHaveLength(1);
    expect(a1.reservierungen[0]).toMatchObject({ uhrzeit: "19:00", personen: 2, notizen: "Fensterplatz bitte" });
    expect(a1.treuekarten).toHaveLength(1);
    expect(a1.treuekarten[0]).toMatchObject({ kartennummer: g.card.cardNumber, stempel: 4 });
    expect(a1.treuekarten[0].buchungen).toHaveLength(1);
  });

  it("leaves out the restaurant's internal notes, secrets and other people's rows", async () => {
    const g = await guestWithData({ password: true });
    const res = await request("/api/my/account/export", { jar: g.jar });
    expect(res.body).not.toContain("Interne Notiz des Restaurants");
    expect(res.body).not.toContain("Nur für das Team");
    expect(res.body).not.toContain(g.card.qrToken);
    expect(res.body).not.toContain("$2"); // no password hash
    // The unlinked guest row at B1 with the same address is not this account's.
    expect(res.body).not.toContain("Fremd");
    expect(res.body).not.toContain(world.b1.restaurant.name);
    // Nothing of the guest the world seeded at A1.
    expect(res.body).not.toContain(world.a1.guest.email);
  });
});

describe("deleting the guest account", () => {
  const remove = (jar: CookieJar, json: unknown = {}) =>
    request("/api/my/account/delete", { method: "POST", jar, json });

  it("needs a session", async () => {
    expect((await request("/api/my/account/delete", { method: "POST", json: {} })).status).toBe(401);
  });

  it("asks an account with a password for the password", async () => {
    const g = await guestWithData({ password: true });
    const none = await remove(g.jar);
    expect(none.status).toBe(403);
    expect(none.json<Json>().error).toBe("wrong_password");
    expect((await remove(g.jar, { password: "falsch-falsch" })).status).toBe(403);
    expect(await accountRow(g.account.id)).toBeTruthy();

    const ok = await remove(g.jar, { password: PASSWORD });
    expect(ok.status, ok.body).toBe(200);
    expect(await accountRow(g.account.id)).toBeUndefined();
  });

  it("asks an account without a password for a fresh sign-in", async () => {
    const old = await guestWithData({ sessionAgeMs: 20 * 60_000 });
    const res = await remove(old.jar);
    expect(res.status).toBe(403);
    expect(res.json<Json>().error).toBe("fresh_login_required");
    expect(await accountRow(old.account.id)).toBeTruthy();

    const fresh = await guestWithData({ sessionAgeMs: 60_000 });
    expect((await remove(fresh.jar)).status).toBe(200);
    expect(await accountRow(fresh.account.id)).toBeUndefined();
  });

  it("ends every session, unlinks the guest rows and keeps the loyalty card usable", async () => {
    const g = await guestWithData({ sessionAgeMs: 0 });
    const res = await remove(g.jar);
    expect(res.status).toBe(200);
    expect(res.json<Json>()).toMatchObject({ ok: true, cardsDeleted: 0 });

    expect(await db.select().from(schema.guestSessions).where(eq(schema.guestSessions.accountId, g.account.id))).toHaveLength(0);
    // The old cookie is worth nothing any more.
    expect((await request("/api/my/account/export", { jar: g.jar })).status).toBe(401);

    const [guest] = await db.select().from(schema.guests).where(eq(schema.guests.id, g.guest.id));
    expect(guest).toMatchObject({ accountId: null, firstName: "Greta" });
    const [card] = await db.select().from(schema.loyaltyCards).where(eq(schema.loyaltyCards.id, g.card.id));
    expect(card).toMatchObject({ accountId: null, stampCount: 4, status: "active" });
    expect(
      await db.select().from(schema.reservations).where(eq(schema.reservations.guestId, g.guest.id)),
    ).toHaveLength(1);
  });

  it("deletes the loyalty cards too when the guest asks for it, and tells the restaurant", async () => {
    const g = await guestWithData({ sessionAgeMs: 0 });
    const res = await remove(g.jar, { deleteCards: true });
    expect(res.status, res.body).toBe(200);
    expect(res.json<Json>().cardsDeleted).toBe(1);

    expect(await db.select().from(schema.loyaltyCards).where(eq(schema.loyaltyCards.id, g.card.id))).toHaveLength(0);
    expect(
      await db.select().from(schema.loyaltyTransactions).where(eq(schema.loyaltyTransactions.cardId, g.card.id)),
    ).toHaveLength(0);
    // The guest row and the reservation stay with the restaurant.
    expect(await db.select().from(schema.guests).where(eq(schema.guests.id, g.guest.id))).toHaveLength(1);
    const entries = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, g.card.id));
    expect(entries.map((e) => e.action)).toContain("loyalty.card.deleted");
  });
});

describe("changing the password in the guest settings", () => {
  const NEW_PASSWORD = "Neues-Passwort-2027";
  const change = (jar: CookieJar | undefined, json: unknown) =>
    request("/api/my/account/password", { method: "POST", jar, json });
  const login = (email: string, password: string, jar?: CookieJar) =>
    request("/api/my/auth/login", { json: { email, password }, jar });
  const signedIn = async (jar: CookieJar) =>
    (await request("/api/my/account", { method: "PATCH", jar, json: { firstName: "Greta", lastName: "Gastkonto" } })).status === 200;
  const hashOf = async (id: string) => (await accountRow(id)).passwordHash;
  const auditOf = (id: string) => db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, id));

  it("needs a session", async () => {
    const res = await change(undefined, { currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
    expect(res.status).toBe(401);
  });

  it("sets the new password, keeps this browser signed in and ends every other session and open link", async () => {
    const g = await guestWithData({ password: true });
    const elsewhere = new CookieJar();
    expect((await login(g.email, PASSWORD, elsewhere)).status).toBe(200);
    // A sign-in link that is still open when the password changes.
    await db.insert(schema.guestAuthTokens).values({
      accountId: g.account.id,
      token: sha256(`offener-link-${g.account.id}`),
      purpose: "magic",
      expiresAt: new Date(Date.now() + 600_000),
    });
    const cookieBefore = g.jar.get(GUEST_COOKIE);

    const res = await change(g.jar, { currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
    expect(res.status, res.body).toBe(200);
    expect(res.json<Json>()).toEqual({ ok: true });

    // This browser got a new session and goes on working.
    expect(g.jar.get(GUEST_COOKIE)).toBeDefined();
    expect(g.jar.get(GUEST_COOKIE)).not.toBe(cookieBefore);
    expect(await signedIn(g.jar)).toBe(true);
    // The other device is signed out, and so is the cookie this browser had before.
    expect(await signedIn(elsewhere)).toBe(false);
    const stale = new CookieJar();
    stale.set(GUEST_COOKIE, cookieBefore!);
    expect(await signedIn(stale)).toBe(false);

    expect((await login(g.email, PASSWORD)).status).toBe(401);
    expect((await login(g.email, NEW_PASSWORD)).status).toBe(200);

    const links = await db.select().from(schema.guestAuthTokens).where(eq(schema.guestAuthTokens.accountId, g.account.id));
    expect(links).toHaveLength(1);
    expect(links[0].usedAt).not.toBeNull();

    const entries = await auditOf(g.account.id);
    expect(entries.map((e) => e.action)).toEqual(["auth.password_changed"]);
    expect(entries[0].actorKind).toBe("guest");
    expect(entries[0].restaurantId).toBeNull();
    const text = JSON.stringify(entries[0]);
    expect(text).not.toContain(g.email);
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toContain(NEW_PASSWORD);
  });

  it("refuses a wrong current password and changes nothing", async () => {
    const g = await guestWithData({ password: true });
    const elsewhere = new CookieJar();
    expect((await login(g.email, PASSWORD, elsewhere)).status).toBe(200);
    const before = await hashOf(g.account.id);

    const res = await change(g.jar, { currentPassword: "falsch-falsch", newPassword: NEW_PASSWORD });
    expect(res.status).toBe(403);
    expect(res.json<Json>().error).toBe("wrong_password");
    expect(await hashOf(g.account.id)).toBe(before);
    expect(await signedIn(g.jar)).toBe(true);
    expect(await signedIn(elsewhere)).toBe(true);
    expect(await auditOf(g.account.id)).toHaveLength(0);
  });

  it("refuses the current password as the new one and leaves the other sessions alone", async () => {
    const g = await guestWithData({ password: true });
    const elsewhere = new CookieJar();
    expect((await login(g.email, PASSWORD, elsewhere)).status).toBe(200);
    const before = await hashOf(g.account.id);

    const res = await change(g.jar, { currentPassword: PASSWORD, newPassword: PASSWORD });
    expect(res.status).toBe(400);
    expect(res.json<Json>()).toMatchObject({ error: "password_unchanged", field: "newPassword" });
    expect(await hashOf(g.account.id)).toBe(before);
    expect(await signedIn(elsewhere)).toBe(true);
    expect(await signedIn(g.jar)).toBe(true);
  });

  it("applies the rule of sign-up and reset to the new password and names the field", async () => {
    const g = await guestWithData({ password: true });
    const before = await hashOf(g.account.id);
    const cases: [unknown, string][] = [
      [{ currentPassword: PASSWORD, newPassword: "kurz123" }, "newPassword"],
      [{ currentPassword: PASSWORD, newPassword: "x".repeat(201) }, "newPassword"],
      [{ currentPassword: PASSWORD }, "newPassword"],
      [{ currentPassword: "", newPassword: NEW_PASSWORD }, "currentPassword"],
      [{ newPassword: NEW_PASSWORD }, "currentPassword"],
      [{ currentPassword: 5, newPassword: { a: 1 } }, "currentPassword"],
    ];
    for (const [json, field] of cases) {
      const res = await change(g.jar, json);
      expect(res.status, JSON.stringify(json).slice(0, 80)).toBe(400);
      expect(res.json<Json>()).toEqual({ error: "validation", field });
    }
    for (const body of ["null", "[]", '"x"', "{broken"]) {
      const res = await request("/api/my/account/password", {
        method: "POST",
        jar: g.jar,
        body,
        headers: { "content-type": "application/json" },
      });
      expect(res.status, body).toBe(400);
    }
    expect(await hashOf(g.account.id)).toBe(before);
    // None of these counted as a try at the current password, and eight characters are enough.
    const ok = await change(g.jar, { currentPassword: PASSWORD, newPassword: "acht-888" });
    expect(ok.status, ok.body).toBe(200);
  });

  it("sends an account without a password to the reset mail instead", async () => {
    const g = await guestWithData();
    const res = await change(g.jar, { currentPassword: "irgendwas", newPassword: NEW_PASSWORD });
    expect(res.status).toBe(409);
    expect(res.json<Json>().error).toBe("no_password");
    expect(await hashOf(g.account.id)).toBeNull();
    expect(await signedIn(g.jar)).toBe(true);
  });

  it("stops guessing the current password after five tries, also with the right one", async () => {
    const g = await guestWithData({ password: true });
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      statuses.push((await change(g.jar, { currentPassword: `geraten-${i}`, newPassword: NEW_PASSWORD })).status);
    }
    expect(statuses).toEqual([403, 403, 403, 403, 403, 429]);
    const blocked = await change(g.jar, { currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
    expect(blocked.status).toBe(429);
    expect(blocked.json<Json>().error).toBe("too_many_requests");
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    expect((await login(g.email, PASSWORD)).status).toBe(200);
    // Another account is not held up by it.
    const other = await guestWithData({ password: true });
    expect((await change(other.jar, { currentPassword: PASSWORD, newPassword: NEW_PASSWORD })).status).toBe(200);
  });

  it("the settings page offers the form, or the link for an account without a password, in both languages", async () => {
    const withPassword = await guestWithData({ password: true });
    const de = await request("/my/settings", { jar: withPassword.jar });
    expect(de.status).toBe(200);
    expect(de.body).toContain("Aktuelles Passwort");
    expect(de.body).not.toContain("Passwort festlegen");

    const without = await guestWithData();
    await db.update(schema.guestAccounts).set({ locale: "en" }).where(eq(schema.guestAccounts.id, without.account.id));
    const en = await request("/my/settings", { jar: without.jar });
    expect(en.body).toContain("Set a password");
    expect(en.body).not.toContain("Current password");
  });
});
