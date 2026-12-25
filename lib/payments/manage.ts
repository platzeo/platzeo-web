/**
 * The payment of a reservation for the page a guest opens from the mail
 * (`/api/booking/[slug]/manage`): until when cancelling is free, what
 * cancelling means now, and what became of the money.
 */
import { db } from "@/lib/db";
import { paymentsConfigured } from "./config";
import { beforeCancelText, cancelledPaymentText, freeUntilText } from "./guest-texts";
import type { PaymentLang } from "./guarantee";
import { paymentOfReservation, termsOf } from "./store";

export type ManagePayment = {
  /** "Kostenlos stornierbar bis …", while that is so. */
  free: string | null;
  /** What the guest reads before cancelling. */
  beforeCancel: string | null;
  /** Of a cancelled reservation: what became of the card or the deposit. */
  afterCancel: string | null;
};

export async function managePayment(
  reservation: { id: string; status: string },
  lang: PaymentLang,
  now: Date = new Date(),
): Promise<ManagePayment | null> {
  if (!paymentsConfigured()) return null;
  const payment = await paymentOfReservation(reservation.id);
  const accepted = payment && (await termsOf(db, payment.id));
  if (!payment || !accepted) return null;
  if (reservation.status === "cancelled") {
    const afterCancel = cancelledPaymentText(payment, lang);
    return afterCancel ? { free: null, beforeCancel: null, afterCancel } : null;
  }
  const held = payment.kind === "card" ? payment.status === "secured" && payment.amount : payment.status === "paid" && payment.paid - payment.refunded;
  if (!held || !["pending", "confirmed"].includes(reservation.status)) return null;
  const deadline = new Date(accepted.terms.deadline);
  const late = now > deadline;
  return {
    free: late ? null : freeUntilText(deadline, lang),
    beforeCancel: beforeCancelText({ kind: payment.kind, cents: held }, late, lang),
    afterCancel: null,
  };
}
