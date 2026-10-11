/**
 * S3DB-02: a guest withdraws the newsletter consent given with a booking
 * in /my, per restaurant, with one click (DELETE /api/my/newsletter). It
 * clears consent, time and sentence as the staff's "Abbestellen" does and
 * is logged in the restaurant's activity log like it.
 *
 * The world: restaurants A1 and B1. The account has a linked guest row with
 * a newsletter consent at each. Another account's guest at A1 also has one.
 */
import { createHash, randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { CookieJar, request } from "../helpers/http";
import { buildRolesWorld, type RolesWorld } from "../helpers/roles";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const SENTENCE = "Ich möchte den Newsletter erhalten";

let world: RolesWorld;

async function account(firstName: string) {
  const email = uniqueEmail("newsletter-konto");
  const [row] = await db
    .insert(schema.guestAccounts)
    .values({ email, firstName, lastName: "Abmelder", emailVerifiedAt: new Date() })
    .returning();
  const value = randomBytes(48).toString("base64url");
  await db.insert(schema.guestSessions).values({
    accountId: row.id,
    token: sha256(value),
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  const jar = new CookieJar();
  jar.set("platzeo_guest_session", value);
  return { account: row, jar, email };
}

async function subscribedGuest(restaurantId: string, email: string, accountId: string | null, firstName = "Nina") {
  const [row] = await db
    .insert(schema.guests)
    .values({
      restaurantId,
      firstName,
      lastName: "Abmelder",
      email,
      phone: "",
      accountId,
      marketingConsent: true,
      marketingConsentAt: new Date("2026-10-11T17:45:00Z"),
      marketingConsentText: SENTENCE,
    })
    .returning();
  return row;
}

const guestRow = async (id: string) => (await db.select().from(schema.guests).where(eq(schema.guests.id, id)))[0];

const withdraw = (jar: CookieJar | undefined, restaurantId: string) =>
  request("/api/my/newsletter", { method: "DELETE", jar, json: { restaurantId } });

beforeAll(async () => {
  await resetDb();
  world = await buildRolesWorld();
}, 120_000);

describe("the guest withdraws the newsletter in /my", () => {
  it("needs a session", async () => {
    expect((await withdraw(undefined, world.a1.restaurant.id)).status).toBe(401);
  });

  it("lists each restaurant with a consent in the settings", async () => {
    const g = await account("Lena");
    await subscribedGuest(world.a1.restaurant.id, g.email, g.account.id);
    const res = await request("/my/settings", { jar: g.jar });
    expect(res.status).toBe(200);
    expect(res.body).toContain('data-testid="my-newsletter"');
    expect(res.body).toContain(world.a1.restaurant.name);
    expect(res.body).toContain("Zugestimmt am 11.10.2026");
    expect(res.body).toContain("Abbestellen");
  });

  it("clears consent, time and sentence at that restaurant only, at once, and logs it", async () => {
    const g = await account("Nina");
    const atA = await subscribedGuest(world.a1.restaurant.id, g.email, g.account.id);
    const atB = await subscribedGuest(world.b1.restaurant.id, g.email, g.account.id);
    const other = await account("Otto");
    const othersAtA = await subscribedGuest(world.a1.restaurant.id, other.email, other.account.id, "Otto");

    const res = await withdraw(g.jar, world.a1.restaurant.id);
    expect(res.status, res.body).toBe(200);

    expect(await guestRow(atA.id)).toMatchObject({
      marketingConsent: false,
      marketingConsentAt: null,
      marketingConsentText: null,
    });
    // The consent at the other restaurant and another account's stay.
    expect(await guestRow(atB.id)).toMatchObject({ marketingConsent: true, marketingConsentText: SENTENCE });
    expect(await guestRow(othersAtA.id)).toMatchObject({ marketingConsent: true });

    const entries = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, atA.id), eq(schema.auditLog.action, "guest.updated")));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      restaurantId: world.a1.restaurant.id,
      actorKind: "guest",
      actorName: "N. Abmelder",
    });
    expect(entries[0].changes).toEqual([expect.objectContaining({ field: "marketingConsent" })]);

    // The settings no longer offer it there.
    const page = await request("/my/settings", { jar: g.jar });
    expect(page.body).toContain(world.b1.restaurant.name);
    expect(page.body).not.toContain(world.a1.restaurant.name);
  });

  it("answers 404 where the account holds no consent, and touches nobody else's", async () => {
    const g = await account("Paul");
    const stranger = await subscribedGuest(world.b1.restaurant.id, uniqueEmail("fremd"), null, "Fritz");
    const res = await withdraw(g.jar, world.b1.restaurant.id);
    expect(res.status).toBe(404);
    expect(res.json()).toEqual({ error: "not_subscribed" });
    expect((await guestRow(stranger.id)).marketingConsent).toBe(true);
  });

  it("refuses a body without a restaurant", async () => {
    const g = await account("Rita");
    const res = await request("/api/my/newsletter", { method: "DELETE", jar: g.jar, json: { restaurantId: "x" } });
    expect(res.status).toBe(400);
  });
});
