/**
 * The plans, in one place. `app/preise/page.tsx` is the spec; every number a
 * page, a mail or a check needs about a plan comes from here. Prices are
 * gross (VAT included, see VAT_INCLUDED).
 *
 * No imports on purpose: client components may use this file.
 */

export const PLAN_IDS = ["starter", "pro", "kette"] as const;
/** Plan id as stored in the database. `kette` is sold as "Max". */
export type PlanId = (typeof PLAN_IDS)[number];

export interface PlanDefinition {
  id: PlanId;
  /** Display name. */
  name: string;
  /** Monthly price in EUR, as shown on the pricing page. */
  priceEur: number;
  priceCents: number;
  /** Online reservations per calendar month; `null` = unlimited. */
  reservationQuota: number | null;
  /**
   * Free allowance after quota and pack credits, before online booking closes
   * (decision B2). It counts from the third month in a row above the limit,
   * see QUOTA_OPEN_MONTHS.
   */
  graceReservations: number;
  /** Restaurants that may be online at the same time. */
  restaurantLimit: number;
  /** Order for upgrade / downgrade decisions. */
  rank: number;
  /** Stripe price lookup key (scripts/stripe-setup.mjs creates it). */
  lookupKey: string;
  /** Env variable that may pin the Stripe price id. */
  priceEnv: string;
}

/** Grace: 20 % of the monthly quota, at least 10. Unlimited plans need none. */
export function graceFor(quota: number | null): number {
  if (quota == null) return 0;
  return Math.max(10, Math.ceil(quota * 0.2));
}

export const PLANS: Record<PlanId, PlanDefinition> = {
  starter: {
    id: "starter",
    name: "Starter",
    priceEur: 8,
    priceCents: 800,
    reservationQuota: 50,
    graceReservations: graceFor(50),
    restaurantLimit: 1,
    rank: 1,
    lookupKey: "plan_starter_monthly",
    priceEnv: "STRIPE_PRICE_STARTER",
  },
  pro: {
    id: "pro",
    name: "Pro",
    priceEur: 28,
    priceCents: 2800,
    reservationQuota: 200,
    graceReservations: graceFor(200),
    restaurantLimit: 2,
    rank: 2,
    lookupKey: "plan_pro_monthly",
    priceEnv: "STRIPE_PRICE_PRO",
  },
  kette: {
    id: "kette",
    name: "Max",
    priceEur: 58,
    priceCents: 5800,
    reservationQuota: null,
    graceReservations: 0,
    restaurantLimit: 3,
    rank: 3,
    lookupKey: "plan_kette_monthly",
    priceEnv: "STRIPE_PRICE_KETTE",
  },
};

export const PLAN_LIST: readonly PlanDefinition[] = PLAN_IDS.map((id) => PLANS[id]);

export function isPlanId(value: unknown): value is PlanId {
  return typeof value === "string" && (PLAN_IDS as readonly string[]).includes(value);
}

/** The plan definition for a stored plan id; unknown values fall back to Starter. */
export function planOf(id: string | null | undefined): PlanDefinition {
  return isPlanId(id) ? PLANS[id] : PLANS.starter;
}

export function planName(id: string | null | undefined): string {
  return planOf(id).name;
}

/** The next higher plan, or null for the highest one. */
export function nextPlanUp(plan: { rank: number }): PlanDefinition | null {
  return PLAN_LIST.find((p) => p.rank === plan.rank + 1) ?? null;
}

/** > 0 when `to` is a higher plan than `from`, < 0 when lower. */
export function comparePlans(from: PlanId, to: PlanId): number {
  return PLANS[to].rank - PLANS[from].rank;
}

// ── Trial, dunning, pause ────────────────────────────────────────────

/** Trial length in days; it ends at 23:59 Europe/Berlin on that day (B7). */
export const TRIAL_DAYS = 14;
/** Days before the trial end on which a reminder goes out (0 = on the day). */
export const TRIAL_REMINDER_DAYS = [4, 1, 0] as const;
/** Full service after the first failed payment, then paused (B9). */
export const PAST_DUE_GRACE_DAYS = 14;
/** Days after the failed payment on which a mail goes out (B9). */
export const PAST_DUE_REMINDER_DAYS = [0, 3, 7, 12] as const;
/** Staff may still enter phone and walk-in reservations this long after a pause (B8). */
export const STAFF_ENTRY_GRACE_DAYS = 7;
/** Earned loyalty rewards stay redeemable this long after the add-on ends (B13). */
export const LOYALTY_REDEEM_GRACE_DAYS = 90;
/**
 * So many months in a row guests can book without an end although quota and
 * packs are used up. In the month after them booking closes at the limit
 * (owner's decision, 2026-12-25).
 */
