/**
 * MF-13: links, sessions and requests of accounts are deleted 30 days after
 * they were used up or ran out, by the nightly prune job. What is still of
 * use stays: anything younger, and an activation link that was never used.
 */
import { createHash, randomBytes } from "node:crypto";
import { inArray } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { CRON_SECRET } from "../helpers/events";
import { createOwnedRestaurant, createUser, type OwnedRestaurant } from "../helpers/fixtures";
import { request } from "../helpers/http";

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const hash = () => createHash("sha256").update(randomBytes(16)).digest("hex");

let home: OwnedRestaurant;

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant();
}, 120_000);

describe("the nightly prune job and account tokens", () => {
  it("deletes what was used up or ran out more than 30 days ago and keeps the rest", async () => {
    const user = await createUser({ role: "host", restaurantId: home.restaurant.id });
    const userId = user.user.id;

    const links = await db
      .insert(schema.passwordResetTokens)
      .values([
        { userId, token: hash(), purpose: "reset", expiresAt: ago(40), usedAt: ago(40) }, // 0 used long ago: goes
        { userId, token: hash(), purpose: "reset", expiresAt: ago(35) }, // 1 ran out long ago: goes
        { userId, token: hash(), purpose: "invite", expiresAt: ago(45), usedAt: ago(44) }, // 2 used activation: goes
        { userId, token: hash(), purpose: "invite", expiresAt: ago(60) }, // 3 never used activation: stays
        { userId, token: hash(), purpose: "reset", expiresAt: ago(2) }, // 4 ran out the day before yesterday: stays
        { userId, token: hash(), purpose: "reset", expiresAt: ago(10), usedAt: ago(10) }, // 5 used ten days ago: stays
      ])
      .returning({ id: schema.passwordResetTokens.id });

    const changes = await db
      .insert(schema.emailChangeRequests)
      .values([
        { userId, oldEmail: user.email, newEmail: uniqueEmail("a"), confirmToken: hash(), objectionToken: hash(), status: "confirmed", expiresAt: ago(40), objectionExpiresAt: ago(34), resolvedAt: ago(41) }, // goes
        { userId, oldEmail: user.email, newEmail: uniqueEmail("b"), confirmToken: hash(), objectionToken: hash(), status: "cancelled", expiresAt: ago(3), objectionExpiresAt: ago(-4), resolvedAt: ago(3) }, // stays
        { userId, oldEmail: user.email, newEmail: uniqueEmail("c"), confirmToken: hash(), objectionToken: hash(), status: "pending", expiresAt: new Date(Date.now() + DAY), objectionExpiresAt: new Date(Date.now() + 7 * DAY) }, // stays
      ])
      .returning({ id: schema.emailChangeRequests.id });

    const invitations = await db
      .insert(schema.teamInvitations)
      .values([
        { restaurantId: home.restaurant.id, email: uniqueEmail("d"), firstName: "A", lastName: "B", role: "host", token: hash(), status: "declined", expiresAt: ago(50), respondedAt: ago(51) }, // goes
        { restaurantId: home.restaurant.id, email: uniqueEmail("e"), firstName: "A", lastName: "B", role: "host", token: hash(), status: "pending", expiresAt: ago(31) }, // ran out long ago: goes
        { restaurantId: home.restaurant.id, email: uniqueEmail("f"), firstName: "A", lastName: "B", role: "host", token: hash(), status: "pending", expiresAt: ago(1) }, // just expired: stays
        { restaurantId: home.restaurant.id, email: uniqueEmail("g"), firstName: "A", lastName: "B", role: "host", token: hash(), status: "withdrawn", expiresAt: ago(1), respondedAt: ago(2) }, // stays
      ])
      .returning({ id: schema.teamInvitations.id });

    const cron = await request("/api/cron/events?job=prune", { headers: { authorization: `Bearer ${CRON_SECRET}` } });
    expect(cron.status, cron.body).toBe(200);
    const report = cron.json<{ accountTokens: Record<string, number> | null }>();
    expect(report.accountTokens).toMatchObject({ passwordLinks: 3, emailChanges: 1, teamInvitations: 2 });

    const linkIds = new Set(
      (await db.select({ id: schema.passwordResetTokens.id }).from(schema.passwordResetTokens).where(inArray(schema.passwordResetTokens.id, links.map((l) => l.id)))).map((r) => r.id),
    );
    expect(links.map((l) => linkIds.has(l.id))).toEqual([false, false, false, true, true, true]);

    const changeIds = new Set(
      (await db.select({ id: schema.emailChangeRequests.id }).from(schema.emailChangeRequests).where(inArray(schema.emailChangeRequests.id, changes.map((c) => c.id)))).map((r) => r.id),
    );
    expect(changes.map((c) => changeIds.has(c.id))).toEqual([false, true, true]);

    const invitationIds = new Set(
      (await db.select({ id: schema.teamInvitations.id }).from(schema.teamInvitations).where(inArray(schema.teamInvitations.id, invitations.map((i) => i.id)))).map((r) => r.id),
    );
    expect(invitations.map((i) => invitationIds.has(i.id))).toEqual([false, false, true, true]);

    // A second run finds nothing more.
    const again = await request("/api/cron/events?job=prune", { headers: { authorization: `Bearer ${CRON_SECRET}` } });
    expect(again.json<{ accountTokens: Record<string, number> }>().accountTokens).toMatchObject({
      passwordLinks: 0,
      emailChanges: 0,
      teamInvitations: 0,
    });
  });
});
