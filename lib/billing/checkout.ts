/**
 * Everything the billing page can ask Stripe to do: start a subscription, buy
 * packs, change plan, book or cancel the loyalty add-on, cancel, take a
 * cancellation back, open the portal.
 *
 * Every function takes the Stripe client as an argument, so tests run them
 * against a fake and no code path needs the network to be tested. Return
 * URLs come from `appBaseUrl()` (via urls.ts), never from request headers.
 *
 * One customer and one subscription per organisation: a second checkout is
 * refused here, and a second subscription that appears anyway is not adopted
 * by the webhook (subscription.ts).
 *
 * Written against the Stripe API as typed by the installed SDK. The VAT
 * rate and the founding-partner coupon come from tax-and-discount.ts.
 */
import { and, eq, isNull } from "drizzle-orm";
import type Stripe from "stripe";
import { db } from "@/lib/db";
import { organisations, restaurants } from "@/lib/db/schema";
import {
  LOYALTY_ADDON,
  PLANS,
  PACK_OF,
  PACK_PAYMENT_KIND,
  RESERVATION_PACK,
  comparePlans,
  foundingPartnerPriceCents,
  isPlanId,
  type CreditUnit,
  type PlanId,
} from "./plans";
import {
  LIVE_SUBSCRIPTION_STATUSES,
  resolveBillingState,
  type BillingState,
  type DbOrTx,
  type OrganisationRow,
  type Tx,
} from "./state";
import { priceIdFor } from "./stripe-prices";
import {
  applySubscriptionSnapshot,
  snapshotOf,
  type BillingEffect,
  type SubscriptionSnapshot,
} from "./subscription";
import { billingPageUrl } from "./urls";
import { BillingError } from "./errors";
import { countsAgainstPlan } from "./gate";
import { runEffect } from "./webhook";
import { foundingPartnerCouponId, subscriptionExtras, vatTaxRateId } from "./tax-and-discount";

export { BillingError };

const orgNotFound = () => new BillingError("org_not_found", "Organisation nicht gefunden.", 404);

async function loadOrg(orgId: string): Promise<OrganisationRow> {
  const [org] = await db.select().from(organisations).where(eq(organisations.id, orgId)).limit(1);
  if (!org) throw orgNotFound();
  return org;
}

function requireLiveSubscription(state: BillingState): string {
  if (!state.hasLiveSubscription || !state.stripeSubscriptionId) {
    throw new BillingError(
      "no_subscription",
      "Es besteht kein aktives Abonnement. Bitte wählen Sie zuerst einen Tarif.",
      409,
    );
  }
  return state.stripeSubscriptionId;
}

/** The time of a Stripe API response on Stripe's clock (its `Date` header), if present. */
function responseTime(response: unknown): Date | null {
  const header = (response as { lastResponse?: { headers?: Record<string, string> } })?.lastResponse
    ?.headers?.date;
  if (!header) return null;
  const t = Date.parse(header);
  return Number.isFinite(t) ? new Date(t) : null;
}

/**
 * Write the subscription Stripe just returned into the organisation, so the
 * billing page shows the new state without waiting for the webhook. Same
 * code path as the webhook.
 */
export async function syncSubscription(
  orgId: string,
  subscription: Stripe.Subscription,
  /** Stripe's time of the response, when the subscription came out of a list. */
  at: Date | null = responseTime(subscription),
  /** The restaurants to keep when this schedules a downgrade (`changePlan`). */
  keepRestaurantIds?: unknown,
): Promise<SubscriptionSnapshot> {
  const snap = snapshotOf(subscription);
  const effects: BillingEffect[] = await db.transaction(async (tx) => {
    const result = await applySubscriptionSnapshot(tx, {
      orgId,
      snap,
      at,
      source: "sync",
    });
    // In the same transaction, so the cron cannot apply the downgrade
    // without the choice.
    if (keepRestaurantIds !== undefined) await storeKeepChoice(tx, orgId, keepRestaurantIds);
    return result.effects;
  });
  await Promise.allSettled(effects.map(runEffect));
  return snap;
}

/**
 * A live subscription of the organisation's customer that the organisation
 * does not know yet: the checkout was paid, but its webhook events have not
 * arrived (or never will). The newest one with a plan price of ours.
 */
