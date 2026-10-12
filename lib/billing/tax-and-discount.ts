/**
 * The two things every subscription carries besides its prices: the VAT
 * line on its invoices and, for a founding partner, the discount.
 *
 * VAT (owner's decision S3PR-02, 2026-10-12): one fixed tax rate of 19 %,
 * inclusive, made by scripts/stripe-setup.mjs and named by
 * STRIPE_TAX_RATE_ID. Prices are gross already, so the rate changes no
 * amount; it only makes Stripe print the VAT contained in it on each
 * invoice. Without the key the code behaves as before and says once in the
 * log that invoices carry no VAT line.
 *
 * Founding partners (owner's decision S3PR-03, 2026-10-12): 30 % off the
 * monthly plan for as long as the subscription runs; the loyalty add-on and
 * reservation packs are excluded. The coupon is made by the setup script
 * with a fixed id and `applies_to` the three plan products, so Stripe
 * itself keeps the add-on at full price. STRIPE_COUPON_FOUNDING_PARTNER may
 * name another coupon.
 */
import type Stripe from "stripe";
import { FOUNDING_PARTNER_PERCENT } from "./plans";

/** The id the setup script gives the founding-partner coupon. */
export const FOUNDING_PARTNER_COUPON_ID = "platzeo_founding_partner";
export { FOUNDING_PARTNER_PERCENT };

/**
 * Products the coupon applies to: the plans, never the add-on. Keep in step
 * with PLAN_PRODUCT_IDS in scripts/stripe-setup-objects.mjs (a unit test compares).
 */
export const PLAN_PRODUCT_IDS = ["platzeo_plan_starter", "platzeo_plan_pro", "platzeo_plan_kette"] as const;

export function foundingPartnerCouponId(): string {
  return process.env.STRIPE_COUPON_FOUNDING_PARTNER?.trim() || FOUNDING_PARTNER_COUPON_ID;
}

let warnedNoTaxRate = false;

/** The 19 % inclusive tax rate, or null when none is configured (logged once). */
export function vatTaxRateId(): string | null {
  const id = process.env.STRIPE_TAX_RATE_ID?.trim();
  if (id) return id;
  if (!warnedNoTaxRate) {
    warnedNoTaxRate = true;
    console.warn(
      "[billing] STRIPE_TAX_RATE_ID is not set: Stripe invoices carry no VAT line. Run scripts/stripe-setup.mjs and set the id it prints.",
    );
  }
  return null;
}

/** For tests: forget that the missing tax rate was logged. */
export function resetTaxRateWarning(): void {
  warnedNoTaxRate = false;
}

/**
 * What a change of an existing subscription adds so that it carries the
 * tax rate and, for a founding partner, the coupon. Empty when neither
 * applies, so subscriptions of other organisations are sent exactly what
 * they were sent before.
 */
export function subscriptionExtras(org: { foundingPartner: boolean }): Pick<
  Stripe.SubscriptionUpdateParams,
  "default_tax_rates" | "discounts"
> {
  const taxRate = vatTaxRateId();
  return {
    ...(taxRate ? { default_tax_rates: [taxRate] } : {}),
    ...(org.foundingPartner ? { discounts: [{ coupon: foundingPartnerCouponId() }] } : {}),
  };
}
