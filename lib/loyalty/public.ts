import { cache } from "react";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { loyaltyPrograms, loyaltyRewards } from "@/lib/db/schema";
import { loyaltyAccessFor, type LoyaltyAccess } from "@/lib/loyalty/access";

/**
 * What the guest-facing loyalty pages need of a restaurant's programme: the
 * programme itself, the further rewards a guest may know about, and whether
 * new cards and credits are possible right now.
 */
export interface GuestReward {
  id: string;
  title: string;
  description: string | null;
  kind: "threshold" | "points_cost" | "coupon";
  cost: number;
}

export interface GuestProgram {
  program: typeof loyaltyPrograms.$inferSelect;
  /** Rewards that are switched on and inside their validity, in list order. */
  rewards: GuestReward[];
  /** "full" unless the loyalty add-on is not booked (decision B13). */
  access: LoyaltyAccess;
  /** New cards, stamps and points are possible: switched on and booked. */
  running: boolean;
}

async function load(restaurantId: string): Promise<GuestProgram | null> {
  const [program] = await db
    .select()
    .from(loyaltyPrograms)
    .where(eq(loyaltyPrograms.restaurantId, restaurantId))
    .limit(1);
  if (!program) return null;

  const now = Date.now();
  const rows = await db
    .select()
    .from(loyaltyRewards)
    .where(and(eq(loyaltyRewards.programId, program.id), eq(loyaltyRewards.active, true)))
    .orderBy(asc(loyaltyRewards.sortOrder), asc(loyaltyRewards.createdAt));
  const rewards = rows
    .filter((r) => (!r.validFrom || r.validFrom.getTime() <= now) && (!r.validUntil || r.validUntil.getTime() >= now))
    // The coupon code is for the till, not for the page.
    .map((r) => ({ id: r.id, title: r.title, description: r.description, kind: r.kind, cost: Math.max(0, r.cost) }));

  const access = await loyaltyAccessFor(restaurantId);
  return { program, rewards, access, running: program.active && access === "full" };
}

/** Per-request memoised (generateMetadata and the page body ask for the same thing). */
export const getGuestProgram = cache(load);
