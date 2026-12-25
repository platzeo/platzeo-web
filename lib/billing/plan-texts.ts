/**
 * German wording for plan facts on the public pages, the signup and the
 * documentation. Every number comes from `./plans`; a page that needs a plan
 * fact in a sentence takes it from here instead of typing it.
 *
 * No imports except `./plans`: client components may use this file.
 */
import {
  FOUNDING_PARTNER_DISCOUNT,
  LOYALTY_ADDON,
  PLAN_LIST,
  RESERVATION_PACK,
  SMS_PACK,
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

/** What a used-up quota means, on the pricing page, in the plan finder and in the help. */
export const QUOTA_USED_UP =
  "Ist das Kontingent verbraucht, können Ihre Gäste weiter reservieren. Erst wenn es zwei Monate in Folge nicht reicht, schließt die Online-Buchung im dritten Monat am Limit.";

/** "Starter 10, Pro 40": what is still let through after the quota before booking closes, per plan. */
export const GRACE_BY_PLAN = METERED_PLANS.map((p) => `${p.name} ${p.graceReservations}`).join(", ");

/** "10 €" for one pack and "5 €" for the loyalty add-on. */
export const PACK_PRICE = euro(RESERVATION_PACK.priceCents);
export const SMS_PACK_PRICE = euro(SMS_PACK.priceCents);
export const LOYALTY_PRICE = euro(LOYALTY_ADDON.priceCents);

/**
 * The founding-partner discount (owner's decisions W-020 / M-019 and
 * S3PR-03, 2026-10-12): 30 % off the monthly plan for as long as the
 * subscription runs. A platform admin sets the flag; the Stripe coupon
 * (scripts/stripe-setup-objects.mjs) applies to the plan products only, so
 * the loyalty add-on and the packs cost the full price.
 */
export const FOUNDING_PARTNER_OFFER = `Restaurants, die wir als Gründungspartner aufnehmen, zahlen ${FOUNDING_PARTNER_DISCOUNT} weniger für ihren monatlichen Tarif, solange ihr Abonnement läuft. Das Treueprogramm und Reservierungspakete sind davon ausgenommen.`;
export const FOUNDING_PARTNER_EMAIL = "hallo@platzeo.de";
