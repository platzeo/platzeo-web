/**
 * S3FL-01: a reward row that repeats the main reward (same name, same cost,
 * not a coupon; alte-muehle keeps one on purpose) stood at the till under the
 * main reward a second time. The till now leaves it out by the rule the
 * sign-up page uses (mirrorsMainReward in lib/loyalty/card-state.ts).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, resetDb, schema } from "../helpers/db";
import { request, type CookieJar } from "../helpers/http";
import { buildRolesWorld, sessionOf, type RolesWorld } from "../helpers/roles";

let world: RolesWorld;
let host: CookieJar;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const MAIN = "Ein Hauptgericht gratis";

beforeAll(async () => {
  await resetDb();
  world = await buildRolesWorld();
  host = await sessionOf(world.members.host);
  const programId = world.a1.program.id;
  await db
    .update(schema.loyaltyPrograms)
    .set({ mode: "stamp", stampsRequired: 10, rewardTitle: MAIN })
    .where(eq(schema.loyaltyPrograms.id, programId));
  await db.insert(schema.loyaltyRewards).values([
    // The mirror: other case and spaces, same cost.
    { programId, title: ` ${MAIN.toLowerCase()} `, kind: "threshold", cost: 10, sortOrder: 0 },
    // Same name at another cost is a reward of its own.
    { programId, title: MAIN, kind: "threshold", cost: 5, sortOrder: 1 },
    // So is a coupon of that name.
    { programId, title: MAIN, kind: "coupon", cost: 10, couponCode: "HAUPT", sortOrder: 2 },
  ]);
}, 120_000);

describe("the rewards at the till", () => {
  it("name the main reward once, and keep rows that only share its name", async () => {
    const res = await request("/api/admin/loyalty/scan", {
      method: "POST",
      jar: host,
      json: { code: world.a1.card.cardNumber },
    });
    expect(res.status, res.body).toBe(200);
    const rewards = res.json<Json>().rewards as Json[];
    const named = rewards.filter((r) => String(r.title).trim().toLowerCase() === MAIN.toLowerCase());
    expect(named.map((r) => [r.kind, r.cost])).toEqual([
      ["main", 10],
      ["threshold", 5],
      ["coupon", 10],
    ]);
    // The world's own reward is still there.
    expect(rewards.some((r) => r.title === "Espresso")).toBe(true);
  });
});
