/**
 * Stripe webhook fixtures: event payloads in the shape of API version
 * 2026-03-25.dahlia (the version the installed SDK pins), built in code so a
 * test can set the organisation, ids and timestamps it needs.
 *
 * Nothing here talks to Stripe. `signedRequest` signs a payload with a test
 * webhook secret through the SDK's own helper, which is exactly what the
 * webhook route verifies.
 *
 * Shape notes for that API version:
 * - the billing period lives on the subscription items
 *   (`items.data[].current_period_end`), not on the subscription;
 * - an invoice points to its subscription through
 *   `parent.subscription_details.subscription`.
 */
import Stripe from "stripe";

/** Test-only webhook secret. Has the `whsec_` prefix the route insists on. */
export const TEST_WEBHOOK_SECRET = "whsec_test_platzeo_fixture_secret_0123456789";

let seq = 0;
/** Unique id with a Stripe-like prefix. */
export function stripeId(prefix: string): string {
  seq += 1;
  return `${prefix}_test_${Date.now().toString(36)}${seq.toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** Seconds since the epoch. */
export const unix = (d: Date | number = Date.now()): number =>
  Math.floor((typeof d === "number" ? d : d.getTime()) / 1000);

type PlanId = "starter" | "pro" | "kette";

const PLAN_PRICES: Record<PlanId, { id: string; lookup_key: string; unit_amount: number }> = {
  starter: { id: "price_test_starter", lookup_key: "plan_starter_monthly", unit_amount: 800 },
  pro: { id: "price_test_pro", lookup_key: "plan_pro_monthly", unit_amount: 2800 },
  kette: { id: "price_test_kette", lookup_key: "plan_kette_monthly", unit_amount: 5800 },
};
const LOYALTY_PRICE = { id: "price_test_loyalty", lookup_key: "addon_loyalty_monthly", unit_amount: 500 };

function price(p: { id: string; lookup_key: string | null; unit_amount: number }, metadata = {}) {
  return {
    id: p.id,
    object: "price",
    active: true,
    currency: "eur",
    lookup_key: p.lookup_key,
    metadata,
    recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
    type: "recurring",
    unit_amount: p.unit_amount,
  };
}

export interface SubscriptionOptions {
  id?: string;
  customer?: string;
  /** `metadata.orgId`, set by checkout through `subscription_data.metadata`. */
  orgId?: string;
  plan?: PlanId;
  /** A price the app does not know (wrong product in the dashboard). */
  unknownPrice?: boolean;
  loyalty?: boolean;
  /** Put the add-on item before the plan item. */
  loyaltyFirst?: boolean;
  status?: Stripe.Subscription.Status;
  cancelAtPeriodEnd?: boolean;
  cancelAt?: number | null;
  /** Unix seconds; default: 30 days from now. */
  periodEnd?: number;
}

/** A subscription object as `customer.subscription.*` events carry it. */
export function subscription(opts: SubscriptionOptions = {}): Stripe.Subscription {
  const id = opts.id ?? stripeId("sub");
  const periodEnd = opts.periodEnd ?? unix() + 30 * 86_400;
  const periodStart = periodEnd - 30 * 86_400;
  const item = (p: ReturnType<typeof price>, itemId: string) => ({
    id: itemId,
    object: "subscription_item",
    current_period_start: periodStart,
    current_period_end: periodEnd,
    price: p,
    quantity: 1,
    subscription: id,
  });
  const planItem = opts.unknownPrice
    ? item(price({ id: "price_test_unknown", lookup_key: null, unit_amount: 9900 }), `si_plan_${id}`)
    : item(price(PLAN_PRICES[opts.plan ?? "starter"], { kind: "plan", plan: opts.plan ?? "starter" }), `si_plan_${id}`);
  const loyaltyItem = item(price(LOYALTY_PRICE, { kind: "addon", addon: "loyalty" }), `si_loyalty_${id}`);
  const items = opts.loyalty
    ? opts.loyaltyFirst
      ? [loyaltyItem, planItem]
      : [planItem, loyaltyItem]
    : [planItem];

  return {
    id,
    object: "subscription",
    customer: opts.customer ?? stripeId("cus"),
    status: opts.status ?? "active",
    cancel_at_period_end: opts.cancelAtPeriodEnd ?? false,
    cancel_at: opts.cancelAt ?? null,
    canceled_at: null,
    collection_method: "charge_automatically",
    currency: "eur",
    items: { object: "list", data: items, has_more: false, url: `/v1/subscription_items?subscription=${id}` },
    livemode: false,
    metadata: opts.orgId ? { orgId: opts.orgId } : {},
    start_date: periodStart,
  } as unknown as Stripe.Subscription;
}

export interface SessionOptions {
  id?: string;
  mode: "subscription" | "payment";
  orgId?: string;
  customer?: string;
  subscription?: string | null;
  paymentIntent?: string | null;
  paymentStatus?: "paid" | "unpaid" | "no_payment_required";
  /** Extra metadata (`kind`, `quantity`, `plan`, legacy `restaurantId`). */
  metadata?: Record<string, string>;
  amountSubtotal?: number;
}

/** A Checkout Session as `checkout.session.*` events carry it. */
export function checkoutSession(opts: SessionOptions): Stripe.Checkout.Session {
  return {
    id: opts.id ?? stripeId("cs"),
    object: "checkout.session",
    mode: opts.mode,
    status: "complete",
    payment_status: opts.paymentStatus ?? "paid",
    customer: opts.customer ?? stripeId("cus"),
    subscription: opts.mode === "subscription" ? (opts.subscription ?? stripeId("sub")) : null,
    payment_intent: opts.mode === "payment" ? (opts.paymentIntent ?? stripeId("pi")) : null,
    client_reference_id: opts.orgId ?? null,
    metadata: { ...(opts.orgId ? { orgId: opts.orgId } : {}), ...(opts.metadata ?? {}) },
    amount_subtotal: opts.amountSubtotal ?? null,
    amount_total: opts.amountSubtotal ?? null,
    currency: "eur",
    livemode: false,
  } as unknown as Stripe.Checkout.Session;
}

export interface InvoiceOptions {
  id?: string;
  customer?: string;
  subscription: string | null;
  status?: "open" | "paid" | "draft" | "uncollectible" | "void";
  billingReason?: Stripe.Invoice.BillingReason;
  amountDue?: number;
  hostedInvoiceUrl?: string;
}

/** An invoice as `invoice.*` events carry it. */
export function invoice(opts: InvoiceOptions): Stripe.Invoice {
  return {
    id: opts.id ?? stripeId("in"),
    object: "invoice",
    customer: opts.customer ?? stripeId("cus"),
    status: opts.status ?? "open",
    billing_reason: opts.billingReason ?? "subscription_cycle",
    amount_due: opts.amountDue ?? 800,
    amount_paid: opts.status === "paid" ? (opts.amountDue ?? 800) : 0,
    attempt_count: 1,
    currency: "eur",
    hosted_invoice_url: opts.hostedInvoiceUrl ?? "https://invoice.stripe.com/i/test_fixture",
    parent: opts.subscription
      ? {
          type: "subscription_details",
          quote_details: null,
          subscription_details: { subscription: opts.subscription, metadata: {} },
        }
      : null,
    livemode: false,
  } as unknown as Stripe.Invoice;
}

/** A charge as `charge.refunded` carries it. */
export function charge(opts: {
  id?: string;
  paymentIntent: string | null;
  amount: number;
  amountRefunded: number;
  /** Copied from the payment intent; our pack checkout sets `kind: "pack"`. */
  metadata?: Record<string, string>;
}): Stripe.Charge {
  return {
    id: opts.id ?? stripeId("ch"),
    object: "charge",
    amount: opts.amount,
    amount_refunded: opts.amountRefunded,
    currency: "eur",
    payment_intent: opts.paymentIntent,
    refunded: opts.amountRefunded >= opts.amount,
    metadata: opts.metadata ?? {},
    livemode: false,
  } as unknown as Stripe.Charge;
}

/** One refund as `refund.*` carries it. */
export function refund(opts: {
  id?: string;
  paymentIntent: string | null;
  charge?: string;
  amount: number;
  status?: "pending" | "succeeded" | "failed" | "canceled";
}): Stripe.Refund {
  return {
    id: opts.id ?? stripeId("re"),
    object: "refund",
    amount: opts.amount,
    charge: opts.charge ?? stripeId("ch"),
    currency: "eur",
    metadata: {},
    payment_intent: opts.paymentIntent,
    reason: null,
    status: opts.status ?? "succeeded",
  } as unknown as Stripe.Refund;
}

/** A dispute as `charge.dispute.*` carries it. */
export function dispute(opts: {
  id?: string;
  paymentIntent: string | null;
  charge?: string;
  amount: number;
  status?: Stripe.Dispute.Status;
}): Stripe.Dispute {
  return {
    id: opts.id ?? stripeId("dp"),
    object: "dispute",
    amount: opts.amount,
    currency: "eur",
    charge: opts.charge ?? stripeId("ch"),
    payment_intent: opts.paymentIntent,
    reason: "fraudulent",
    status: opts.status ?? "needs_response",
    livemode: false,
  } as unknown as Stripe.Dispute;
}

export interface EventOptions {
  id?: string;
  /** `event.created`: a Date or Unix seconds. Default: now. */
  created?: Date | number;
  /** The connected account the event happened on; left out for our own account. */
  account?: string;
}

/** Wrap an object into an event of `type`. */
export function event(type: string, object: unknown, opts: EventOptions = {}): Stripe.Event {
  const created =
    opts.created === undefined ? unix() : typeof opts.created === "number" ? opts.created : unix(opts.created);
  return {
    id: opts.id ?? stripeId("evt"),
    object: "event",
    ...(opts.account ? { account: opts.account } : {}),
    api_version: "2026-03-25.dahlia",
    created,
    data: { object },
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    type,
  } as unknown as Stripe.Event;
}

/**
 * The raw body and `stripe-signature` header Stripe would send for `evt`,
 * signed locally with `secret`.
 */
export function signedRequest(
  evt: Stripe.Event,
  secret: string = TEST_WEBHOOK_SECRET,
): { rawBody: string; signature: string } {
  const rawBody = JSON.stringify(evt);
  // The SDK fills in timestamp, scheme and crypto provider itself.
  const signature = Stripe.webhooks.generateTestHeaderString({
    payload: rawBody,
    secret,
  } as Parameters<typeof Stripe.webhooks.generateTestHeaderString>[0]);
  return { rawBody, signature };
}