function unlinkedLiveSubscription(subscriptions: Stripe.Subscription[]): Stripe.Subscription | null {
  const live = subscriptions
    .filter((s) => (LIVE_SUBSCRIPTION_STATUSES as readonly string[]).includes(s.status))
    .filter((s) => snapshotOf(s).plan != null)
    .sort((a, b) => b.created - a.created);
  return live[0] ?? null;
}

/**
 * Fetch the organisation's subscription from Stripe and apply it (return from
 * checkout, reconcile). Without a live subscription on record it looks at the
 * customer's subscriptions at Stripe, so a paid checkout takes effect even
 * when the webhook is late or lost.
 */
export async function refreshSubscription(stripe: Stripe, orgId: string): Promise<boolean> {
  const org = await loadOrg(orgId);
  const state = resolveBillingState(org);
  if (!state.hasLiveSubscription) {
    if (org.stripeCustomerId && !state.exempt) {
      const list = await stripe.subscriptions.list({ customer: org.stripeCustomerId, status: "all", limit: 20 });
      const found = unlinkedLiveSubscription(list.data);
      if (found) {
        await syncSubscription(orgId, found, responseTime(list));
        return true;
      }
    }
    // Nothing live at Stripe. An ended subscription has nothing new to say.
    if (org.stripeSubscriptionStatus === "canceled") return false;
  }
  if (!org.stripeSubscriptionId) return false;
  const subscription = await stripe.subscriptions.retrieve(org.stripeSubscriptionId);
  await syncSubscription(orgId, subscription);
  return true;
}

// ── Customer ─────────────────────────────────────────────────────────

/** The organisation's Stripe customer; created once and stored before any checkout. */
export async function ensureCustomer(
  stripe: Stripe,
  org: OrganisationRow,
  fallbackEmail?: string,
): Promise<string> {
  if (org.stripeCustomerId) return org.stripeCustomerId;
  const customer = await stripe.customers.create(
    {
      name: org.name,
      email: org.billingEmail || fallbackEmail || undefined,
      preferred_locales: ["de"],
      metadata: { orgId: org.id },
    },
    // A double click or a retry creates one customer, not two.
    { idempotencyKey: `platzeo-customer-${org.id}` },
  );
  const [stored] = await db
    .update(organisations)
    .set({ stripeCustomerId: customer.id, updatedAt: new Date() })
    .where(and(eq(organisations.id, org.id), isNull(organisations.stripeCustomerId)))
    .returning({ id: organisations.stripeCustomerId });
  if (stored?.id) return stored.id;
  // Someone else stored one in the meantime.
  const fresh = await loadOrg(org.id);
  return fresh.stripeCustomerId ?? customer.id;
}

// ── Subscription checkout ────────────────────────────────────────────

const SUBSCRIPTION_EXISTS = () =>
  new BillingError(
    "subscription_exists",
    "Es besteht bereits ein Abonnement. Den Tarif können Sie auf der Abrechnungsseite ändern.",
    409,
  );

/**
 * The checks of a subscription checkout that need no Stripe call: a known
 * plan, not exempt, no subscription yet. Routes run this before they look
 * for a Stripe key, so a refusal is the same with or without one.
 */
export async function precheckSubscriptionCheckout(args: {
  orgId: string;
  plan: unknown;
}): Promise<{ org: OrganisationRow; plan: PlanId }> {
  if (!isPlanId(args.plan)) {
    throw new BillingError("invalid_plan", "Unbekannter Tarif.");
  }
  const org = await loadOrg(args.orgId);
  const state = resolveBillingState(org);
  if (state.exempt) {
    throw new BillingError(
      "billing_exempt",
      "Ihr Konto ist kostenlos freigeschaltet. Ein Abonnement ist nicht nötig.",
      409,
    );
  }
  if (state.hasLiveSubscription) throw SUBSCRIPTION_EXISTS();
  return { org, plan: args.plan };
}

/**
 * Stripe Checkout for a new subscription: the plan, optionally the loyalty
 * add-on. Refused when the organisation already has a subscription (stored,
 * or found at Stripe for its customer), which is what used to create a
 * second, parallel subscription.
 */
