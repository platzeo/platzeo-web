/**
 * Reading and locking payments. A payment is only changed while the
 * reservation, sign-up or booking it is for and then its own row are locked, in this order,
 * and nothing here ever calls Stripe. Attempts and refunds are changed after
 * their payment is locked, or two of us wait for each other: the triggers
 * that count them lock it.
 */
import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db, type Database } from "@/lib/db";
import {
  guestPayments,
  paymentAttempts,
  paymentDisputes,
  paymentRefunds,
  paymentTerms,
  type reservations,
} from "@/lib/db/schema";
import { EVENTS_CHANNEL, type NotifyPayload } from "@/lib/events/channel";
import type { Tx } from "@/lib/events";
import { listenForQueues } from "@/lib/events/wake";
import type { AcceptedTerms, PaymentSubject } from "./guarantee";
import { lockSubject, subjectMoneyMoved, type Subject } from "./subjects";

export type Conn = Database | Tx;
export type Payment = typeof guestPayments.$inferSelect;
export type Attempt = typeof paymentAttempts.$inferSelect;
export type Refund = typeof paymentRefunds.$inferSelect;
type Reservation = typeof reservations.$inferSelect;

/** Attempts that are not over: money may still move. */
export const OPEN_ATTEMPTS = ["creating", "open", "processing"] as const;
/** Refunds that are not over. */
export const OPEN_REFUNDS = ["requested", "pending"] as const;
/** Disputes that are not decided. Stripe's names; the `warning_` ones are inquiries. */
export const OPEN_DISPUTES = ["needs_response", "under_review", "warning_needs_response", "warning_under_review"];
/** Those that hold a refund back. An inquiry (`warning_`) does not: a refund is a way to settle it. */
export const DECIDING_DISPUTES = ["needs_response", "under_review"];
/** Payments that still mean something for what they are for. */
export const LIVE_PAYMENTS = ["open", "secured", "paid"] as const;

/**
 * The payment with what it is for, both locked until the end of the
 * transaction. `reservation`: for what only a reservation has, a fee.
 */
export async function lockPayment(
  tx: Tx,
  paymentId: string,
): Promise<{ payment: Payment; subject: Subject | null; reservation: Reservation | null } | null> {
  const [seen] = await tx
    .select({ type: guestPayments.subjectType, id: guestPayments.subjectId })
    .from(guestPayments)
    .where(eq(guestPayments.id, paymentId))
    .limit(1);
  if (!seen) return null;
  const subject = await lockSubject(tx, seen.type, seen.id);
  const [payment] = await tx.select().from(guestPayments).where(eq(guestPayments.id, paymentId)).for("update");
  return payment ? { payment, subject, reservation: subject?.type === "reservation" ? subject.row : null } : null;
}

/** The live payment of a subject the caller has locked already, locked after it. */
export async function lockLivePayment(tx: Tx, type: PaymentSubject, id: string): Promise<Payment | null> {
  const [payment] = await tx
    .select()
    .from(guestPayments)
    .where(and(eq(guestPayments.subjectType, type), eq(guestPayments.subjectId, id), inArray(guestPayments.status, [...LIVE_PAYMENTS])))
    .for("update");
  return payment ?? null;
}

export async function setPayment(tx: Tx, id: string, set: Partial<typeof guestPayments.$inferInsert>): Promise<void> {
  await tx
    .update(guestPayments)
    .set({ ...set, updatedAt: new Date() })
    .where(eq(guestPayments.id, id));
}

export async function openAttempt(conn: Conn, paymentId: string): Promise<Attempt | null> {
  const [row] = await conn
    .select()
    .from(paymentAttempts)
    .where(and(eq(paymentAttempts.paymentId, paymentId), inArray(paymentAttempts.state, [...OPEN_ATTEMPTS])))
    .limit(1);
  return row ?? null;
}

/** The terms that hold: the newest the guest accepted. */
export async function termsOf(conn: Conn, paymentId: string): Promise<{ terms: AcceptedTerms; acceptedAt: Date } | null> {
  const [row] = await conn
    .select({ terms: paymentTerms.terms, acceptedAt: paymentTerms.acceptedAt })
    .from(paymentTerms)
    .where(eq(paymentTerms.paymentId, paymentId))
    .orderBy(desc(paymentTerms.version))
    .limit(1);
  return row ?? null;
}

/** The payment that counts for a subject: the live one, else the last. */
export async function paymentOf(type: PaymentSubject, id: string, conn: Conn = db): Promise<Payment | null> {
  const rows = await conn
    .select()
    .from(guestPayments)
    .where(and(eq(guestPayments.subjectType, type), eq(guestPayments.subjectId, id)))
    .orderBy(desc(guestPayments.createdAt));
  return rows.find((p) => (LIVE_PAYMENTS as readonly string[]).includes(p.status)) ?? rows[0] ?? null;
}

export const paymentOfReservation = (reservationId: string, conn: Conn = db) => paymentOf("reservation", reservationId, conn);