export const QUOTA_OPEN_MONTHS = 2;
/** Quota share at which the first usage mail goes out. */
export const QUOTA_WARNING_SHARE = 0.8;

// ── Add-ons and packs ────────────────────────────────────────────────

export const LOYALTY_ADDON = {
  id: "loyalty",
  name: "Treueprogramm",
  priceEur: 5,
  priceCents: 500,
  lookupKey: "addon_loyalty_monthly",
  priceEnv: "STRIPE_PRICE_ADDON_LOYALTY",
} as const;

export type AddonId = typeof LOYALTY_ADDON.id;

export const RESERVATION_PACK = {
  id: "reservations_50",
  name: "50 zusätzliche Reservierungen",
  /** Reservations per pack. */
  size: 50,
  priceEur: 10,
  priceCents: 1000,
  /** Packs per purchase. */
  maxQuantity: 10,
  lookupKey: "pack_reservations_50",
  priceEnv: "STRIPE_PRICE_PACK_RESERVATIONS",
} as const;

/**
 * Text messages (lib/sms). One credit is one message of 160 characters.
 * seven.io charges 7.5 cents net for one to Germany and Austria (December
 * 2026); this price has 12.6 cents net in it.
 */
export const SMS_PACK = {
  id: "sms_100",
  name: "100 SMS",
  size: 100,
  priceEur: 15,
  priceCents: 1500,
  maxQuantity: 10,
  lookupKey: "pack_sms_100",
  priceEnv: "STRIPE_PRICE_PACK_SMS",
} as const;

/** What a credit of the ledger buys. */
export type CreditUnit = "reservation" | "sms";
export const PACK_OF = { reservation: RESERVATION_PACK, sms: SMS_PACK } as const;
/** `metadata.kind` of the payment for a pack. */
export const PACK_PAYMENT_KIND = { reservation: "pack", sms: "sms_pack" } as const;
export function packUnitOf(kind: string | null | undefined): CreditUnit | null {
  return kind === PACK_PAYMENT_KIND.reservation ? "reservation" : kind === PACK_PAYMENT_KIND.sms ? "sms" : null;
}

// ── VAT and support ──────────────────────────────────────────────────

/**
 * Every price above is a gross price: it includes German VAT (owner's
 * decision M-024, 2026-10-12). Stripe prices are created with
 * tax_behavior "inclusive" (scripts/stripe-setup.mjs).
 */
export const VAT_PERCENT = 19;
/** "inkl. 19 % USt." (non-breaking space before the per cent sign). */
export const VAT_INCLUDED = `inkl. ${VAT_PERCENT} % USt.`;
/** The short form inside a sentence. */
export const VAT_INCLUDED_SHORT = "inkl. USt.";

// ── Founding partners ────────────────────────────────────────────────

/**
 * Founding partners pay this much less for their monthly plan, for as long
 * as the subscription runs; the loyalty add-on and reservation packs are
 * excluded (owner's decision S3PR-03, 2026-10-12). A platform admin sets
 * the flag; the Stripe coupon is made by scripts/stripe-setup.mjs.
 */
export const FOUNDING_PARTNER_PERCENT = 30;
/** "30 %" with the non-breaking space. */
export const FOUNDING_PARTNER_DISCOUNT = `${FOUNDING_PARTNER_PERCENT} %`;

/** A plan price after the founding-partner discount, in cents (rounded like Stripe). */
export function foundingPartnerPriceCents(planPriceCents: number): number {
  return Math.round((planPriceCents * (100 - FOUNDING_PARTNER_PERCENT)) / 100);
}

/** The plan with prioritised support (decision BU-020, 2026-10-12). */
export const PRIORITY_SUPPORT_PLAN: PlanId = "kette";
/** How fast support answers: on the priority plan, and on every other plan or in the trial. */
export const SUPPORT_REPLY_PRIORITY = "innerhalb eines Werktags";
export const SUPPORT_REPLY_STANDARD = "innerhalb von drei Werktagen";

/** "8 €" / "8,50 €" for German UI and mails. */
export function formatEur(cents: number): string {
  const euros = cents / 100;
  const text = Number.isInteger(euros)
    ? String(euros)
    : euros.toFixed(2).replace(".", ",");
  return `${text} €`;
}
