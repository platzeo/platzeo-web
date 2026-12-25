/**
 * Stripe webhook processing. The route (`app/api/billing/webhook/route.ts`)
 * only passes the raw body and the signature header in.
 *
 * Guarantees:
 * - No secret, no processing. An empty or malformed `STRIPE_WEBHOOK_SECRET`
 *   answers 503; the SDK would otherwise accept a signature made with an empty
 *   key.
 * - Idempotent: `stripe_events` holds one row per account and event id. A
 *   second delivery of a processed event answers 200 and changes nothing. Two
 *   simultaneous deliveries serialise on that row (stripe-events.ts).
 * - Out-of-order safe: handlers work from the event payload and compare
 *   `event.created` with the newest event applied per object
 *   (`stripe_objects`, see subscription.ts). They never call Stripe.
 *   Trade-off: two events for one object created in the same second cannot
 *   be ordered by time; ties are broken by event kind (created < updated <
 *   deleted). The nightly reconcile job re-reads every live subscription from
 *   Stripe and corrects anything this leaves behind.
 * - Payments of packs end the same in every order: a refund or dispute that
 *   comes before its purchase waits for it (packs.ts, stripe-payments.ts).
 * - Events of a connected account never reach the handlers for our own
 *   subscriptions and packs.
 * - Never a 500 for an event it does not understand: unknown types are
 *   recorded as `ignored`. An event a retry cannot fix (unknown organisation,
 *   unknown price) is recorded as `failed` with its error and payload and
 *   answered with 200. Any other error is recorded the same way and answered
 *   with 500 so Stripe retries, at most three times; after that 200.
 */
import { and, eq, sql } from "drizzle-orm";
import Stripe from "stripe";
import { db } from "@/lib/db";
import {
  organisations,
  restaurants,
  stripeEvents,
  stripeObjects,
} from "@/lib/db/schema";
import { reportError } from "@/lib/error-report";
import { recordBillingStateChanged } from "@/lib/events/billing";
import { PermanentBillingError } from "./errors";
import { sendBillingMail, sendPlatformAlert } from "./notify";
import { handleDispute, handleDisputeStatus, handlePackPurchase, handleRefund, handleRefundStatus } from "./packs";
import { PAST_DUE_GRACE_DAYS, packUnitOf } from "./plans";
import type { Tx } from "./state";
import { logStatusChange, organisationStatusChange } from "./status-log";
import {
  PLATFORM_ACCOUNT,
  accountOf,
  claimNewest,
  done,
  errorMessage,
  ignored,
  overdueWaitingEvents,
  runStripeEvent,
  type EventOutcome,
  type Handled,
} from "./stripe-events";
import {
  applySubscriptionSnapshot,
  findOrgForSubscription,
  isUuid,
  platformObject,
  snapshotOf,
  type BillingEffect,
} from "./subscription";
import { addDays, formatBerlinDate } from "./time";
import { processConnectEvent } from "@/lib/payments/webhook";

export interface WebhookResponse {
  status: number;
  body: Record<string, unknown>;
}

/** Events the endpoint must be subscribed to (also printed by scripts/stripe-setup.mjs). */
export const STRIPE_WEBHOOK_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "invoice.payment_failed",
  "invoice.payment_action_required",
  "charge.refunded",
  "refund.created",
  "refund.updated",
  "refund.failed",
  "charge.dispute.created",
  "charge.dispute.updated",
  "charge.dispute.closed",
  "customer.updated",
  "customer.deleted",
] as const;

/** How often an unexpected failure is answered with 500 before giving up on retries. */
const MAX_RETRY_ATTEMPTS = 3;

export function webhookSecret(): string | null {
  const secret = (process.env.STRIPE_WEBHOOK_SECRET ?? "").trim();
  return secret.startsWith("whsec_") && secret.length >= 12 ? secret : null;
}

