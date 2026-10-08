import { loyaltyAccess, type LoyaltyAccess } from "@/lib/billing/gate";
import { loadBillingStateForRestaurant } from "@/lib/billing/state";

export type { LoyaltyAccess };

/**
 * What the loyalty add-on allows this restaurant right now (decision B13):
 * "full", "redeem_only" (frozen, earned rewards can still be redeemed) or
 * "frozen". The write routes are gated by authorize(); pages ask here to
 * show a frozen programme as read-only instead of offering buttons that are
 * refused. A restaurant without an organisation is not billed and has it all.
 */
export async function loyaltyAccessFor(restaurantId: string, now: Date = new Date()): Promise<LoyaltyAccess> {
  const state = await loadBillingStateForRestaurant(restaurantId, now);
  if (!state) return "full";
  return loyaltyAccess(state, now);
}