export async function startSubscriptionCheckout(
  stripe: Stripe,
  args: { orgId: string; plan: unknown; loyalty?: boolean; userEmail?: string },
): Promise<{ url: string }> {
  const { org, plan } = await precheckSubscriptionCheckout(args);

  const customer = await ensureCustomer(stripe, org, args.userEmail);

  // The webhook may not have arrived yet: ask Stripe as well.
  const existing = await stripe.subscriptions.list({ customer, status: "all", limit: 20 });
  if (existing.data.some((s) => (LIVE_SUBSCRIPTION_STATUSES as readonly string[]).includes(s.status))) {
    // Paid already, and the organisation does not know: take it over now, so
    // the billing page shows the subscription instead of a dead end.
    const found = unlinkedLiveSubscription(existing.data);
    if (found) await syncSubscription(org.id, found, responseTime(existing));
    throw SUBSCRIPTION_EXISTS();
  }
  // One open checkout per organisation: a session left open in another tab
  // could otherwise be paid as well.
  const open = await stripe.checkout.sessions.list({ customer, status: "open", limit: 20 });
  for (const session of open.data) {
    if (session.mode === "subscription") await stripe.checkout.sessions.expire(session.id);
  }

  const line_items: { price: string; quantity: number }[] = [
    { price: await priceIdFor(stripe, PLANS[plan].lookupKey), quantity: 1 },
  ];
  if (args.loyalty) {
    line_items.push({ price: await priceIdFor(stripe, LOYALTY_ADDON.lookupKey), quantity: 1 });
  }
  // Founding partners: 30 % off the plan for as long as the subscription
  // runs; the coupon applies to the plan products only (S3PR-03).
  const coupon = org.foundingPartner ? foundingPartnerCouponId() : undefined;
  // Prices are gross, created with tax_behavior "inclusive" (M-024). The
  // fixed 19 % inclusive rate makes the invoices show the VAT they contain
  // (S3PR-02); automatic tax stays off.
  const taxRate = vatTaxRateId();

  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer,
    line_items,
    client_reference_id: org.id,
    metadata: { kind: "subscription", orgId: org.id, plan },
    subscription_data: {
      metadata: { orgId: org.id },
      ...(taxRate ? { default_tax_rates: [taxRate] } : {}),
    },
    // Company address and VAT id for the invoices (B2B offer).
    billing_address_collection: "required",
    tax_id_collection: { enabled: true },
    customer_update: { name: "auto", address: "auto" },
    locale: "de",
    ...(coupon ? { discounts: [{ coupon }] } : {}),
    success_url: billingPageUrl({ checkout: "success" }),
    cancel_url: billingPageUrl({ checkout: "cancelled" }),
  });
  if (!session.url) throw new BillingError("stripe_error", "Stripe hat keine Checkout-Adresse geliefert.", 502);
  return { url: session.url };
}

// ── Reservation packs ────────────────────────────────────────────────

/** One-time payment for 1 to 10 packs of 50 reservations (decision B6). */
export async function startPackCheckout(
  stripe: Stripe,
  args: { orgId: string; quantity: unknown },
): Promise<{ url: string }> {
  return packCheckout(stripe, "reservation", await precheckPackCheckout(args));
}

/** The same for packs of text messages (lib/sms). */
export async function startSmsPackCheckout(stripe: Stripe, args: { orgId: string; quantity: unknown }): Promise<{ url: string }> {
  return packCheckout(stripe, "sms", await precheckSmsPackCheckout(args));
}

async function packCheckout(
  stripe: Stripe,
  unit: CreditUnit,
  { org, quantity }: { org: OrganisationRow; quantity: number },
): Promise<{ url: string }> {
  const customer = await ensureCustomer(stripe, org);
  const metadata = { kind: PACK_PAYMENT_KIND[unit], orgId: org.id, quantity: String(quantity) };
  // The same 19 % inclusive rate as the subscription; never a discount.
  const taxRate = vatTaxRateId();
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    customer,
    line_items: [
      {
        price: await priceIdFor(stripe, PACK_OF[unit].lookupKey),
        quantity,
        ...(taxRate ? { tax_rates: [taxRate] } : {}),
      },
    ],
    client_reference_id: org.id,
    metadata,
    // Copied to the charge, so a refund or dispute finds its purchase.
    payment_intent_data: { metadata },
    invoice_creation: { enabled: true },
    locale: "de",
    success_url: billingPageUrl({ pack: "success" }),
    cancel_url: billingPageUrl({ pack: "cancelled" }),
  });
  if (!session.url) throw new BillingError("stripe_error", "Stripe hat keine Checkout-Adresse geliefert.", 502);
  return { url: session.url };
}