/** Verify the signature against the raw body and process the event. */
export async function handleStripeWebhook(input: {
  rawBody: string;
  signature: string | null;
  /** Defaults to `STRIPE_WEBHOOK_SECRET`. */
  secret?: string | null;
}): Promise<WebhookResponse> {
  const secret = input.secret === undefined ? webhookSecret() : normaliseSecret(input.secret);
  if (!secret) {
    console.error("[billing] webhook refused: STRIPE_WEBHOOK_SECRET is empty or not a whsec_ secret");
    reportError(new Error("STRIPE_WEBHOOK_SECRET is missing"), { source: "billing" });
    return { status: 503, body: { error: "Webhook is not configured" } };
  }
  if (!input.signature) {
    return { status: 400, body: { error: "Missing signature" } };
  }
  let event: Stripe.Event;
  try {
    // Static helper: verifying needs the webhook secret only, no API key.
    event = Stripe.webhooks.constructEvent(input.rawBody, input.signature, secret);
  } catch (err) {
    console.error("[billing] webhook signature verification failed:", errorMessage(err));
    return { status: 400, body: { error: "Invalid signature" } };
  }
  return processStripeEvent(event);
}

function normaliseSecret(secret: string | null): string | null {
  const s = (secret ?? "").trim();
  return s.startsWith("whsec_") && s.length >= 12 ? s : null;
}

/**
 * Process a verified event. Also the entry point for replaying a `failed`
 * event from its stored payload (`replayStripeEvent`).
 */
export async function processStripeEvent(
  event: Stripe.Event,
  opts: { recheck?: boolean } = {},
): Promise<WebhookResponse> {
  let outcome: EventOutcome;
  try {
    outcome = await runStripeEvent(event, (tx) => dispatch(tx, event, new Date(event.created * 1000)), opts);
  } catch (err) {
    // The log itself could not be written (database down). Stripe retries.
    console.error(`[billing] webhook ${event.type} (${event.id}) could not be recorded:`, errorMessage(err));
    reportError(err, { source: "billing", stripeEvent: event });
    return { status: 500, body: { error: "Webhook handler failed" } };
  }

  if (outcome.kind === "duplicate") {
    return { status: 200, body: { received: true, duplicate: true } };
  }

  if (outcome.kind === "failed") {
    console.error(
      `[billing] webhook ${event.type} (${event.id}) failed, attempt ${outcome.attempts}:`,
      outcome.message,
    );
    reportError(outcome.error ?? new Error(outcome.message), { source: "billing", stripeEvent: event });
    if (outcome.attempts === 1) {
      await sendPlatformAlert("alert_webhook_failed", {
        detail: `Ereignis ${event.id} (${event.type}): ${outcome.message}`,
      }).catch(() => undefined);
    }
    const giveUp = outcome.permanent || outcome.attempts >= MAX_RETRY_ATTEMPTS;
    return giveUp
      ? { status: 200, body: { received: true, failed: true } }
      : { status: 500, body: { error: "Webhook handler failed" } };
  }

  // Mails go out after the commit, each at most once.
  await Promise.allSettled(outcome.effects.map(runEffect));
  return {
    status: 200,
    body: outcome.status === "processed" ? { received: true } : { received: true, [outcome.status]: true },
  };
}

/** Send the mail an effect stands for. */
export async function runEffect(effect: BillingEffect): Promise<void> {
  if (effect.kind.startsWith("alert_")) {
    await sendPlatformAlert(
      effect.kind as Extract<BillingEffect["kind"], `alert_${string}`>,
      effect.ctx,
      effect.orgId ? { orgId: effect.orgId, key: effect.key } : undefined,
    );
  } else if (effect.orgId) {
    await sendBillingMail(effect.orgId, effect.kind, effect.key, effect.ctx);
  }
}

/** Process a `failed` event again from its stored payload, after the cause was fixed. */
export async function replayStripeEvent(eventId: string): Promise<WebhookResponse> {
  // The same id on two accounts does not happen at Stripe; a failed one goes first.
  const [row] = await db
    .select({ accountId: stripeEvents.accountId, status: stripeEvents.status, payload: stripeEvents.payload })
    .from(stripeEvents)
    .where(eq(stripeEvents.id, eventId))
    .orderBy(sql`${stripeEvents.status} = 'failed' DESC`)
    .limit(1);
  if (!row) return { status: 404, body: { error: "Unknown event" } };
  if (row.status !== "failed" || !row.payload) {
    return { status: 409, body: { error: "Only failed events can be replayed" } };
  }
  const event = row.payload as Stripe.Event;
  return row.accountId === PLATFORM_ACCOUNT ? processStripeEvent(event) : processConnectEvent(event);
}

