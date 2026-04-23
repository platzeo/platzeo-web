import Stripe from "stripe";

let _stripe: Stripe | null = null;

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
 * Stripe Price IDs for each plan.
 * Create these in Stripe Dashboard or via the API, then set in .env.
 */
export const PLAN_PRICE_IDS: Record<string, string> = {
  starter: process.env.STRIPE_PRICE_STARTER ?? "",
  pro: process.env.STRIPE_PRICE_PRO ?? "",
  kette: process.env.STRIPE_PRICE_KETTE ?? "",
};

/** Monthly EUR prices for display / MRR calculations */
export const PLAN_PRICES: Record<string, number> = {
  starter: 8,
  pro: 28,
  kette: 58,
};

/** Monthly reservation quota per plan. `null` = unlimited. */
export const PLAN_RESERVATION_LIMITS: Record<string, number | null> = {
  starter: 50,
  pro: 200,
  kette: null,
};

/** Add-on pricing (EUR). */
export const ADDON_LOYALTY_MONTHLY = 5;
export const ADDON_RESERVATION_PACK_PRICE = 10;
export const ADDON_RESERVATION_PACK_SIZE = 50;
