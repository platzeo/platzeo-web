/**
 * What a guest agrees to who pays for an event or an activity: until when the
 * money comes back. Shown with the total above the button, stored word for
 * word (payment_terms) and repeated in the mail. Pure.
 */
import { formatCents, formatMoment, type AcceptedTerms, type PaymentLang } from "@/lib/payments/guarantee";

export type TicketOrder = {
  title: string;
  start: Date;
  /** Hours before the start until which the money comes back. */
  refundHours: number;
  partySize: number;
  cents: number;
  /** What one person less gives back; 0 where the price is not per person. */
  centsPerPerson: number;
  lang: PaymentLang;
};

export function refundDeadline(start: Date, refundHours: number): Date {
  return new Date(start.getTime() - refundHours * 3_600_000);
}

export function ticketTerms(order: TicketOrder, now: Date = new Date()): AcceptedTerms {
  const { title, start, partySize, cents, lang } = order;
  const deadline = refundDeadline(start, order.refundHours);
  const until = formatMoment(deadline, lang);
  const free = deadline > now;
  const text =
    lang === "en"
      ? free
        ? `Cancel by ${until} and you get everything back. After that there is no refund.`
        : "This close to the start there is no refund if you cancel."
      : free
        ? `Bei Absage bis ${until} erhalten Sie alles zurück. Danach wird nichts erstattet.`
        : "So kurz vor dem Beginn wird bei einer Absage nichts erstattet.";
  const amount = formatCents(cents, lang);
  return {
    kind: "ticket",
    title,
    visit: start.toISOString(),
    deadline: deadline.toISOString(),
    partySize,
    centsPerPerson: order.centsPerPerson,
    amount: cents,
    request: false,
    lang,
    text,
    button: lang === "en" ? `Pay ${amount}` : `${amount} bezahlen`,
  };
}

/** Stripe takes no less than 50 cents. */
export const SMALLEST_TICKET_CENTS = 100;
