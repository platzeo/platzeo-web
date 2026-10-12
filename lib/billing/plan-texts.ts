/**
 * German wording for plan facts on the public pages, the signup and the
 * documentation. Every number comes from `./plans`; a page that needs a plan
 * fact in a sentence takes it from here instead of typing it.
 *
 * No imports except `./plans`: client components may use this file.
 */
import {
  LOYALTY_ADDON,
  PLAN_LIST,
  RESERVATION_PACK,
  formatEur,
  type PlanDefinition,
} from "./plans";

const NBSP = " ";

/** "8 €" with a non-breaking space, so the amount never wraps. */
export function euro(cents: number): string {
  return formatEur(cents).replace(" ", NBSP);
}

/** "8" or "8,50": the bare amount, for layouts that set the sign themselves. */
export function euroAmount(cents: number): string {
  return formatEur(cents).replace(/\s*€$/, "");
}

/** "1 Restaurant", "2 Restaurants". */
export function restaurantsText(plan: PlanDefinition): string {
  return plan.restaurantLimit === 1 ? "1 Restaurant" : `${plan.restaurantLimit} Restaurants`;
}

/**
 * The monthly quota in words. What is counted are reservations guests make
 * online (decision B3), so the texts say "Online-Reservierungen".
 */
export function quotaText(plan: PlanDefinition, per: "/ Monat" | "im Monat" = "im Monat"): string {
  return plan.reservationQuota == null
    ? "unbegrenzte Online-Reservierungen"
    : `bis zu ${plan.reservationQuota} Online-Reservierungen ${per}`;
}

export function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "Starter, Pro, Max" */
export const PLAN_NAMES = PLAN_LIST.map((p) => p.name).join(", ");

/** "1 / 2 / 3" */
export const RESTAURANT_LIMITS = PLAN_LIST.map((p) => p.restaurantLimit).join(" / ");

/** "50 / 200 / unbegrenzt" */
export const QUOTAS = PLAN_LIST.map((p) => p.reservationQuota ?? "unbegrenzt").join(" / ");

/** The largest number of restaurants any plan allows. */
export const MAX_RESTAURANTS = Math.max(...PLAN_LIST.map((p) => p.restaurantLimit));

/** The plans that have a monthly quota, and the one without. */
export const METERED_PLANS = PLAN_LIST.filter((p) => p.reservationQuota != null);
export const UNLIMITED_PLAN = PLAN_LIST.find((p) => p.reservationQuota == null);

/** "Starter 10, Pro 40": the free allowance after the quota, per plan. */
export const GRACE_BY_PLAN = METERED_PLANS.map((p) => `${p.name} ${p.graceReservations}`).join(", ");

/** "10 €" for one pack and "5 €" for the loyalty add-on. */
export const PACK_PRICE = euro(RESERVATION_PACK.priceCents);
export const LOYALTY_PRICE = euro(LOYALTY_ADDON.priceCents);

/**
 * The founding-partner discount, worded as the code defines it and no
 * further (owner's decision W-020 / M-019, 2026-10-12): an organisation with
 * the `founding_partner` flag gets the Stripe coupon named by
 * STRIPE_COUPON_FOUNDING_PARTNER on its subscription checkout
 * (lib/billing/checkout.ts); the coupon is meant to run "forever"
 * (scripts/stripe-setup.mjs). Packs are bought in a separate checkout without
 * it. The amount is the coupon's and is not fixed in the code, so no text
 * names one.
 */
export const FOUNDING_PARTNER_OFFER =
  "Restaurants, die wir als Gründungspartner aufnehmen, erhalten dauerhaft einen Rabatt auf ihr monatliches Abonnement. Reservierungspakete sind davon ausgenommen.";
export const FOUNDING_PARTNER_EMAIL = "hallo@platzeo.de";
