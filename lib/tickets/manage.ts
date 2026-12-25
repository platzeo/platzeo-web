/**
 * What the page behind the link in the mail says about a paid sign-up or
 * activity: what was paid, until when it comes back, what cancelling means
 * now, and the code for the door.
 */
import { db } from "@/lib/db";
import { paymentsConfigured } from "@/lib/payments/config";
import { formatCents, type PaymentLang } from "@/lib/payments/guarantee";
import { beforeCancelText, cancelledPaymentText, freeUntilText } from "@/lib/payments/guest-texts";
import { payUrlOf, type ManagePayment } from "@/lib/payments/manage";
import { paymentOf, termsOf } from "@/lib/payments/store";
import type { TicketSubject } from "@/lib/payments/subjects";
import { freeUntil } from "./cancel";
import { ticketCode } from "./code";

export type GuestTicket = ManagePayment & {
  /** "90 €", less what went back. */
  paid: string | null;
  /** Shown at the door; only for an event that stands and is paid. */
  code: string | null;
  /** Of an event that is paid per person: fewer people get their part back, `late` no more. */
  fewer: { late: boolean; perPerson: string } | null;
};

/** Null: it is paid on the spot, or nothing was ever paid. */
export async function guestTicket(subject: TicketSubject, lang: PaymentLang, now: Date = new Date()): Promise<GuestTicket | null> {
  if (!paymentsConfigured()) return null;
  const payment = await paymentOf(subject.type, subject.row.id);
  const accepted = payment && (await termsOf(db, payment.id));
  if (!accepted) return null;
  const nothing: GuestTicket = { free: null, beforeCancel: null, afterCancel: null, paid: null, code: null, fewer: null, payUrl: null };
  if (subject.row.status === "cancelled") {
    const afterCancel = cancelledPaymentText(payment, lang);
    return afterCancel ? { ...nothing, afterCancel } : null;
  }
  const payUrl = await payUrlOf(payment, lang);
  if (payUrl) return { ...nothing, payUrl };
  const cents = payment.paid - payment.refunded;
  if (payment.status !== "paid" || cents <= 0) return null;
  const deadline = freeUntil(accepted.terms, subject);
  const late = now > deadline;
  const { centsPerPerson } = accepted.terms;
  return {
    ...nothing,
    free: late ? null : freeUntilText(deadline, lang),
    beforeCancel: beforeCancelText({ kind: "ticket", cents }, late, lang),
    paid: formatCents(cents, lang),
    code: subject.type === "signup" ? ticketCode(subject.row.id) : null,
    fewer: subject.type === "signup" && centsPerPerson > 0 ? { late, perPerson: formatCents(centsPerPerson, lang) } : null,
  };
}
