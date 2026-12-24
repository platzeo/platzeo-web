/**
 * Reservation packs: what a purchase, a refund and a dispute do to the
 * credits (decision B6).
 *
 * Each handler locks the payment and notes what its event says
 * (stripe-payments.ts), then `settlePack` compares what the payment calls back
 * in credits with what it called back before. A refund or dispute
 * that arrives before its purchase is noted all the same and is taken off
 * when the purchase is credited, so the balance is right in every order.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import type Stripe from "stripe";
import { creditLedger, organisations } from "@/lib/db/schema";
import { recordPackCredits } from "@/lib/events/billing";
import { changeCredits, findPackPurchase, type CreditReason } from "./credits";
import { PermanentBillingError } from "./errors";
import { PACK_OF, packUnitOf, type CreditUnit } from "./plans";
import type { Tx } from "./state";
import { PLATFORM_ACCOUNT, done, ignored, settleWaitingEvents, type Handled } from "./stripe-events";
import { notePayment, refundedCents, setCalledBack, type StripePayment } from "./stripe-payments";

const idOf = (ref: string | { id: string } | null | undefined): string | null =>
  !ref ? null : typeof ref === "string" ? ref : ref.id;

/** Credits that `refunded` of `amount` cents pay back. */
function creditsForRefund(purchased: number, amount: number, refunded: number): number {
  if (amount <= 0) return 0;
  return Math.min(purchased, Math.floor((purchased * refunded) / amount));
}

/** How a summary names `n` credits. */
const creditNoun = (unit: CreditUnit) => (unit === "sms" ? "SMS" : "Reservierungen");

interface Settled {
  unit: CreditUnit;
  orgId: string;
  orgName: string | null;
  /** What the balance changed by now. */
  net: number;
  /** `null` when nothing was booked. */
  balance: number | null;
}

const SUMMARIES = {
  refund: "Paketguthaben verringert: Zahlung erstattet",
  dispute: "Paketguthaben verringert: Zahlung angefochten",
  refund_failed: "Paketguthaben erhöht: Erstattung nicht ausgeführt",
  dispute_ended: "Paketguthaben erhöht: Anfechtung der Zahlung beendet",
} satisfies Partial<Record<CreditReason, string>>;

/**
 * Bring the credits in line with what a locked payment says: take back what
 * refunds or a dispute newly call for, or give back what they no longer do.
 * `ended` is the reason for giving back. `null`: the payment bought no pack,
 * or its purchase is not recorded yet.
 */
async function settlePack(
  tx: Tx,
  payment: StripePayment,
  ended: "refund_failed" | "dispute_ended" = "refund_failed",
): Promise<Settled | null> {
  const { paymentIntentId } = payment;
  const purchase = await findPackPurchase(tx, paymentIntentId);
  if (!purchase) return null;
  const orgId = purchase.orgId;
  // Locked before the ledger is read: a cancelled reservation can add to it.
  const [org] = await tx
    .select({ name: organisations.name })
    .from(organisations)
    .where(eq(organisations.id, orgId))
    .for("update");
  const { unit } = purchase;
  const pack = PACK_OF[unit];
  const settled: Settled = { unit, orgId, orgName: org?.name ?? null, net: 0, balance: null };

  const purchased = purchase.delta;
  // Refund and dispute events do not say what the whole charge was. Packs
  // have one price and no discount, so the credits say it.
  const amount = payment.amount ?? (purchased / pack.size) * pack.priceCents;
  const refunded = refundedCents(payment);
  const open = Object.values(payment.disputes).find((d) => !d.over);
  const target = open ? purchased : creditsForRefund(purchased, amount, refunded);
  if (target === payment.calledBack) return settled;
  await setCalledBack(tx, payment, target);

  const book = async (delta: number, reason: keyof typeof SUMMARIES, note: string | null) => {
    const change = await changeCredits(tx, { orgId, delta, reason, unit, stripePaymentIntent: paymentIntentId, note });
    settled.net = change.delta;
    settled.balance = change.balance;
    await recordPackCredits(
      { system: "stripe" },
      {
        action: "billing.credits.changed",
        orgId,
        orgName: settled.orgName,
        unit,
        before: change.balance - change.delta,
        after: change.balance,
        summary: SUMMARIES[reason],
      },
      tx,
    );
  };

  if (target > payment.calledBack) {
    const more = target - payment.calledBack;
    if (open) await book(-more, "dispute", `Zahlung angefochten (${open.reason})`);
    else await book(-more, "refund", `Erstattung ${refunded} von ${amount} ${payment.currency ?? "eur"}`);
    return settled;
  }

  // Less than before. Only what was really taken can come back; the rest was
  // never found, and nobody has to pay that off any more.
  const rows = await tx
    .select({ id: creditLedger.id, delta: creditLedger.delta, missing: creditLedger.missing })
    .from(creditLedger)
    .where(
      and(
        eq(creditLedger.stripePaymentIntent, paymentIntentId),
        inArray(creditLedger.reason, Object.keys(SUMMARIES)),
      ),
    )
    .orderBy(desc(creditLedger.createdAt), desc(creditLedger.id));
  const taken = -rows.reduce((sum, row) => sum + row.delta, 0);
  const back = Math.max(0, taken - target);
  if (back > 0) await book(back, ended, null);
  let forgive = rows.reduce((sum, row) => sum + row.missing, 0) - (target - (taken - back));
  for (const row of rows) {
    const less = Math.min(row.missing, forgive);
    if (less <= 0) continue;
    forgive -= less;
    await tx
      .update(creditLedger)
      .set({ missing: row.missing - less })
      .where(eq(creditLedger.id, row.id));
  }
  return settled;
}