function packQuantity(value: unknown, max: number): number {
  const quantity = Number(value);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > max) {
    throw new BillingError("invalid_quantity", `Bitte wählen Sie 1 bis ${max} Pakete.`);
  }
  return quantity;
}

/** Texts cost us money on every plan: also an exempt account or one without a limit buys them. */
export async function precheckSmsPackCheckout(args: {
  orgId: string;
  quantity: unknown;
}): Promise<{ org: OrganisationRow; quantity: number }> {
  const quantity = packQuantity(args.quantity, PACK_OF.sms.maxQuantity);
  const org = await loadOrg(args.orgId);
  const state = resolveBillingState(org);
  if (!state.exempt && !(state.hasLiveSubscription && (state.status === "active" || state.status === "past_due"))) {
    throw new BillingError("no_subscription", "SMS können Sie mit einem aktiven Abonnement kaufen.", 409);
  }
  return { org, quantity };
}

/** The checks of a pack purchase that need no Stripe call. */
export async function precheckPackCheckout(args: {
  orgId: string;
  quantity: unknown;
}): Promise<{ org: OrganisationRow; quantity: number }> {
  const quantity = packQuantity(args.quantity, RESERVATION_PACK.maxQuantity);
  const org = await loadOrg(args.orgId);
  const state = resolveBillingState(org);
  if (state.exempt) {
    throw new BillingError("billing_exempt", "Ihr Konto hat kein Reservierungslimit.", 409);
  }
  if (!state.hasLiveSubscription || (state.status !== "active" && state.status !== "past_due")) {
    throw new BillingError(
      "no_subscription",
      "Zusätzliche Reservierungen können Sie mit einem aktiven Abonnement kaufen.",
      409,
    );
  }
  if (state.plan.reservationQuota == null) {
    throw new BillingError(
      "plan_unlimited",
      `Der Tarif ${state.plan.name} enthält unbegrenzt viele Reservierungen.`,
      409,
    );
  }
  return { org, quantity };
}

/**
 * The check every change to an existing subscription starts with (plan,
 * add-on, cancel): there is a live subscription. No Stripe call.
 */
export async function precheckSubscriptionChange(orgId: string): Promise<BillingState> {
  const state = resolveBillingState(await loadOrg(orgId));
  requireLiveSubscription(state);
  return state;
}

// ── Plan change (decision B12) ───────────────────────────────────────

export interface PlanChangePreview {
  kind: "upgrade" | "downgrade" | "same";
  from: PlanId;
  to: PlanId;
  /** Upgrade: charged today, in cents (proration, from Stripe's invoice preview). */
  dueNowCents: number | null;
  currency: string;
  /** Regular monthly amount of the new plan in cents, without add-ons. */
  nextAmountCents: number;
  /** Upgrade: next regular charge. Downgrade: the date the new plan applies. */
  effectiveAt: string | null;
  /** Downgrade: restaurants now and allowed afterwards. */
  restaurantCount: number;
  restaurantLimit: number;
}

async function currentSubscription(stripe: Stripe, state: BillingState) {
  const subscription = await stripe.subscriptions.retrieve(requireLiveSubscription(state));
  const snap = snapshotOf(subscription);
  if (!snap.planItemId) {
    throw new BillingError(
      "stripe_error",
      "Das Abonnement enthält keinen bekannten Tarif. Bitte wenden Sie sich an den Support.",
      502,
    );
  }
  return { subscription, snap, planItemId: snap.planItemId };
}

/** Restaurants that take a place in the plan (archived ones do not). */
async function countRestaurants(orgId: string): Promise<number> {
  return (
    await db
      .select({ id: restaurants.id })
      .from(restaurants)
      .where(and(eq(restaurants.orgId, orgId), countsAgainstPlan))
  ).length;
}

