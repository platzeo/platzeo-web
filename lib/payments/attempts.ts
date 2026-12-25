/**
 * Asking Stripe about one attempt: make its intent, look at it, cancel it.
 * Always under the lease of the attempt (lease.ts) and never while a lock is
 * held. What Stripe answers goes through settle.ts, which reads everything
 * again.
 *
 * An attempt is written before Stripe is asked, with its idempotency key. If
 * the answer gets lost, asking again with the same key gives the same intent.
 * Stripe keeps a key for at least 24 hours: the intent is asked for in the
 * first 20 only, and an attempt Stripe knows nothing of is closed after 23.
 * No request of the first can still be on its way at the second, so a new
 * attempt never meets an old one.
 *
 * Only a person starts something: the guest who books or pays, staff who
 * collect (`startAttempt`). The worker reads and cancels. It looks for a lost
 * intent through the customer: every payment has its own, and it is written
 * down before the first intent is made. No customer, no intent.
 */
import { and, eq, isNull } from "drizzle-orm";
import Stripe from "stripe";
import { db } from "@/lib/db";
import { guestPayments, paymentAccounts, paymentAttempts } from "@/lib/db/schema";
import { loggable } from "@/lib/stripe-error";
import { paymentsStripe } from "./config";
import { StripeAway, awayIfStripe, underLease, type Lease } from "./lease";
import { applyIntent } from "./settle";
import { OPEN_ATTEMPTS, lockPayment, type Attempt, type Payment } from "./store";

export { StripeAway };

type Intent = Stripe.PaymentIntent | Stripe.SetupIntent;
type StripeError = InstanceType<typeof Stripe.errors.StripeError>;

/** Stripe understood the request and said no. 409 and 429: it is busy with it. */
export const isRefusal = (err: unknown): err is StripeError =>
  err instanceof Stripe.errors.StripeInvalidRequestError && err.statusCode !== 409 && err.statusCode !== 429;

/** Our key or the connection to the account does not work. */
const isLockedOut = (err: unknown): err is StripeError =>
  err instanceof Stripe.errors.StripePermissionError || err instanceof Stripe.errors.StripeAuthenticationError;

const HOUR = 3_600_000;
const MAKE_WITHIN_MS = 20 * HOUR;
/** Later, the key is not used again for anything. */
export const KEY_LIFETIME_MS = 23 * HOUR;

/** Somebody waits for the answer: longer than Stripe usually takes. */
export const PATIENCE_MS = 10_000;

type Loaded = { attempt: Attempt; payment: Payment; account: string };

async function load(attemptId: string): Promise<Loaded> {
  const [row] = await db
    .select({ attempt: paymentAttempts, payment: guestPayments, account: paymentAccounts.stripeAccountId })
    .from(paymentAttempts)
    .innerJoin(guestPayments, eq(guestPayments.id, paymentAttempts.paymentId))
    .innerJoin(paymentAccounts, eq(paymentAccounts.id, guestPayments.accountId))
    .where(eq(paymentAttempts.id, attemptId))
    .limit(1);
  if (!row?.account) throw new Error(`payment attempt ${attemptId} has no Stripe account`);
  return { ...row, account: row.account };
}

const inKindOf = (attempt: Attempt) => (attempt.purpose === "setup" ? "setupIntents" : "paymentIntents");
const age = (attempt: Attempt) => Date.now() - attempt.createdAt.getTime();
const isOpen = (attempt: Attempt) => (OPEN_ATTEMPTS as readonly string[]).includes(attempt.state);

/** The intent as Stripe has it, or null when none was made. Only reads. */
async function look({ attempt, payment, account }: Loaded): Promise<Intent | null> {
  const stripe = paymentsStripe();
  const options = { stripeAccount: account };
  try {
    if (attempt.stripeIntentId) return await stripe[inKindOf(attempt)].retrieve(attempt.stripeIntentId, {}, options);
    if (!payment.stripeCustomerId) return null;
    const list = { customer: payment.stripeCustomerId, limit: 100 };
    const intents: AsyncIterable<Intent> =
      attempt.purpose === "setup" ? stripe.setupIntents.list(list, options) : stripe.paymentIntents.list(list, options);
    for await (const intent of intents) if (intent.metadata?.attempt === attempt.id) return intent;
    return null;
  } catch (err) {
    // Whatever Stripe says to a look, it says nothing about the intent.
    throw awayIfStripe(err);
  }
}

/** The attempt ends without ever having had an intent. One that shows up all the same is taken over by its event. */
async function end(attempt: Attempt, errorCode: string): Promise<void> {
  await db.transaction(async (tx) => {
    await lockPayment(tx, attempt.paymentId);
    const now = new Date();
    await tx
      .update(paymentAttempts)
      .set({ state: "failed", errorCode: errorCode.slice(0, 64), endedAt: now, updatedAt: now })
      .where(and(eq(paymentAttempts.id, attempt.id), eq(paymentAttempts.state, "creating"), isNull(paymentAttempts.stripeIntentId)));
  });
}