/** `checkout.session.completed` (or the late payment of one) for packs. */
export async function handlePackPurchase(
  tx: Tx,
  session: Stripe.Checkout.Session,
  orgId: string,
): Promise<Handled> {
  const paid = session.payment_status === "paid" || session.payment_status === "no_payment_required";
  if (!paid) return ignored("pack payment pending (asynchronous payment method)");
  const unit = packUnitOf(session.metadata?.kind) ?? "reservation";
  const pack = PACK_OF[unit];
  let quantity = Number.parseInt(session.metadata?.quantity ?? "1", 10);
  if (!Number.isInteger(quantity) || quantity < 1) quantity = 1;
  quantity = Math.min(quantity, pack.maxQuantity);
  if (typeof session.amount_subtotal === "number") {
    // Never credit more packs than were paid for.
    quantity = Math.min(quantity, Math.floor(session.amount_subtotal / pack.priceCents));
  }
  if (quantity < 1) return ignored("pack payment below the price of one pack");

  const paymentIntentId = idOf(session.payment_intent);
  const payment = paymentIntentId ? await notePayment(tx, PLATFORM_ACCOUNT, paymentIntentId) : null;
  const [org] = await tx
    .select({
      id: organisations.id,
      name: organisations.name,
      stripeCustomerId: organisations.stripeCustomerId,
    })
    .from(organisations)
    .where(eq(organisations.id, orgId))
    .for("update");
  if (!org) throw new PermanentBillingError(`organisation ${orgId} of checkout session ${session.id} not found`);

  const credits = quantity * pack.size;
  const change = await changeCredits(tx, {
    orgId: org.id,
    delta: credits,
    reason: "purchase",
    unit,
    stripeRef: session.id,
    stripePaymentIntent: paymentIntentId,
    note: `${quantity} × ${pack.name}`,
  });
  if (!change.applied) return done([], "pack already credited");
  await recordPackCredits(
    { system: "stripe" },
    {
      action: "billing.pack.purchased",
      orgId: org.id,
      orgName: org.name,
      unit,
      before: change.balance - change.delta,
      after: change.balance,
      summary: `${unit === "sms" ? "SMS-Paket" : "Reservierungspaket"} gekauft: ${credits} ${creditNoun(unit)} gutgeschrieben`,
    },
    tx,
  );
  if (!org.stripeCustomerId && idOf(session.customer)) {
    await tx
      .update(organisations)
      .set({ stripeCustomerId: idOf(session.customer) })
      .where(eq(organisations.id, org.id));
  }

  // A refund or dispute that was here first.
  const taken = payment ? await settlePack(tx, payment) : null;
  if (payment) await settleWaitingEvents(tx, PLATFORM_ACCOUNT, payment.paymentIntentId);
  // What is left of the purchase; no mail about credits that are gone already.
  const left = credits + (taken?.net ?? 0);
  if (left <= 0) return done([], "pack credited and taken back");
  return done([
    {
      orgId: org.id,
      kind: "pack_purchased",
      key: session.id,
      ctx: { creditUnit: unit, count: left, credits: taken?.balance ?? change.balance },
    },
  ]);
}

/** `charge.refunded`: the charge carries the refunded total, not the last refund. */
export async function handleRefund(tx: Tx, charge: Stripe.Charge): Promise<Handled> {
  const paymentIntentId = idOf(charge.payment_intent);
  if (!paymentIntentId) return ignored("refund of a charge without a payment intent");
  const payment = await notePayment(tx, PLATFORM_ACCOUNT, paymentIntentId, {
    chargeId: charge.id,
    currency: charge.currency,
    amount: charge.amount,
    amountRefunded: charge.amount_refunded,
  });
  const taken = await settlePack(tx, payment);
  if (taken) return done([], taken.net < 0 ? undefined : "no further credits to remove");
  const nothing = ignored("refund of a payment that bought no pack");
  // The pack checkout marks its payments. A refund without the mark, of a
  // subscription for example, needs nobody's attention.
  if (!packUnitOf(charge.metadata?.kind)) return nothing;
  return {
    ...nothing,
    waiting: {
      key: paymentIntentId,
      overdue: `Zu dieser Erstattung fehlt der Paketkauf (Zahlung ${paymentIntentId}). Es wurde kein Guthaben abgezogen.`,
    },
  };
}

