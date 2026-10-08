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
import { buildRolesWorld, sessionOf, type RolesWorld } from "../helpers/roles";

let owner: CookieJar;
let world: RolesWorld;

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
  world = await buildRolesWorld();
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

describe("\"Top-Belohnungen\" counts by reward, not by the note of the ledger row (S2AP-3)", () => {
  it("puts a renamed reward, old rows and the main reward into one row each", async () => {
    const [program] = await db
      .select()
      .from(schema.loyaltyPrograms)
      .where(eq(schema.loyaltyPrograms.restaurantId, world.a1.restaurant.id));
    await db.update(schema.loyaltyPrograms).set({ rewardTitle: "Ein Kaffee" }).where(eq(schema.loyaltyPrograms.id, program.id));
    const [espresso, gone] = await db
      .insert(schema.loyaltyRewards)
      .values([
        { programId: program.id, title: "Cappuccino", cost: 3 },
        { programId: program.id, title: "Aktion im Mai", cost: 2 },
      ])
      .returning();
    const card = await issue();
    const redeem = (note: string | null, rewardId: string | null = null) => ({
      cardId: card.cardId,
      type: "redeem" as const,
      delta: -1,
      note,
      rewardId,
    });
    await db.insert(schema.loyaltyTransactions).values([
      // The reward under an earlier title and under today's.
      redeem("Kleiner Espresso", espresso.id),
      redeem("Cappuccino", espresso.id),
      // From before the ledger knew its reward: matched by the title.
      redeem("Cappuccino"),
      // The main reward: under an earlier title, under a note typed by hand, without a note.
      redeem("Ein Kaffee"),
      redeem("Prämie eingelöst"),
      redeem(null),
      redeem("Aktion im Mai", gone.id),
    ]);
    // A deleted reward leaves its ledger rows without a pointer.
    await db.delete(schema.loyaltyRewards).where(eq(schema.loyaltyRewards.id, gone.id));

    const res = await request("/api/admin/analytics/loyalty", { jar: owner });
    expect(res.status, res.body).toBe(200);
    expect(res.json<Json>().rewardRedemptions).toEqual([
      { title: "Ein Kaffee", count: 4 },
      { title: "Cappuccino", count: 3 },
    ]);
  });
});