/** The restaurant had said yes to it: both sides know of it, although it is not paid. */
export async function wasInvited(conn: Conn, type: PaymentSubject, id: string): Promise<boolean> {
  const [row] = await conn
    .select({ id: guestPayments.id })
    .from(guestPayments)
    .where(and(eq(guestPayments.subjectType, type), eq(guestPayments.subjectId, id), isNotNull(guestPayments.invitedAt)))
    .limit(1);
  return !!row;
}

export const newKey = () => crypto.randomUUID();

/**
 * Something has to be asked of Stripe: every server process hears it when
 * this transaction commits (work.ts). The cron does what is left.
 */
export async function wakePaymentWork(conn: Conn): Promise<void> {
  const payload: NotifyPayload = { r: "", w: 1 };
  await conn.execute(sql`SELECT pg_notify(${EVENTS_CHANNEL}, ${JSON.stringify(payload)})`);
  listenForQueues();
}

/** The bank decides about the money first: nothing goes back until then. */
export async function bankDecides(conn: Conn, paymentId: string): Promise<boolean> {
  const [row] = await conn
    .select({ id: paymentDisputes.id })
    .from(paymentDisputes)
    .where(and(eq(paymentDisputes.paymentId, paymentId), inArray(paymentDisputes.state, DECIDING_DISPUTES)))
    .limit(1);
  return !!row;
}

/** A refund that failed and that no later one of at least as much has made good. */
export const stillOwed = (refund: Refund, all: Refund[]): boolean =>
  refund.state === "failed" &&
  !all.some((r) => r.attemptId === refund.attemptId && r.createdAt > refund.createdAt && r.amount >= refund.amount && r.state !== "failed" && r.state !== "canceled");

/** A fee that was a mistake has not reached the guest yet: it does not count as taken, so a new one has to wait. */
export async function correctedFeeIsOut(tx: Tx, paymentId: string): Promise<boolean> {
  const rows = await tx.select().from(paymentRefunds).where(eq(paymentRefunds.paymentId, paymentId));
  return rows.some((r) => r.reason === "corrected" && ((OPEN_REFUNDS as readonly string[]).includes(r.state) || stillOwed(r, rows)));
}

/** What can still go back, per collection, oldest first: paid, less what went back (but for the refund `without`) and what the bank took. */
export async function returnable(tx: Tx, paymentId: string, without?: string): Promise<{ attemptId: string; amount: number }[]> {
  const [paid, back, lost] = [
    await tx
      .select()
      .from(paymentAttempts)
      .where(and(eq(paymentAttempts.paymentId, paymentId), eq(paymentAttempts.state, "succeeded")))
      .orderBy(paymentAttempts.createdAt),
    await tx.select().from(paymentRefunds).where(eq(paymentRefunds.paymentId, paymentId)),
    await tx
      .select()
      .from(paymentDisputes)
      .where(and(eq(paymentDisputes.paymentId, paymentId), eq(paymentDisputes.state, "lost"))),
  ];
  const sum = (rows: { attemptId: string; amount: number }[], id: string) =>
    rows.filter((r) => r.attemptId === id).reduce((n, r) => n + r.amount, 0);
  const counted = back.filter((r) => r.state !== "failed" && r.state !== "canceled" && r.id !== without);
  return paid.map((a) => ({ attemptId: a.id, amount: Math.max(a.amount - sum(counted, a.id) - sum(lost, a.id), 0) }));
}

export async function mostToReturn(tx: Tx, paymentId: string): Promise<number> {
  return (await returnable(tx, paymentId)).reduce((n, r) => n + r.amount, 0);
}

/**
 * Give back `amount` cents: one row per collection it comes from, oldest
 * first, or all from `attemptId`. The payment is locked. The worker sends
 * them (refunds.ts), and while a dispute is open they wait: the bank decides
 * about the money first.
 */
export async function requestRefund(
  tx: Tx,
  payment: Payment,
  request: {
    amount: number;
    reason: "staff" | "cancelled" | "declined" | "late" | "corrected" | "fewer";
    attemptId?: string;
    note?: string | null;
    createdBy?: string | null;
  },
): Promise<Refund[]> {
  let left = request.amount;
  const rows: Refund[] = [];
  for (const source of await returnable(tx, payment.id)) {
    const amount = Math.min(left, source.amount);
    if (amount <= 0 || (request.attemptId && request.attemptId !== source.attemptId)) continue;
    left -= amount;
    const [row] = await tx
      .insert(paymentRefunds)
      .values({
        paymentId: payment.id,
        attemptId: source.attemptId,
        amount,
        reason: request.reason,
        note: request.note ?? null,
        idempotencyKey: newKey(),
        createdBy: request.createdBy ?? null,
      })
      .returning();
    rows.push(row);
  }
  if (left > 0) throw new Error(`payment ${payment.id}: ${left} cents more to give back than were paid`);
  await subjectMoneyMoved(tx, payment);
  await wakePaymentWork(tx);
  return rows;
}
