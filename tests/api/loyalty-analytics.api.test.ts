/**
 * The loyalty figures of the analytics page against the card list (finding
 * AC-116): nothing flips a card's stored status when its date passes, so
 * both have to work out the status the same way.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { request, type CookieJar } from "../helpers/http";
import { buildRolesWorld, sessionOf } from "../helpers/roles";

let owner: CookieJar;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function issue(): Promise<{ cardId: string }> {
  const res = await request("/api/admin/loyalty/cards", {
    method: "POST",
    jar: owner,
    json: { firstName: "Karla", lastName: "Karte", email: uniqueEmail("karte"), phone: "+49 69 5550100", sendEmail: false },
  });
  expect(res.status, res.body).toBe(201);
  return { cardId: res.json<Json>().cardId };
}

beforeAll(async () => {
  await resetDb();
  const world = await buildRolesWorld();
  owner = await sessionOf(world.members.restaurant_owner);
}, 120_000);

describe("the analytics tab counts cards like the card list (AC-116)", () => {
  it("counts a card past its date as expired, not as active", async () => {
    const card = await issue();
    const counts = async () => {
      const list = (await request("/api/admin/loyalty/cards?limit=0", { jar: owner })).json<Json>().counts;
      const res = await request("/api/admin/analytics/loyalty", { jar: owner });
      expect(res.status, res.body).toBe(200);
      return { list, analytics: res.json<Json>().cards };
    };
    const before = await counts();
    expect(before.analytics).toMatchObject({
      total: before.list.all,
      active: before.list.active,
      blocked: before.list.blocked,
      expired: before.list.expired,
    });

    await db
      .update(schema.loyaltyCards)
      .set({ expiresAt: new Date(Date.now() - 2 * 24 * 3600 * 1000) })
      .where(eq(schema.loyaltyCards.id, card.cardId));
    const after = await counts();
    expect(after.list.expired).toBe(before.list.expired + 1);
    expect(after.analytics).toMatchObject({
      total: before.analytics.total,
      active: before.analytics.active - 1,
      blocked: before.analytics.blocked,
      expired: before.analytics.expired + 1,
    });
  });
});
