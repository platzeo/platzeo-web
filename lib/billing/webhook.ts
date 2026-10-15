/**
 * Stripe webhook processing. The route (`app/api/billing/webhook/route.ts`)
 * only passes the raw body and the signature header in.
 *
 * Guarantees:
 * - No secret, no processing. An empty or malformed `STRIPE_WEBHOOK_SECRET`
 *   answers 503; the SDK would otherwise accept a signature made with an empty
 *   key.
 * - Idempotent: `stripe_events` holds one row per event id. A second delivery
 *   of a processed event answers 200 and changes nothing. Two simultaneous
 *   deliveries serialise on that row.
 * - Out-of-order safe: handlers work from the event payload and compare
 *   `event.created` with the newest event applied per object
 *   (`stripe_objects`, see subscription.ts). They never call Stripe.
 *   Trade-off: two events for one object created in the same second cannot
 *   be ordered by time; ties are broken by event kind (created < updated <
 *   deleted). The nightly reconcile job re-reads every live subscription from
 *   Stripe and corrects anything this leaves behind.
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
  creditLedger,
  organisations,
  restaurants,
  stripeEvents,
  stripeObjects,
} from "@/lib/db/schema";
import { recordBillingStateChanged, recordPackCredits } from "@/lib/events/billing";
import { changeCredits, findPackPurchase } from "./credits";
import { sendBillingMail, sendPlatformAlert } from "./notify";
import { PAST_DUE_GRACE_DAYS, RESERVATION_PACK } from "./plans";
import type { Tx } from "./state";
import { logStatusChange, organisationStatusChange } from "./status-log";
import {
  PermanentBillingError,
  applySubscriptionSnapshot,
  findOrgForSubscription,
  isUuid,
  snapshotOf,
  type BillingEffect,
} from "./subscription";
import { addDays, formatBerlinDate } from "./time";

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
  "charge.dispute.created",
  "customer.updated",
  "customer.deleted",
] as const;

/** How often an unexpected failure is answered with 500 before giving up on retries. */
const MAX_RETRY_ATTEMPTS = 3;

interface Handled {
  /** False: nothing to do for this event (recorded as `ignored`). */
  handled: boolean;
  note?: string;
  effects: BillingEffect[];
}

const ignored = (note: string): Handled => ({ handled: false, note, effects: [] });
const done = (effects: BillingEffect[] = [], note?: string): Handled => ({
  handled: true,
  note,
  effects,
});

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

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Process a verified event. Also the entry point for replaying a `failed`
 * event from its stored payload (`replayStripeEvent`).
 */