/**
 * Look again at the refunds and disputes that have waited a day for their
 * purchase. One that still finds none is recorded as `failed`, which puts it
 * on the platform's billing page. Answers how many that were.
 */
export async function recheckWaitingEvents(now: Date): Promise<number> {
  let failed = 0;
  for (const event of await overdueWaitingEvents(now, "platform")) {
    const result = await processStripeEvent(event, { recheck: true });
    if (result.body.failed) failed += 1;
  }
  return failed;
}

// ── Dispatch ─────────────────────────────────────────────────────────

async function dispatch(tx: Tx, event: Stripe.Event, at: Date): Promise<Handled> {
  if (accountOf(event) !== PLATFORM_ACCOUNT) return ignored("event of a connected account");
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      return handleCheckoutSession(tx, event.data.object as Stripe.Checkout.Session);
    case "checkout.session.async_payment_failed":
      return ignored("asynchronous payment failed; nothing was credited");

    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      return handleSubscription(tx, event.type, event.data.object as Stripe.Subscription, at);

    case "invoice.paid":
    case "invoice.payment_failed":
    case "invoice.payment_action_required":
      return handleInvoice(tx, event.type, event.data.object as Stripe.Invoice, at);

    case "charge.refunded":
      return handleRefund(tx, event.data.object as Stripe.Charge);
    case "refund.created":
    case "refund.updated":
    case "refund.failed":
      return handleRefundStatus(tx, event.data.object as Stripe.Refund);
    case "charge.dispute.created":
      return handleDispute(tx, event.data.object as Stripe.Dispute);
    case "charge.dispute.updated":
    case "charge.dispute.closed":
      return handleDisputeStatus(tx, event.data.object as Stripe.Dispute);

    case "customer.updated":
      return handleCustomerUpdated(tx, event.data.object as Stripe.Customer, at);
    case "customer.deleted":
      return handleCustomerDeleted(tx, event.data.object as { id: string });

    default:
      return ignored("event type not handled");
  }
}

// ── Checkout ─────────────────────────────────────────────────────────

const idOf = (ref: string | { id: string } | null | undefined): string | null =>
  !ref ? null : typeof ref === "string" ? ref : ref.id;

async function orgIdOfSession(tx: Tx, session: Stripe.Checkout.Session): Promise<string> {
  const direct = session.metadata?.orgId ?? session.client_reference_id;
  if (isUuid(direct)) return direct;
  // Sessions created before organisations were the billing entity.
  const restaurantId = session.metadata?.restaurantId;
  if (isUuid(restaurantId)) {
    const [r] = await tx
      .select({ orgId: restaurants.orgId })
      .from(restaurants)
      .where(eq(restaurants.id, restaurantId))
      .limit(1);
    if (r?.orgId) return r.orgId;
  }
  throw new PermanentBillingError(`checkout session ${session.id} names no organisation`);
}

async function handleCheckoutSession(tx: Tx, session: Stripe.Checkout.Session): Promise<Handled> {
  if (session.mode !== "subscription" && !packUnitOf(session.metadata?.kind)) {
    return ignored(`checkout session in mode ${session.mode} without a known purpose`);
  }
  const orgId = await orgIdOfSession(tx, session);
  if (session.mode !== "subscription") return handlePackPurchase(tx, session, orgId);

  const [org] = await tx
    .select()
    .from(organisations)
    .where(eq(organisations.id, orgId))
    .for("update");
  if (!org) throw new PermanentBillingError(`organisation ${orgId} of checkout session ${session.id} not found`);
  const paid = session.payment_status === "paid" || session.payment_status === "no_payment_required";
  if (!paid) return ignored("subscription checkout not paid yet");
  // The session only links customer and subscription. Plan, status and
  // add-on come from the subscription events, read from the purchased
  // prices, never from session metadata.
  const customerId = idOf(session.customer);
  const subscriptionId = idOf(session.subscription);
  const set: Partial<typeof organisations.$inferInsert> = {};
  if (customerId && !org.stripeCustomerId) set.stripeCustomerId = customerId;
  const hasLive =
    !!org.stripeSubscriptionId &&
    ["active", "trialing", "past_due", "unpaid", "paused"].includes(org.stripeSubscriptionStatus ?? "");
  if (subscriptionId && !hasLive && org.stripeSubscriptionId !== subscriptionId) {
    const [known] = await tx
      .select({ id: stripeObjects.objectId })
      .from(stripeObjects)
      .where(platformObject(subscriptionId))
      .limit(1);
    if (!known) {
      // Remember the id so the subscription events (and the reconcile job)
      // find the organisation even without metadata. Not live until then.
      set.stripeSubscriptionId = subscriptionId;
      set.stripeSubscriptionStatus = "incomplete";
    }
  }
  if (Object.keys(set).length > 0) {
    await tx
      .update(organisations)
      .set({ ...set, updatedAt: new Date() })
      .where(eq(organisations.id, org.id));
  }
  return done([], "customer and subscription linked");
}

