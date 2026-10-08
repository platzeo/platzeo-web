import Stripe from "stripe";
import { PLANS, PLAN_IDS } from "@/lib/billing/plans";

let _stripe: Stripe | null = null;

/** True when a Stripe secret key is configured. Nothing may call Stripe without one. */
export function stripeConfigured(): boolean {
  return !!process.env.STRIPE_SECRET_KEY;
}

export function getStripe(): Stripe {
  if (!_stripe) {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) throw new Error("STRIPE_SECRET_KEY is not set");
    _stripe = new Stripe(key);
  }
  return _stripe;
}

/** @deprecated Use getStripe() instead - kept for backward compatibility */
export const stripe = new Proxy({} as Stripe, {
  get(_, prop) {
    return (getStripe() as unknown as Record<string | symbol, unknown>)[prop];
  },
});

/**
 * Monthly EUR prices per plan id.
 * @deprecated Read `PLANS` from `@/lib/billing/plans`, the one source for
 * names, prices, quotas and limits. Kept for existing imports.
 */
export const PLAN_PRICES: Record<string, number> = Object.fromEntries(
  PLAN_IDS.map((id) => [id, PLANS[id].priceEur]),
);