/** What a plan change would cost and when it applies. Changes nothing. */
export async function previewPlanChange(
  stripe: Stripe,
  args: { orgId: string; plan: unknown },
): Promise<PlanChangePreview> {
  if (!isPlanId(args.plan)) throw new BillingError("invalid_plan", "Unbekannter Tarif.");
  const to: PlanId = args.plan;
  const org = await loadOrg(args.orgId);
  const state = resolveBillingState(org);
  const { snap, planItemId } = await currentSubscription(stripe, state);
  // What Stripe bills now; a pending downgrade means Stripe is already on the lower price.
  const from = state.plan.id;
  const cmp = comparePlans(from, to);
  const base: PlanChangePreview = {
    kind: cmp > 0 ? "upgrade" : cmp < 0 ? "downgrade" : "same",
    from,
    to,
    dueNowCents: null,
    currency: "eur",
    // A founding partner pays 30 % less for the plan (S3PR-03).
    nextAmountCents: org.foundingPartner ? foundingPartnerPriceCents(PLANS[to].priceCents) : PLANS[to].priceCents,
    effectiveAt: snap.periodEnd ? snap.periodEnd.toISOString() : null,
    restaurantCount: await countRestaurants(org.id),
    restaurantLimit: PLANS[to].restaurantLimit,
  };
  if (cmp <= 0) return base;

  const preview = await stripe.invoices.createPreview({
    customer: state.stripeCustomerId ?? undefined,
    subscription: snap.id,
    subscription_details: {
      items: [{ id: planItemId, price: await priceIdFor(stripe, PLANS[to].lookupKey) }],
      proration_behavior: "always_invoice",
    },
  });
  return { ...base, dueNowCents: preview.amount_due, currency: preview.currency };
}

/**
 * Change the plan. Upgrade: at once, the difference for the running period is
 * invoiced and charged immediately; if the charge fails nothing changes.
 * Downgrade: Stripe bills the lower price from the next period, and the
 * current plan stays in force until then (`pending_plan`). Choosing the
 * current plan again takes a scheduled downgrade back.
 */
export async function changePlan(
  stripe: Stripe,
  args: { orgId: string; plan: unknown; keepRestaurantIds?: unknown },
): Promise<{ kind: "upgrade" | "downgrade" | "same"; effectiveAt: string | null }> {
  if (!isPlanId(args.plan)) throw new BillingError("invalid_plan", "Unbekannter Tarif.");
  const to: PlanId = args.plan;
  const org = await loadOrg(args.orgId);
  const state = resolveBillingState(org);
  if (state.cancelAtPeriodEnd) {
    throw new BillingError(
      "subscription_cancelling",
      "Das Abonnement ist gekündigt. Nehmen Sie zuerst die Kündigung zurück.",
      409,
    );
  }
  const from = state.plan.id;
  const cmp = comparePlans(from, to);
  // Checked before anything is changed at Stripe: a choice that does not fit
  // the lower plan must not leave a scheduled downgrade behind.
  if (cmp < 0) await keepChoiceFor(org.id, args.keepRestaurantIds, to);
  const { snap, planItemId } = await currentSubscription(stripe, state);
  // Nothing to do when Stripe already bills this plan and no downgrade is pending.
  if (cmp === 0 && snap.plan === to && !state.pendingPlan) {
    return { kind: "same", effectiveAt: null };
  }

  // With a downgrade pending, Stripe is already on the lower price while the
  // customer has paid the current plan for this period. Put the current
  // price back first, so the upgrade is prorated from what was really paid.
  if (cmp > 0 && snap.plan !== from) {
    await stripe.subscriptions.update(snap.id, {
      items: [{ id: planItemId, price: await priceIdFor(stripe, PLANS[from].lookupKey) }],
      proration_behavior: "none",
    });
  }

  const price = await priceIdFor(stripe, PLANS[to].lookupKey);
  const updated = await stripe.subscriptions.update(snap.id, {
    items: [{ id: planItemId, price }],
    // A subscription from before the tax rate or the founding-partner flag
    // gets them with its next plan change (S3PR-02, S3PR-03).
    ...subscriptionExtras(org),
    ...(cmp > 0
      ? // Upgrade: invoice the proration now; a failed charge rejects the change.
        { proration_behavior: "always_invoice", payment_behavior: "error_if_incomplete" }
      : // Downgrade (or taking one back): no credit, no charge; the new price
        // applies from the next invoice.
        { proration_behavior: "none" }),
  });
  await syncSubscription(
    org.id,
    updated,
    responseTime(updated),
    cmp < 0 ? (args.keepRestaurantIds ?? []) : undefined,
  );
  const after = await loadOrg(org.id);
  return {
    kind: cmp > 0 ? "upgrade" : cmp < 0 ? "downgrade" : "same",
    effectiveAt:
      cmp < 0 && after.pendingPlanFrom ? after.pendingPlanFrom.toISOString() : null,
  };
}

