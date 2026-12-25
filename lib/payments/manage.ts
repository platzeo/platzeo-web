/**
 * The payment of a reservation for the page a guest opens from the mail
 * (`/api/booking/[slug]/manage`): until when cancelling is free, what
 * cancelling means now, and what became of the money.
 */
import { eq } from "drizzle-orm";
import { guestOrigin } from "@/lib/custom-domain/active";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { paymentsConfigured } from "./config";
import { beforeCancelText, cancelledPaymentText, freeUntilText } from "./guest-texts";
import type { PaymentLang } from "./guarantee";
import { paymentOfReservation, termsOf, type Payment } from "./store";
import { bookingLink, paymentPageUrl } from "./token";

export type ManagePayment = {
  /** "Kostenlos stornierbar bis …", while that is so. */
  free: string | null;
  /** What the guest reads before cancelling. */
  beforeCancel: string | null;
  /** Of a cancelled reservation: what became of the card or the deposit. */
  afterCancel: string | null;
  /** The restaurant said yes, and the card or the money is still missing. */
  payUrl: string | null;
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
    return afterCancel ? { free: null, beforeCancel: null, afterCancel, payUrl: null } : null;
  }
  const payUrl = await payUrlOf(payment, lang);
  if (payUrl) return { free: null, beforeCancel: null, afterCancel: null, payUrl };
  const held = payment.kind === "card" ? payment.status === "secured" && payment.amount : payment.status === "paid" && payment.paid - payment.refunded;
  if (!held || !["pending", "confirmed"].includes(reservation.status)) return null;
  const deadline = new Date(accepted.terms.deadline);
  const late = now > deadline;
  return {
    free: late ? null : freeUntilText(deadline, lang),
    beforeCancel: beforeCancelText({ kind: payment.kind, cents: held }, late, lang),
    afterCancel: null,
    payUrl: null,
  };
}

/** The link of the mail once more, while the guest can still pay after a yes. */
export async function payUrlOf(payment: Payment, lang: PaymentLang): Promise<string | null> {
  if (payment.status !== "open" || !payment.invitedAt || !payment.restaurantId) return null;
  const [restaurant] = await db.select({ slug: restaurants.slug }).from(restaurants).where(eq(restaurants.id, payment.restaurantId));
  return restaurant ? paymentPageUrl(await guestOrigin(restaurant.slug), bookingLink(payment), lang, payment.kind) : null;
}