// ── Subscription ─────────────────────────────────────────────────────

async function handleSubscription(
  tx: Tx,
  type: string,
  sub: Stripe.Subscription,
  at: Date,
): Promise<Handled> {
  const snap = snapshotOf(sub);
  const org = await findOrgForSubscription(tx, snap);
  if (!org) {
    // The Stripe account is shared with other products. A subscription that
    // belongs to no organisation, was not started by our checkout (no
    // `metadata.orgId`) and carries none of our prices is not ours.
    if (!snap.orgId && !snap.plan && !snap.hasLoyalty) {
      return ignored("subscription of another product: no organisation and none of our prices");
    }
    throw new PermanentBillingError(
      `no organisation for subscription ${snap.id} (customer ${snap.customerId ?? "unknown"})`,
    );
  }
  const result = await applySubscriptionSnapshot(tx, {
    orgId: org.id,
    snap,
    at,
    source: type.endsWith(".deleted") ? "deleted" : type.endsWith(".created") ? "created" : "updated",
    eventType: type,
  });
  return result.outcome === "applied"
    ? done(result.effects)
    : { handled: false, note: `subscription event ${result.outcome}`, effects: result.effects };
}

// ── Invoices (decision B9) ───────────────────────────────────────────

function subscriptionIdOfInvoice(invoice: Stripe.Invoice): string | null {
  const modern = invoice.parent?.subscription_details?.subscription;
  if (modern) return idOf(modern);
  const legacy = (invoice as unknown as { subscription?: string | { id: string } | null }).subscription;
  return idOf(legacy);
}

