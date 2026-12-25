/**
 * The mails about a payment that are the same for a reservation, an event
 * sign-up and an activity: the link to pay, not paid in time, money that goes
 * back, and the line about the money in a confirmation or a cancellation.
 */
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { paymentRefunds } from "@/lib/db/schema";
import { paymentLinkMail, type PaymentMailCommon } from "@/lib/email/payment-link";
import type { MailMessage } from "@/lib/email/transport";
import { paymentsConfigured } from "@/lib/payments/config";
import { formatCents, type PaymentLang, type PaymentSubject } from "@/lib/payments/guarantee";
import { cancelledPaymentText } from "@/lib/payments/guest-texts";
import { paymentOf, termsOf } from "@/lib/payments/store";
import { bookingLink, paymentPageUrl } from "@/lib/payments/token";
import { vatText } from "@/lib/payments/vat";
import { termsNow, type Dated } from "@/lib/tickets/terms";
import type { GuestMailKind } from "./guest-kinds";

type About = { type: PaymentSubject; id: string };

/** `origin`: where guests find the restaurant. Null: the mail is not true any more. */
export async function moneyMail(
  kind: GuestMailKind,
  about: About,
  common: PaymentMailCommon,
  { refundId, origin, now }: { refundId?: string; origin: string; now: Date },
): Promise<(() => Promise<MailMessage>) | null> {
  const which = kind.slice(kind.indexOf(".") + 1);
  if (which === "unpaid") {
    const refused = !!(await paymentOf(about.type, about.id))?.refusedAt;
    return () => paymentLinkMail({ ...common, kind: "unpaid", refused });
  }
  if (which === "refund") {
    const [refund] = refundId ? await db.select().from(paymentRefunds).where(eq(paymentRefunds.id, refundId)) : [];
    if (!refund || !["pending", "succeeded"].includes(refund.state)) return null;
    return () => paymentLinkMail({ ...common, kind: "refund", cents: refund.amount, reason: refund.reason });
  }
  const payment = await paymentOf(about.type, about.id);
  const accepted = payment && (await termsOf(db, payment.id));
  if (!accepted || payment.status !== "open" || !payment.holdUntil || payment.holdUntil <= now) return null;
  const url = paymentPageUrl(origin, bookingLink(payment), common.lang, payment.kind);
  const until = payment.holdUntil;
  return () => paymentLinkMail({ ...common, kind: which === "invited" ? "invited" : "hold", until, terms: accepted.terms, url });
}

/** What was paid for a sign-up or an activity and not given back, "90 €"; null: nothing. */
export async function stillPaid(about: About, lang: PaymentLang): Promise<string | null> {
  const payment = paymentsConfigured() ? await paymentOf(about.type, about.id) : null;
  const rest = payment ? payment.paid - payment.refunded : 0;
  return rest > 0 ? formatCents(rest, lang) : null;
}

/** What a mail about a sign-up or an activity says about its payment; nothing where it is paid on the spot. `dated`: null once it is cancelled. */
export async function ticketMoney(about: About, dated: Dated | null, lang: PaymentLang): Promise<{ paid: string | null; note: string | null }> {
  const payment = paymentsConfigured() ? await paymentOf(about.type, about.id) : null;
  if (!payment || payment.paid === 0) return { paid: null, note: null };
  if (!dated) return { paid: null, note: cancelledPaymentText(payment, lang) };
  const paid = await stillPaid(about, lang);
  const accepted = paid && (await termsOf(db, payment.id));
  // Of a small business the terms say that no VAT is charged.
  const vat = accepted && !accepted.terms.smallBusiness ? ` ${vatText(false, lang)}` : "";
  return { paid: paid && `${paid}${vat}`, note: accepted ? termsNow(accepted, dated, lang) : null };
}