/**
 * Which restaurants stay online when the pending downgrade takes effect, as
 * the owner asks for it. Refused unless a downgrade is pending. Ids that do
 * not belong to the organisation are dropped; without a choice the oldest
 * restaurants stay.
 */
export async function setDowngradeKeepChoice(orgId: string, ids: unknown): Promise<string[]> {
  const keep = await db.transaction((tx) => storeKeepChoice(tx, orgId, ids));
  if (!keep) {
    throw new BillingError(
      "no_pending_downgrade",
      "Es ist kein Tarifwechsel vorgemerkt. Die Auswahl der Restaurants gehört zum Wechsel in einen kleineren Tarif.",
      409,
    );
  }
  return keep;
}

/**
 * Store the choice. `null`: no downgrade is pending, so nothing is stored; it
 * would sit there until some later downgrade and be applied to that one.
 */
async function storeKeepChoice(tx: Tx, orgId: string, ids: unknown): Promise<string[] | null> {
  // Locked before it is read: the cron or the webhook may be applying the
  // downgrade right now.
  const [org] = await tx.select().from(organisations).where(eq(organisations.id, orgId)).for("update");
  if (!org) throw orgNotFound();
  // The stored plan: a downgrade that is due counts until it is applied, and
  // applying it reads the choice.
  if (!isPlanId(org.pendingPlan)) return null;
  const keep = await keepChoiceFor(orgId, ids, org.pendingPlan, tx);
  await tx
    .update(organisations)
    .set({ pendingKeepRestaurants: keep.length > 0 ? keep : null, updatedAt: new Date() })
    .where(eq(organisations.id, orgId));
  return keep;
}

/**
 * The restaurants of a keep choice that belong to the organisation, in the
 * order given. More of them than the plan they are chosen for has places is
 * refused: the surplus would silently go offline with the downgrade, and
 * which ones would depend on the order of the list.
 */
async function keepChoiceFor(
  orgId: string,
  ids: unknown,
  plan: PlanId | null,
  conn: DbOrTx = db,
): Promise<string[]> {
  const wanted = Array.isArray(ids) ? ids.filter((v): v is string => typeof v === "string") : [];
  const own = new Set(
    (
      await conn
        .select({ id: restaurants.id })
        .from(restaurants)
        .where(and(eq(restaurants.orgId, orgId), countsAgainstPlan))
    ).map((r) => r.id),
  );
  const keep = [...new Set(wanted)].filter((id) => own.has(id));
  const limit = plan ? PLANS[plan].restaurantLimit : null;
  if (plan && limit != null && keep.length > limit) {
    throw new BillingError(
      "too_many_restaurants",
      `Der Tarif ${PLANS[plan].name} umfasst ${limit === 1 ? "ein Restaurant" : `${limit} Restaurants`}. Bitte wählen Sie höchstens ${limit === 1 ? "eines" : limit}, das online bleibt.`,
    );
  }
  return keep;
}

// ── Loyalty add-on (decision B13) ────────────────────────────────────

/**
 * Book or cancel the loyalty add-on. Booking adds the item now, prorated on
 * the next invoice. Cancelling removes the item without a credit; the add-on
 * stays usable until the end of the paid period and is then frozen. Booking
 * it again before that date continues it without a second charge for the
 * running period.
 */