async function customerOf({ payment, account }: Loaded): Promise<string> {
  if (payment.stripeCustomerId) return payment.stripeCustomerId;
  // No name and no address: Stripe does not need them to charge the card.
  const customer = await paymentsStripe().customers.create(
    { metadata: { payment: payment.id } },
    { stripeAccount: account, idempotencyKey: `customer-${payment.id}` },
  );
  await db.update(guestPayments).set({ stripeCustomerId: customer.id }).where(eq(guestPayments.id, payment.id));
  return customer.id;
}

async function create(loaded: Loaded, lease: Lease): Promise<Intent> {
  const { attempt, payment, account } = loaded;
  const stripe = paymentsStripe();
  const customer = await customerOf(loaded);
  const options = { stripeAccount: account, idempotencyKey: attempt.idempotencyKey };
  const metadata = { payment: payment.id, attempt: attempt.id };
  if (attempt.purpose === "setup") {
    return stripe.setupIntents.create({ customer, payment_method_types: ["card"], usage: "off_session", metadata }, options);
  }
  const money = {
    amount: attempt.amount,
    currency: payment.currency,
    application_fee_amount: attempt.fee,
    payment_method_types: ["card"],
    customer,
    metadata,
  };
  if (attempt.purpose === "pay") return stripe.paymentIntents.create(money, options);
  await lease.renew();
  try {
    return await stripe.paymentIntents.create(
      { ...money, payment_method: payment.stripePaymentMethodId ?? undefined, off_session: true, confirm: true },
      options,
    );
  } catch (err) {
    // Declined, or the bank wants to hear from the guest. The intent exists
    // and can be finished with the guest there.
    if (err instanceof Stripe.errors.StripeCardError && err.payment_intent?.id) {
      return stripe.paymentIntents.retrieve(err.payment_intent.id, {}, { stripeAccount: account });
    }
    throw err;
  }
}

/**
 * For somebody who waits: the intent of an attempt, made if there is none
 * yet, and its state taken over. Null: there is none and will be none.
 */
export function startAttempt(attemptId: string): Promise<Intent | null> {
  return underLease(
    paymentAttempts,
    attemptId,
    async (lease) => {
      const loaded = await load(attemptId);
      const { attempt, account } = loaded;
      if (attempt.state !== "creating" || attempt.stripeIntentId || attempt.withdrawnAt || age(attempt) > MAKE_WITHIN_MS) {
        return read(loaded);
      }
      let intent: Intent;
      try {
        intent = await create(loaded, lease);
      } catch (err) {
        // Without access no guest can pay, and the booking should not wait for
        // it. A fee is another matter: an earlier try may have been charged.
        if (!isRefusal(err) && !(isLockedOut(err) && attempt.purpose !== "collect")) throw awayIfStripe(err);
        // No money can move, and somebody has to look.
        console.error(`[payments] Stripe refused attempt ${attempt.id} (${attempt.purpose}):`, loggable(err));
        await end(attempt, err.code ?? err.type);
        return null;
      }
      await applyIntent(account, intent);
      return intent;
    },
    { waitMs: PATIENCE_MS },
  );
}

async function read(loaded: Loaded): Promise<Intent | null> {
  const { attempt, account } = loaded;
  if (attempt.state === "failed") return null;
  const intent = await look(loaded);
  if (intent) await applyIntent(account, intent);
  else if (age(attempt) > KEY_LIFETIME_MS) await end(attempt, "no_answer");
  return intent;
}

/** How an attempt stands at Stripe, taken over. Makes nothing. */
export const readAttempt = (attemptId: string, options: { waitMs?: number } = {}): Promise<Intent | null> =>
  underLease(paymentAttempts, attemptId, async () => read(await load(attemptId)), options);

/**
 * Ask Stripe to end an attempt and take over what it says: cancelled, or
 * what happened instead (paid in this very moment, still being processed).
 */
export const cancelAttempt = (attemptId: string, options: { waitMs?: number } = {}): Promise<void> =>
  underLease(
    paymentAttempts,
    attemptId,
    async () => {
      const loaded = await load(attemptId);
      const { attempt, account } = loaded;
      if (!isOpen(attempt)) return;
      const id = attempt.stripeIntentId ?? (await look(loaded))?.id;
      if (!id) {
        // A guest has to be there to pay, so nothing can come of it. A
        // collection may have been charged without Stripe showing it yet.
        if (attempt.purpose !== "collect" || age(attempt) > KEY_LIFETIME_MS) await end(attempt, "no_answer");
        return;
      }
      let intent: Intent;
      try {
        intent = await paymentsStripe()[inKindOf(attempt)].cancel(id, {}, { stripeAccount: account });
      } catch (err) {
        if (!isRefusal(err)) throw awayIfStripe(err);
        // It is not in a state that can be cancelled: read which one.
        intent = (await look({ ...loaded, attempt: { ...attempt, stripeIntentId: id } }))!;
      }
      await applyIntent(account, intent);
    },
    options,
  );
