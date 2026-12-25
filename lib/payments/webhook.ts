/**
 * Events of the restaurants' Stripe accounts (/api/payments/webhook), an
 * endpoint of its own with a secret of its own. The event log is the one of
 * our own webhook (lib/billing/stripe-events.ts): each event takes effect
 * once, with the account in the key.
 *
 * An event is written down whoever is talking to Stripe about the payment at
 * the moment (lease.ts): it says what has happened, and asks Stripe nothing.
 *
 * An event of an account that is none of ours, or of the other mode, changes
 * nothing. Stripe sends both modes to the endpoint of a live platform.
 */
import { and, eq, isNotNull } from "drizzle-orm";
import Stripe from "stripe";
import { db } from "@/lib/db";
import { paymentAccounts, paymentAttempts, stripeEvents } from "@/lib/db/schema";
import type { Tx } from "@/lib/billing/state";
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
} from "@/lib/billing/stripe-events";
import { sendBillingMail, sendPlatformAlert } from "@/lib/billing/notify";
import { loggable } from "@/lib/stripe-error";
import { accountReported } from "./account";
import { livemode, paymentsConfig } from "./config";
import { disputeReported, refundReported } from "./money-back";
import type { AfterCommit } from "./announce";
import { applyIntentIn } from "./settle";

/** Events the endpoint for connected accounts must be subscribed to. */
export const CONNECT_WEBHOOK_EVENTS = [
  "account.updated",
  "account.application.deauthorized",
  "setup_intent.succeeded",
  "setup_intent.setup_failed",
  "setup_intent.canceled",
  "payment_intent.succeeded",
  "payment_intent.processing",
  "payment_intent.payment_failed",
  "payment_intent.canceled",
  "refund.created",
  "refund.updated",
  "refund.failed",
  "charge.dispute.created",
  "charge.dispute.updated",
  "charge.dispute.closed",
] as const;

const MAX_RETRY_ATTEMPTS = 3;

type Answer = { status: number; body: Record<string, unknown> };

export async function handleConnectWebhook(input: { rawBody: string; signature: string | null }): Promise<Answer> {
  const config = paymentsConfig();
  if (!config) return { status: 503, body: { error: "Webhook is not configured", code: "PAYMENTS_NOT_CONFIGURED" } };
  if (!input.signature) return { status: 400, body: { error: "Missing signature" } };
  let event: Stripe.Event;
  try {
    event = Stripe.webhooks.constructEvent(input.rawBody, input.signature, config.webhookSecret);
  } catch (err) {
    console.warn("[payments] webhook signature verification failed:", errorMessage(err));
    return { status: 400, body: { error: "Invalid signature" } };
  }
  return processConnectEvent(event);
}

export async function processConnectEvent(event: Stripe.Event, opts: { recheck?: boolean } = {}): Promise<Answer> {
  if (accountOf(event) === PLATFORM_ACCOUNT || event.livemode !== livemode()) {
    return { status: 200, body: { received: true, ignored: true } };
  }
  const after: AfterCommit = [];
  let outcome: EventOutcome;
  try {
    outcome = await runStripeEvent(
      event,
      (tx) => {
        after.length = 0;
        return dispatch(tx, event, after);
      },
      opts,
    );
  } catch (err) {
    console.error(`[payments] event ${event.type} (${event.id}) could not be recorded:`, loggable(err));
    return { status: 500, body: { error: "Webhook handler failed" } };
  }
  if (outcome.kind === "duplicate") return { status: 200, body: { received: true, duplicate: true } };
  if (outcome.kind === "failed") {
    console.error(`[payments] event ${event.type} (${event.id}) failed, attempt ${outcome.attempts}:`, new Error(outcome.message));
    if (outcome.attempts === 1) {
      await sendPlatformAlert("alert_webhook_failed", {
        detail: `Ereignis ${event.id} (${event.type}) von ${accountOf(event)}: ${outcome.message}`,
      }).catch(() => undefined);
    }
    return outcome.permanent || outcome.attempts >= MAX_RETRY_ATTEMPTS
      ? { status: 200, body: { received: true, failed: true } }
      : { status: 500, body: { error: "Webhook handler failed" } };
  }
  for (const run of after) run();
  await Promise.allSettled(
    outcome.effects.flatMap((e) => (e.orgId ? [sendBillingMail(e.orgId, e.kind, e.key, e.ctx)] : [])),
  );
  return {
    status: 200,
    body: outcome.status === "processed" ? { received: true } : { received: true, [outcome.status]: true },
  };
}

const idOf = (ref: string | { id: string } | null | undefined): string | null =>
  !ref ? null : typeof ref === "string" ? ref : ref.id;

async function dispatch(tx: Tx, event: Stripe.Event, after: AfterCommit): Promise<Handled> {
  const stripeAccount = accountOf(event);
  const [account] = await tx.select().from(paymentAccounts).where(eq(paymentAccounts.stripeAccountId, stripeAccount)).limit(1);
  if (!account) return ignored("event of an account no organisation has");

  switch (event.type) {
    case "account.updated": {
      const newest = await claimNewest(tx, {
        accountId: stripeAccount,
        objectId: stripeAccount,
        kind: "account",
        orgId: account.orgId,
        at: new Date(event.created * 1000),
        type: event.type,
      });
      return newest ? done(await accountReported(tx, account.id, event.data.object)) : ignored("older account event");
    }
    case "account.application.deauthorized":
      return done(await accountReported(tx, account.id, null));

    case "setup_intent.succeeded":
    case "setup_intent.setup_failed":
    case "setup_intent.canceled":
    case "payment_intent.succeeded":
    case "payment_intent.processing":
    case "payment_intent.payment_failed":
    case "payment_intent.canceled":
      return (await applyIntentIn(tx, stripeAccount, event.data.object, after))
        ? done()
        : ignored("intent that was not made by us");

    case "refund.created":
    case "refund.updated":
    case "refund.failed":
    case "charge.dispute.created":
    case "charge.dispute.updated":
    case "charge.dispute.closed": {
      const object = event.data.object;
      const intent = idOf(object.payment_intent);
      if (!intent) return ignored("without a payment intent");
      const applied =
        object.object === "refund"
          ? await refundReported(tx, stripeAccount, object, intent, after)
          : await disputeReported(tx, stripeAccount, object, intent, after);
      if (applied) return done();
      return {
        ...ignored("payment not known yet"),
        waiting: { key: intent, overdue: `Rückzahlung oder Beanstandung ohne bekannte Zahlung: ${intent} (${stripeAccount})` },
      };
    }
    default:
      return ignored("event type not handled");
  }
}

/** Events that waited for a payment which has arrived meanwhile. */
export async function processWaitingEvents(): Promise<void> {
  const rows = await db
    .select({ payload: stripeEvents.payload })
    .from(stripeEvents)
    .innerJoin(paymentAttempts, eq(paymentAttempts.stripeIntentId, stripeEvents.waitingFor))
    .where(and(eq(stripeEvents.status, "waiting"), eq(paymentAttempts.state, "succeeded"), isNotNull(stripeEvents.payload)))
    .orderBy(stripeEvents.receivedAt)
    .limit(50);
  for (const { payload } of rows) await processConnectEvent(payload as Stripe.Event, { recheck: true });
}

/** Events that found no payment in a day: recorded as failed, on the platform's billing page. */
export async function recheckWaitingPaymentEvents(now: Date): Promise<number> {
  let failed = 0;
  for (const event of await overdueWaitingEvents(now, "connected")) {
    if ((await processConnectEvent(event, { recheck: true })).body.failed) failed += 1;
  }
  return failed;
}
