/**
 * What the admin, the staff app and the assistants read about the payment of
 * a reservation, a sign-up or an activity: `paymentBriefs` for lists,
 * `paymentDetail` for one.
 */
import { desc, eq, inArray, and, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { auditLog, guestPayments, paymentAttempts, paymentDisputes, paymentRefunds } from "@/lib/db/schema";
import { paymentsConfigured } from "./config";
import { feeIsDue } from "./fee-due";
import type { PaymentSubject } from "./guarantee";
import { DECIDING_DISPUTES, LIVE_PAYMENTS, OPEN_ATTEMPTS, OPEN_DISPUTES, OPEN_REFUNDS, mostToReturn, termsOf, type Attempt, type Payment, type Refund } from "./store";
import { ENTITY_OF, aboutPayments, mostOfSubject, type About } from "./subjects";
import { moneyBackUntil, type Accepted } from "@/lib/tickets/terms";
import { paymentWords, type PaymentBrief, type PaymentState } from "./words";

type Dispute = typeof paymentDisputes.$inferSelect;
type Parts = { about: About | null; attempts: Attempt[]; refunds: Refund[]; disputes: Dispute[]; accepted: Accepted | null; freeUntil: Date | null };

const newest = <T extends { createdAt: Date }>(rows: T[]): T | undefined =>
  rows.reduce<T | undefined>((a, b) => (!a || b.createdAt > a.createdAt ? b : a), undefined);
const isOneOf = (list: readonly string[], value: string) => list.includes(value);

/** The one thing to say about it, the most pressing first. */
function stateOf(payment: Payment, parts: Parts): { state: PaymentState; amount: number; until: Date | null } | null {
  const say = (state: PaymentState, amount = payment.amount, until: Date | null = null) => ({ state, amount, until });
  const { attempts, refunds, disputes } = parts;
  const dispute = disputes.find((d) => isOneOf(OPEN_DISPUTES, d.state));
  if (dispute) return say("disputed", dispute.amount);
  const lost = disputes.filter((d) => d.state === "lost");
  if (lost.length > 0) return say("dispute_lost", lost.reduce((n, d) => n + d.amount, 0));
  const lastRefund = newest(refunds);
  if (lastRefund?.state === "failed" && payment.refunded < payment.paid) return say("refund_failed", lastRefund.amount);
  // What is left of a deposit is what the bill gets, also while a part goes back.
  const prepaid = payment.kind !== "card";
  const rest = prepaid ? payment.paid - payment.refunded : 0;
  if (rest > 0) return say(["cancelled", "no_show"].includes(parts.about?.status ?? "") ? "kept" : payment.kind === "ticket" ? "ticket" : "deposit", rest);
  const sent = refunds.filter((r) => isOneOf(OPEN_REFUNDS, r.state));
  if (sent.length > 0) return say("refund_sent", sent.reduce((n, r) => n + r.amount, 0));
  // A withdrawn collection is no news: what it brought in goes back.
  const fee = newest(attempts.filter((a) => a.purpose === "collect" && !a.withdrawnAt));
  if (fee && isOneOf(OPEN_ATTEMPTS, fee.state)) {
    return fee.state === "open" ? say("waits_for_guest", fee.amount, fee.expiresAt) : say("collecting", fee.amount);
  }
  const kept = prepaid ? payment.paid : fee?.state === "succeeded" ? payment.paid : 0;
  if (payment.refunded > 0 && (kept > 0 || payment.status !== "secured")) return say("refunded", payment.refunded);
  if (payment.kind === "card" && kept > 0) return say("collected", payment.paid);
  if (fee) return say("not_collected", fee.amount);
  if (payment.status === "open") return payment.invitedAt ? say("invited", payment.amount, payment.holdUntil) : say("paying");
  if (payment.status === "secured") return say(payment.cardRemovedAt ? "released" : "card");
  if (payment.status === "skipped") return say("missing");
  // Never paid: the booking ran out or was cancelled, there is nothing to say.
  return payment.status === "released" ? say("released") : null;
}

function briefOf(payment: Payment, parts: Parts): PaymentBrief | null {
  const now = stateOf(payment, parts);
  return (
    now && {
      id: payment.id,
      kind: payment.kind,
      state: now.state,
      amount: payment.amount,
      paid: payment.paid,
      refunded: payment.refunded,
      stateAmount: now.amount,
      until: now.until?.toISOString() ?? null,
      deadline: parts.accepted?.terms.deadline ?? null,
      freeUntil: parts.freeUntil?.toISOString() ?? null,
      deducted: payment.deductedAt !== null,
    }
  );
}

async function partsOf(payments: Payment[]): Promise<Map<string, Parts>> {
  const ids = payments.map((p) => p.id);
  const [about, attempts, refunds, disputes, terms] = await Promise.all([
    aboutPayments(db, payments),
    db.select().from(paymentAttempts).where(inArray(paymentAttempts.paymentId, ids)),
    db.select().from(paymentRefunds).where(inArray(paymentRefunds.paymentId, ids)),
    db.select().from(paymentDisputes).where(inArray(paymentDisputes.paymentId, ids)),
    db.query.paymentTerms.findMany({ where: (t, { inArray: among }) => among(t.paymentId, ids), orderBy: (t) => desc(t.version) }),
  ]);
  return new Map(
    payments.map(({ id }) => {
      const mine = <T extends { paymentId: string }>(rows: T[]) => rows.filter((r) => r.paymentId === id);
      const booked = about.get(id) ?? null;
      const accepted = mine(terms)[0] ?? null;
      const freeUntil = accepted && (booked?.dated ? moneyBackUntil(accepted, booked.dated) : new Date(accepted.terms.deadline));
      return [id, { about: booked, attempts: mine(attempts), refunds: mine(refunds), disputes: mine(disputes), accepted, freeUntil }];
    }),
  );
}

/** The payment that counts for each subject: the live one, else the last. */
export async function paymentBriefs(ids: string[], type: PaymentSubject = "reservation"): Promise<Map<string, PaymentBrief>> {
  if (ids.length === 0 || !paymentsConfigured()) return new Map();
  const rows = await db
    .select()
    .from(guestPayments)
    .where(and(eq(guestPayments.subjectType, type), inArray(guestPayments.subjectId, ids)))
    .orderBy(desc(guestPayments.createdAt));
  if (rows.length === 0) return new Map();
  const counting = new Map<string, Payment>();
  for (const p of rows) {
    const had = counting.get(p.subjectId);
    if (!had || (!isOneOf(LIVE_PAYMENTS, had.status) && isOneOf(LIVE_PAYMENTS, p.status))) counting.set(p.subjectId, p);
  }
  const parts = await partsOf([...counting.values()]);
  return new Map(
    [...counting].flatMap(([id, payment]) => {
      const brief = briefOf(payment, parts.get(payment.id)!);
      return brief ? [[id, brief] as const] : [];
    }),
  );
}

/** Rows with `payment`, as every list of the admin and the staff app sends them. */
export async function withPayments<T extends { id: string }>(rows: T[], type: PaymentSubject = "reservation"): Promise<(T & { payment: PaymentBrief | null })[]> {
  const briefs = await paymentBriefs(rows.map((r) => r.id), type);
  return rows.map((r) => ({ ...r, payment: briefs.get(r.id) ?? null }));
}

export type PaymentDetail = PaymentBrief & {
  words: string;
  /** What the guest accepted, and when. */
  accepted: { at: string; text: string };
  /** The free period is over. */
  late: boolean;
  /** When the reservation or the sign-up was cancelled, and whether that was after the deadline. */
  cancelled: { at: string; late: boolean } | null;
  /** A fee: the most that can still be collected, and from when until when. */
  collect: { most: number; from: string; until: string; collected: number } | null;
  /** A fee was sent to Stripe or taken back, and Stripe has not said how it ended: no new one until then. */
  waitsForStripe: boolean;
  /** What can still go back. */
  refundable: number;
  /** Evidence has to be with Stripe until then. */
  disputeDue: string | null;
  /** What was given back, with the reason staff wrote. */
  refunds: { amount: number; state: Refund["state"]; at: string; note: string | null }[];
};

export async function paymentDetail(id: string, type: PaymentSubject = "reservation", now: Date = new Date()): Promise<PaymentDetail | null> {
  const brief = (await paymentBriefs([id], type)).get(id);
  if (!brief) return null;
  const [payment] = await db.select().from(guestPayments).where(eq(guestPayments.id, brief.id));
  const accepted = await termsOf(db, brief.id);
  const parts = (await partsOf([payment])).get(payment.id)!;
  const { about } = parts;
  if (!about || !accepted || !parts.freeUntil) return null;
  const { freeUntil } = parts;
  const mayCollect =
    payment.kind === "card" &&
    feeIsDue(payment, about) &&
    !payment.endedAt &&
    !payment.cardRemovedAt &&
    !!payment.chargeableUntil &&
    now <= payment.chargeableUntil &&
    payment.amount > payment.taken &&
    !parts.attempts.some((a) => isOneOf(OPEN_ATTEMPTS, a.state));
  const cancelledAt = about.status === "cancelled" ? await cancelledWhen(type, id) : null;
  const dispute = parts.disputes.find((d) => isOneOf(OPEN_DISPUTES, d.state));
  return {
    ...brief,
    words: paymentWords(brief),
    accepted: { at: accepted.acceptedAt.toISOString(), text: accepted.terms.text },
    late: now > freeUntil,
    cancelled: cancelledAt && { at: cancelledAt.toISOString(), late: cancelledAt > freeUntil },
    collect: mayCollect
      ? {
          most: payment.amount - payment.taken,
          from: about.start.toISOString(),
          until: payment.chargeableUntil!.toISOString(),
          collected: payment.paid,
        }
      : null,
    waitsForStripe: parts.attempts.some((a) => a.purpose === "collect" && isOneOf(OPEN_ATTEMPTS, a.state) && (a.withdrawnAt || a.state !== "open")),
    refundable: dispute && isOneOf(DECIDING_DISPUTES, dispute.state) ? 0 : await db.transaction(async (tx) => mostOfSubject(tx, payment, await mostToReturn(tx, payment.id))),
    disputeDue: dispute?.dueBy?.toISOString() ?? null,
    refunds: parts.refunds
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((r) => ({ amount: r.amount, state: r.state, at: r.createdAt.toISOString(), note: r.note })),
  };
}

/** From the activity log: a later note must not look like the cancellation. */
async function cancelledWhen(type: PaymentSubject, id: string): Promise<Date | null> {
  const [entry] = await db
    .select({ at: auditLog.createdAt })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entityType, ENTITY_OF[type]),
        eq(auditLog.entityId, id),
        type === "signup"
          ? sql`${auditLog.action} = 'event.signup.updated' AND ${auditLog.changes} @> '[{"field":"status","to":"cancelled"}]'::jsonb`
          : inArray(auditLog.action, ["reservation.cancelled", "reservation.expired", "resource.booking.cancelled"]),
      ),
    )
    .orderBy(desc(auditLog.id))
    .limit(1);
  return entry?.at ?? null;
}