export async function setLoyaltyAddon(
  stripe: Stripe,
  args: { orgId: string; enabled: boolean },
): Promise<{ enabled: boolean; endsAt: string | null }> {
  const org = await loadOrg(args.orgId);
  const state = resolveBillingState(org);
  const { snap } = await currentSubscription(stripe, state);

  if (args.enabled) {
    if (!snap.hasLoyalty) {
      // Cancelled but still running: the time up to the period end is paid
      // (or already on the next invoice), and nothing was credited when the
      // item was removed. Taking the cancellation back must not bill that
      // time a second time.
      const paidThrough = state.addonLoyalty && state.addonLoyaltyEndsAt != null;
      await stripe.subscriptionItems.create({
        subscription: snap.id,
        price: await priceIdFor(stripe, LOYALTY_ADDON.lookupKey),
        quantity: 1,
        proration_behavior: paidThrough ? "none" : "create_prorations",
      });
    }
  } else if (snap.loyaltyItemId) {
    await stripe.subscriptionItems.del(snap.loyaltyItemId, { proration_behavior: "none" });
  }
  await syncSubscription(org.id, await stripe.subscriptions.retrieve(snap.id));
  const after = resolveBillingState(await loadOrg(org.id));
  return {
    enabled: after.addonLoyalty && !after.addonLoyaltyEndsAt,
    endsAt: after.addonLoyaltyEndsAt ? after.addonLoyaltyEndsAt.toISOString() : null,
  };
}

// ── Founding-partner discount on a running subscription (S3PR-03) ────

/**
 * Put the founding-partner coupon on the organisation's running
 * subscription, or take it off. Called by the platform action that sets or
 * removes the flag, before the flag is written, so the flag and the
 * subscription do not disagree: a Stripe refusal leaves both as they were.
 * The discount counts from the next invoice; nothing is prorated. Without a
 * live subscription there is nothing to change (checkout applies the
 * coupon later) and Stripe is not called.
 */
export async function setFoundingPartnerDiscount(
  stripe: Stripe,
  args: { orgId: string; enabled: boolean },
): Promise<{ subscriptionChanged: boolean }> {
  const org = await loadOrg(args.orgId);
  const state = resolveBillingState(org);
  if (!state.hasLiveSubscription || !state.stripeSubscriptionId) return { subscriptionChanged: false };
  const updated = await stripe.subscriptions.update(
    state.stripeSubscriptionId,
    args.enabled ? { discounts: [{ coupon: foundingPartnerCouponId() }] } : { discounts: "" },
  );
  await syncSubscription(org.id, updated);
  return { subscriptionChanged: true };
}

// ── Cancel and reactivate (decisions B10, B11) ───────────────────────

/** Cancel at the end of the paid period. Full service until then. */
export async function cancelSubscription(
  stripe: Stripe,
  args: { orgId: string },
): Promise<{ endsAt: string | null }> {
  const org = await loadOrg(args.orgId);
  const subscriptionId = requireLiveSubscription(resolveBillingState(org));
  const updated = await stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: true });
  const snap = await syncSubscription(org.id, updated);
  return { endsAt: snap.periodEnd ? snap.periodEnd.toISOString() : null };
}

/**
 * Take a cancellation back while the subscription still runs. Once it has
 * ended (or after a trial) there is nothing to resume: the answer tells the
 * billing page to start a checkout instead.
 */
export async function reactivateSubscription(
  stripe: Stripe,
  args: { orgId: string },
): Promise<{ reactivated: boolean; needsCheckout: boolean }> {
  const org = await loadOrg(args.orgId);
  const state = resolveBillingState(org);
  if (!state.hasLiveSubscription || !state.stripeSubscriptionId) {
    return { reactivated: false, needsCheckout: true };
  }
  const updated = await stripe.subscriptions.update(state.stripeSubscriptionId, {
    cancel_at_period_end: false,
  });
  await syncSubscription(org.id, updated);
  return { reactivated: true, needsCheckout: false };
}

// ── Portal (decision B16) ────────────────────────────────────────────

/**
 * Stripe customer portal: payment method, invoices, billing address,
 * cancelling. Plan changes happen on our own billing page; the portal
 * configuration (`STRIPE_PORTAL_CONFIGURATION`) should not offer them.
 */
export async function createPortalSession(
  stripe: Stripe,
  args: { orgId: string },
): Promise<{ url: string }> {
  const org = await loadOrg(args.orgId);
  if (!org.stripeCustomerId) {
    throw new BillingError(
      "no_customer",
      "Es gibt noch kein Zahlungskonto. Bitte wählen Sie zuerst einen Tarif.",
      409,
    );
  }
  const configuration = process.env.STRIPE_PORTAL_CONFIGURATION || undefined;
  const session = await stripe.billingPortal.sessions.create({
    customer: org.stripeCustomerId,
    return_url: billingPageUrl(),
    locale: "de",
    ...(configuration ? { configuration } : {}),
  });
  return { url: session.url };
}