async function handleInvoice(
  tx: Tx,
  type: "invoice.paid" | "invoice.payment_failed" | "invoice.payment_action_required",
  invoice: Stripe.Invoice,
  at: Date,
): Promise<Handled> {
  const subscriptionId = subscriptionIdOfInvoice(invoice);
  if (!subscriptionId) return ignored("invoice without a subscription");

  const [org] = await tx
    .select()
    .from(organisations)
    .where(eq(organisations.stripeSubscriptionId, subscriptionId))
    .for("update");
  if (!org) return ignored("invoice of a subscription no organisation is on");

  // Ordering per invoice: a paid invoice is final, and an older event never
  // overrides a newer one.
  if (invoice.id) {
    const [seen] = await tx
      .select()
      .from(stripeObjects)
      .where(platformObject(invoice.id))
      .for("update");
    if (seen?.ended) return ignored("invoice already paid");
    if (seen && at.getTime() < seen.lastEventCreated.getTime()) return ignored("older invoice event");
    const values = {
      accountId: PLATFORM_ACCOUNT,
      objectId: invoice.id,
      kind: "invoice",
      orgId: org.id,
      lastEventCreated: at,
      lastEventType: type,
      lastStatus: invoice.status ?? null,
      ended: type === "invoice.paid",
    };
    await tx
      .insert(stripeObjects)
      .values(values)
      .onConflictDoUpdate({
        target: [stripeObjects.accountId, stripeObjects.objectId],
        set: { ...values, updatedAt: new Date() },
      });
  }

  if (type === "invoice.payment_action_required") {
    return done([
      {
        orgId: org.id,
        kind: "payment_action_required",
        key: invoice.id ?? `${subscriptionId}:${at.toISOString()}`,
        ctx: { invoiceUrl: invoice.hosted_invoice_url ?? undefined },
      },
    ]);
  }

  if (type === "invoice.payment_failed") {
    if (invoice.billing_reason === "subscription_create") {
      return ignored("first payment at checkout failed; nothing was active");
    }
    if (org.billingStatus !== "active" && org.billingStatus !== "past_due") {
      return ignored(`payment failed while ${org.billingStatus}`);
    }
    const since = org.pastDueSince ?? at;
    if (org.billingStatus === "active" || !org.pastDueSince) {
      await tx
        .update(organisations)
        .set({ billingStatus: "past_due", pastDueSince: since, updatedAt: new Date() })
        .where(eq(organisations.id, org.id));
      await logStatusChange(tx, organisationStatusChange("stripe", org.id, org, { billingStatus: "past_due" }, since));
      await recordBillingStateChanged(
        { system: "stripe" },
        {
          organisation: org,
          before: org,
          after: { ...org, billingStatus: "past_due", pastDueSince: since },
        },
        tx,
      );
    }
    return done([
      {
        orgId: org.id,
        kind: "payment_failed",
        key: since.toISOString().slice(0, 10),
        ctx: { date: formatBerlinDate(addDays(since, PAST_DUE_GRACE_DAYS)) },
      },
    ]);
  }

  // invoice.paid
  const pausedForPayment = org.billingStatus === "paused" && org.pausedReason === "payment_failed";
  if (org.billingStatus !== "past_due" && !pausedForPayment) return done([], "nothing was overdue");
  await tx
    .update(organisations)
    .set({
      billingStatus: "active",
      pastDueSince: null,
      pausedAt: null,
      pausedReason: null,
      // The matching subscription event confirms this; until then the stored
      // Stripe status must not contradict the billing status.
      stripeSubscriptionStatus: "active",
      updatedAt: new Date(),
    })
    .where(eq(organisations.id, org.id));
  await logStatusChange(tx, organisationStatusChange("stripe", org.id, org, { billingStatus: "active" }, at));
  await recordBillingStateChanged(
    { system: "stripe" },
    {
      organisation: org,
      before: org,
      after: { ...org, billingStatus: "active", pastDueSince: null, pausedReason: null },
    },
    tx,
  );
  return done([
    {
      orgId: org.id,
      kind: "payment_recovered",
      key: `${subscriptionId}:${(org.pastDueSince ?? at).toISOString().slice(0, 10)}`,
      ctx: {},
    },
  ]);
}

// ── Customer ─────────────────────────────────────────────────────────

async function handleCustomerUpdated(tx: Tx, customer: Stripe.Customer, at: Date): Promise<Handled> {
  const email = (customer.email ?? "").trim().toLowerCase();
  if (!email) return ignored("customer without an e-mail address");
  const [org] = await tx
    .select({ id: organisations.id })
    .from(organisations)
    .where(eq(organisations.stripeCustomerId, customer.id))
    .limit(1);
  if (!org) return ignored("unknown customer");
  const newest = await claimNewest(tx, {
    accountId: PLATFORM_ACCOUNT,
    objectId: customer.id,
    kind: "customer",
    orgId: org.id,
    at,
    type: "customer.updated",
  });
  if (!newest) return ignored("older customer event");
  const rows = await tx
    .update(organisations)
    .set({ billingEmail: email, updatedAt: new Date() })
    .where(
      and(
        eq(organisations.stripeCustomerId, customer.id),
        sql`lower(${organisations.billingEmail}) <> ${email}`,
      ),
    )
    .returning({ id: organisations.id });
  return rows.length > 0 ? done([], "billing e-mail updated") : ignored("nothing to update");
}

async function handleCustomerDeleted(tx: Tx, customer: { id: string }): Promise<Handled> {
  // Forget the customer so the next checkout creates a new one instead of
  // failing on a deleted id. A subscription of that customer ends with its
  // own `customer.subscription.deleted` event.
  const rows = await tx
    .update(organisations)
    .set({ stripeCustomerId: null, updatedAt: new Date() })
    .where(eq(organisations.stripeCustomerId, customer.id))
    .returning({ id: organisations.id });
  return rows.length > 0 ? done([], "customer unlinked") : ignored("unknown customer");
}

