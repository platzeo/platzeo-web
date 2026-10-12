/**
 * The tax rate and the coupon scripts/stripe-setup.mjs makes, in a module of
 * their own so tests can run them against a fake client (no network).
 *
 * - Tax rate (owner's decision S3PR-02): 19 %, inclusive, DE, VAT. It changes
 *   no amount (the prices are gross); it makes Stripe show the VAT contained
 *   in each invoice. Tax rates have no fixed id, so a later run finds it by
 *   its metadata.
 * - Coupon (owner's decision S3PR-03): "Gründungspartner", 30 % off for as
 *   long as the subscription runs (duration "forever"), applying to the
 *   three plan products only, so the loyalty add-on and the packs stay at
 *   full price. Fixed id, so the app needs no env key for it.
 *
 * Coupon terms cannot be changed at Stripe: a coupon with this id and other
 * terms stops the run (SetupStop) instead of being reused.
 *
 * Keep the ids in step with lib/billing/tax-and-discount.ts (a unit test
 * compares).
 */

export const SETUP_MARK = "platzeo stripe-setup";

export const PLAN_PRODUCT_IDS = ["platzeo_plan_starter", "platzeo_plan_pro", "platzeo_plan_kette"];

export const COUPON = {
  id: "platzeo_founding_partner",
  name: "Gründungspartner",
  percentOff: 30,
  duration: "forever",
  products: PLAN_PRODUCT_IDS,
};

export const TAX_RATE = {
  displayName: "USt.",
  description: "Umsatzsteuer 19 %, im Preis enthalten (Platzeo)",
  percentage: 19,
  inclusive: true,
  country: "DE",
  jurisdiction: "DE",
  taxType: "vat",
  purpose: "vat_de_19_inclusive",
};

/** A reason to stop the setup without changing anything more. */
export class SetupStop extends Error {}

/** The tax rate an earlier run created, if it is still active. */
export async function findTaxRate(stripe) {
  for await (const rate of stripe.taxRates.list({ active: true, inclusive: true, limit: 100 })) {
    if (
      rate.metadata?.created_by === SETUP_MARK &&
      rate.metadata?.purpose === TAX_RATE.purpose &&
      rate.percentage === TAX_RATE.percentage &&
      rate.inclusive === true
    ) {
      return rate.id;
    }
  }
  return null;
}

/** `{ id, created }` of the 19 % inclusive tax rate; made when no earlier run made one. */
export async function ensureTaxRate(stripe) {
  const existing = await findTaxRate(stripe);
  if (existing) return { id: existing, created: false };
  const created = await stripe.taxRates.create({
    display_name: TAX_RATE.displayName,
    description: TAX_RATE.description,
    percentage: TAX_RATE.percentage,
    inclusive: TAX_RATE.inclusive,
    country: TAX_RATE.country,
    jurisdiction: TAX_RATE.jurisdiction,
    tax_type: TAX_RATE.taxType,
    metadata: { created_by: SETUP_MARK, purpose: TAX_RATE.purpose },
  });
  return { id: created.id, created: true };
}

/** `{ id, created }` of the founding-partner coupon, by its fixed id. */
export async function ensureCoupon(stripe) {
  let existing = null;
  try {
    existing = await stripe.coupons.retrieve(COUPON.id, { expand: ["applies_to"] });
  } catch (err) {
    if (err?.code !== "resource_missing") throw err;
  }
  if (existing) {
    const products = [...(existing.applies_to?.products ?? [])].sort();
    const same =
      existing.percent_off === COUPON.percentOff &&
      existing.duration === COUPON.duration &&
      JSON.stringify(products) === JSON.stringify([...COUPON.products].sort());
    if (!same) {
      throw new SetupStop(
        `Coupon ${COUPON.id} exists with other terms (${existing.percent_off ?? "?"} % off, ${existing.duration}, ` +
          `products ${products.join(", ") || "all"}).\n` +
          "A coupon's terms cannot be changed. Delete it in the dashboard (running subscriptions keep their discount), then run again.",
      );
    }
    if (existing.valid === false) {
      throw new SetupStop(`Coupon ${COUPON.id} exists but is no longer valid. Delete it in the dashboard, then run again.`);
    }
    return { id: existing.id, created: false };
  }
  const created = await stripe.coupons.create({
    id: COUPON.id,
    name: COUPON.name,
    percent_off: COUPON.percentOff,
    duration: COUPON.duration,
    applies_to: { products: COUPON.products },
    metadata: { created_by: SETUP_MARK },
  });
  return { id: created.id, created: true };
}