/**
 * `refund.created`, `refund.updated`, `refund.failed`: one refund and its
 * status. One that failed or was cancelled no longer counts. The refund does
 * not say what the payment was for; `charge.refunded` does and waits for a
 * missing purchase, here the note is enough.
 */
export async function handleRefundStatus(tx: Tx, refund: Stripe.Refund): Promise<Handled> {
  const paymentIntentId = idOf(refund.payment_intent);
  if (!paymentIntentId) return ignored("refund without a payment intent");
  const payment = await notePayment(tx, PLATFORM_ACCOUNT, paymentIntentId, {
    chargeId: idOf(refund.charge),
    currency: refund.currency,
    refund: {
      id: refund.id,
      amount: refund.amount,
      over: refund.status === "failed" || refund.status === "canceled",
    },
  });
  const settled = await settlePack(tx, payment, "refund_failed");
  if (!settled) return ignored("refund of a payment that bought no pack");
  return done([], settled.net === 0 ? "no credits to change" : undefined);
}

/**
 * A dispute that no longer claims the payment: won, an inquiry that ended
 * without a dispute, or prevented (Stripe settles that one with a refund,
 * which counts by itself).
 */
const isOver = (dispute: Stripe.Dispute) => ["won", "warning_closed", "prevented"].includes(dispute.status);

/** `charge.dispute.created`: the whole purchase is taken back, and a human told. */
export async function handleDispute(tx: Tx, dispute: Stripe.Dispute): Promise<Handled> {
  const paymentIntentId = idOf(dispute.payment_intent);
  const payment = paymentIntentId
    ? await notePayment(tx, PLATFORM_ACCOUNT, paymentIntentId, {
        chargeId: idOf(dispute.charge),
        currency: dispute.currency,
        dispute: { id: dispute.id, reason: dispute.reason, over: isOver(dispute) },
      })
    : null;
  if (payment?.disputes[dispute.id]?.over) return done([], "dispute is over already");
  const taken = payment ? await settlePack(tx, payment) : null;
  if (!taken) {
    // No pack, or its purchase is still to come. A disputed subscription
    // payment needs a human, and the event does not say which it is.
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
      ...(paymentIntentId
        ? {
            waiting: {
              key: paymentIntentId,
              overdue: `Zu dieser angefochtenen Zahlung gibt es keinen Paketkauf (Zahlung ${paymentIntentId}). Es wurden keine Reservierungen abgezogen.`,
            },
          }
        : {}),
    };
  }
  return done([
    {
      orgId: taken.orgId,
      kind: "alert_dispute",
      key: dispute.id,
      ctx: {
        orgName: taken.orgName ?? undefined,
        detail: `Dispute ${dispute.id} für einen Paketkauf, ${dispute.amount} ${dispute.currency}. ${-taken.net} ${creditNoun(taken.unit)} wurden aus dem Guthaben entfernt.`,
      },
    },
  ]);
}

/**
 * `charge.dispute.updated`, `charge.dispute.closed`: once the dispute is over
 * the credits come back. Lost: they stay taken.
 */
export async function handleDisputeStatus(tx: Tx, dispute: Stripe.Dispute): Promise<Handled> {
  if (!isOver(dispute)) return ignored(`dispute is ${dispute.status}; nothing to give back`);
  const paymentIntentId = idOf(dispute.payment_intent);
  if (!paymentIntentId) return ignored("dispute of a charge without a payment intent");
  const payment = await notePayment(tx, PLATFORM_ACCOUNT, paymentIntentId, {
    chargeId: idOf(dispute.charge),
    currency: dispute.currency,
    dispute: { id: dispute.id, reason: dispute.reason, over: true },
  });
  const settled = await settlePack(tx, payment, "dispute_ended");
  // Without a purchase the row keeps the result for when it comes.
  if (!settled) return ignored("ended dispute of a payment that bought no pack");
  if (settled.net <= 0) return done([], "no credits to give back");
  // The mail says that the payment stands. A prevented dispute is refunded.
  if (dispute.status === "prevented") return done();
  return done([
    {
      orgId: settled.orgId,
      kind: "dispute_won",
      key: dispute.id,
      ctx: { creditUnit: settled.unit, count: settled.net, credits: settled.balance ?? 0 },
    },
  ]);
}