export async function processStripeEvent(event: Stripe.Event): Promise<WebhookResponse> {
  const created = new Date(event.created * 1000);
  const objectId = (event.data.object as { id?: string }).id ?? null;

  type Outcome =
    | { kind: "duplicate" }
    | { kind: "ok"; status: "processed" | "ignored"; effects: BillingEffect[] }
    | { kind: "failed"; permanent: boolean; attempts: number; message: string };

  let outcome: Outcome;
  try {
    outcome = await db.transaction(async (tx): Promise<Outcome> => {
      // The upsert takes the row lock: a concurrent delivery of the same
      // event waits here and then sees the first one's result.
      const [row] = await tx
        .insert(stripeEvents)
        .values({
          id: event.id,
          type: event.type,
          created,
          objectId: objectId ? objectId.slice(0, 255) : null,
          status: "processing",
          attempts: 1,
        })
        .onConflictDoUpdate({
          target: stripeEvents.id,
          set: { attempts: sql`${stripeEvents.attempts} + 1` },
        })
        .returning({
          status: stripeEvents.status,
          attempts: stripeEvents.attempts,
          inserted: sql<boolean>`(xmax = 0)`,
        });
      if (!row.inserted && (row.status === "processed" || row.status === "ignored")) {
        return { kind: "duplicate" };
      }

      try {
        // Savepoint: a failing handler rolls back its own writes, the log row stays.
        const result = await tx.transaction((sp) => dispatch(sp, event, created));
        const status = result.handled ? "processed" : "ignored";
        await tx
          .update(stripeEvents)
          .set({
            status,
            error: result.note ?? null,
            processedAt: new Date(),
            payload: null,
          })
          .where(eq(stripeEvents.id, event.id));
        return { kind: "ok", status, effects: result.effects };
      } catch (err) {
        const message = errorMessage(err);
        await tx
          .update(stripeEvents)
          .set({
            status: "failed",
            error: message.slice(0, 2000),
            processedAt: new Date(),
            payload: event as unknown as Record<string, unknown>,
          })
          .where(eq(stripeEvents.id, event.id));
        return {
          kind: "failed",
          permanent: err instanceof PermanentBillingError,
          attempts: row.attempts,
          message,
        };
      }
    });
  } catch (err) {
    // The log itself could not be written (database down). Stripe retries.
    console.error(`[billing] webhook ${event.type} (${event.id}) could not be recorded:`, errorMessage(err));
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
    body: outcome.status === "ignored" ? { received: true, ignored: true } : { received: true },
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
  const [row] = await db
    .select({ status: stripeEvents.status, payload: stripeEvents.payload })
    .from(stripeEvents)
    .where(eq(stripeEvents.id, eventId))
    .limit(1);
  if (!row) return { status: 404, body: { error: "Unknown event" } };
  if (row.status !== "failed" || !row.payload) {
    return { status: 409, body: { error: "Only failed events can be replayed" } };
  }
  return processStripeEvent(row.payload as Stripe.Event);
}

// ── Dispatch ─────────────────────────────────────────────────────────

async function dispatch(tx: Tx, event: Stripe.Event, at: Date): Promise<Handled> {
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
    case "charge.dispute.created":
      return handleDispute(tx, event.data.object as Stripe.Dispute);

    case "customer.updated":
      return handleCustomerUpdated(tx, event.data.object as Stripe.Customer);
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
  if (session.mode !== "subscription" && session.metadata?.kind !== "pack") {
    return ignored(`checkout session in mode ${session.mode} without a known purpose`);
  }
  const orgId = await orgIdOfSession(tx, session);
  const [org] = await tx
    .select()
    .from(organisations)
    .where(eq(organisations.id, orgId))
    .for("update");
  if (!org) throw new PermanentBillingError(`organisation ${orgId} of checkout session ${session.id} not found`);
  const paid = session.payment_status === "paid" || session.payment_status === "no_payment_required";

  if (session.mode === "subscription") {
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
        .where(eq(stripeObjects.objectId, subscriptionId))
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

  // One-time payment for reservation packs.
  if (!paid) return ignored("pack payment pending (asynchronous payment method)");
  let quantity = Number.parseInt(session.metadata?.quantity ?? "1", 10);
  if (!Number.isInteger(quantity) || quantity < 1) quantity = 1;
  quantity = Math.min(quantity, RESERVATION_PACK.maxQuantity);
  if (typeof session.amount_subtotal === "number") {
    // Never credit more packs than were paid for.
    quantity = Math.min(quantity, Math.floor(session.amount_subtotal / RESERVATION_PACK.priceCents));
  }
  if (quantity < 1) return ignored("pack payment below the price of one pack");

  const credits = quantity * RESERVATION_PACK.size;
  const change = await changeCredits(tx, {
    orgId: org.id,
    delta: credits,
    reason: "purchase",
    stripeRef: session.id,
    stripePaymentIntent: idOf(session.payment_intent),
    note: `${quantity} × ${RESERVATION_PACK.name}`,
  });
  if (!change.applied) return done([], "pack already credited");
  await recordPackCredits(
    { system: "stripe" },
    {
      action: "billing.pack.purchased",
      orgId: org.id,
      orgName: org.name,
      before: change.balance - change.delta,
      after: change.balance,
      summary: `Reservierungspaket gekauft: ${credits} Reservierungen gutgeschrieben`,
    },
    tx,
  );
  if (!org.stripeCustomerId && idOf(session.customer)) {
    await tx
      .update(organisations)
      .set({ stripeCustomerId: idOf(session.customer) })
      .where(eq(organisations.id, org.id));
  }
  return done([
    {
      orgId: org.id,
      kind: "pack_purchased",
      key: session.id,
      ctx: { count: credits, credits: change.balance },
    },
  ]);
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
      .where(eq(stripeObjects.objectId, invoice.id))
      .for("update");
    if (seen?.ended) return ignored("invoice already paid");
    if (seen && at.getTime() < seen.lastEventCreated.getTime()) return ignored("older invoice event");
    const values = {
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
      .onConflictDoUpdate({ target: stripeObjects.objectId, set: { ...values, updatedAt: new Date() } });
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

// ── Refunds and disputes of pack payments (decision B6) ──────────────

/** Credits a refund of `amountRefunded` (cumulative, in cents) should have taken back in total. */
function creditsForRefund(purchased: number, amount: number, amountRefunded: number): number {
  if (amount <= 0) return 0;
  return Math.min(purchased, Math.floor((purchased * amountRefunded) / amount));
}

/** What earlier refund events for this payment were meant to take back (not what the balance allowed). */
async function intendedTakenBack(
  tx: Tx,
  paymentIntentId: string,
  purchased: number,
  amount: number,
): Promise<{ byRefunds: number; disputed: boolean }> {
  const rows = await tx
    .select({ reason: creditLedger.reason, stripeRef: creditLedger.stripeRef })
    .from(creditLedger)
    .where(
      and(
        eq(creditLedger.stripePaymentIntent, paymentIntentId),
        sql`${creditLedger.reason} IN ('refund', 'dispute')`,
      ),
    );
  let maxRefunded = 0;
  let disputed = false;
  for (const r of rows) {
    if (r.reason === "dispute") disputed = true;
    const cents = Number.parseInt((r.stripeRef ?? "").split(":")[1] ?? "", 10);
    if (r.reason === "refund" && Number.isFinite(cents)) maxRefunded = Math.max(maxRefunded, cents);
  }
  return { byRefunds: creditsForRefund(purchased, amount, maxRefunded), disputed };
}

async function handleRefund(tx: Tx, charge: Stripe.Charge): Promise<Handled> {
  const paymentIntentId = idOf(charge.payment_intent);
  if (!paymentIntentId) return ignored("refund of a charge without a payment intent");
  const purchase = await findPackPurchase(tx, paymentIntentId);
  if (!purchase) return ignored("refund of a payment that bought no pack");

  const before = await intendedTakenBack(tx, paymentIntentId, purchase.delta, charge.amount);
  if (before.disputed) return done([], "credits already removed by a dispute");
  const target = creditsForRefund(purchase.delta, charge.amount, charge.amount_refunded);
  const remove = target - before.byRefunds;
  if (remove <= 0) return done([], "no further credits to remove");
  const taken = await changeCredits(tx, {
    orgId: purchase.orgId,
    delta: -remove,
    reason: "refund",
    // Cumulative amount in the reference: a replay is a no-op, a second
    // partial refund is a new row.
    stripeRef: `${charge.id}:${charge.amount_refunded}`,
    stripePaymentIntent: paymentIntentId,
    note: `Erstattung ${charge.amount_refunded} von ${charge.amount} ${charge.currency}`,
  });
  if (taken.applied) {
    await recordPackCredits(
      { system: "stripe" },
      {
        action: "billing.credits.changed",
        orgId: purchase.orgId,
        before: taken.balance - taken.delta,
        after: taken.balance,
        summary: "Paketguthaben verringert: Zahlung erstattet",
      },
      tx,
    );
  }
  return done();
}

async function handleDispute(tx: Tx, dispute: Stripe.Dispute): Promise<Handled> {
  const paymentIntentId = idOf(dispute.payment_intent);
  const purchase = paymentIntentId ? await findPackPurchase(tx, paymentIntentId) : null;
  if (!purchase || !paymentIntentId) {
    // Not a pack: a disputed subscription payment needs a human.
    return {
      handled: false,
      note: "dispute of a payment that bought no pack; platform alerted",
      effects: [
        {
          orgId: null,
          kind: "alert_dispute",
          key: dispute.id,
          ctx: {
            detail: `Dispute ${dispute.id}, Charge ${idOf(dispute.charge) ?? "unbekannt"}, ${dispute.amount} ${dispute.currency}, Grund: ${dispute.reason}.`,
          },
        },
      ],
    };
  }
  const [org] = await tx
    .select({ name: organisations.name })
    .from(organisations)
    .where(eq(organisations.id, purchase.orgId))
    .limit(1);
  const before = await intendedTakenBack(tx, paymentIntentId, purchase.delta, dispute.amount);
  const remove = before.disputed ? 0 : purchase.delta - before.byRefunds;
  if (remove > 0) {
    const taken = await changeCredits(tx, {
      orgId: purchase.orgId,
      delta: -remove,
      reason: "dispute",
      stripeRef: dispute.id,
      stripePaymentIntent: paymentIntentId,
      note: `Zahlung angefochten (${dispute.reason})`,
    });
    if (taken.applied) {
      await recordPackCredits(
        { system: "stripe" },
        {
          action: "billing.credits.changed",
          orgId: purchase.orgId,
          orgName: org?.name ?? null,
          before: taken.balance - taken.delta,
          after: taken.balance,
          summary: "Paketguthaben verringert: Zahlung angefochten",
        },
        tx,
      );
    }
  }
  return done([
    {
      orgId: purchase.orgId,
      kind: "alert_dispute",
      key: dispute.id,
      ctx: {
        orgName: org?.name,
        detail: `Dispute ${dispute.id} für einen Paketkauf, ${dispute.amount} ${dispute.currency}. ${remove} Reservierungen wurden aus dem Guthaben entfernt.`,
      },
    },
  ]);
}

// ── Customer ─────────────────────────────────────────────────────────

async function handleCustomerUpdated(tx: Tx, customer: Stripe.Customer): Promise<Handled> {
  const email = (customer.email ?? "").trim().toLowerCase();
  if (!email) return ignored("customer without an e-mail address");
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

