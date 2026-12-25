/**
 * Everything a guest agrees to and has to read who pays for an event or an
 * activity: the total, who sells it, until when the money comes back and that
 * there is no right of withdrawal. Shown above the button, stored word for
 * word (payment_terms) and repeated in the mail. A lawyer reads this one
 * file. Pure.
 */
import { SMALLER_DAMAGE, formatCents, formatMoment, type AcceptedTerms, type PaymentLang } from "@/lib/payments/guarantee";
import { vatText } from "@/lib/payments/vat";

const TEXTS = {
  de: {
    free: (until: string) => `Bei Absage bis ${until} erhalten Sie alles zurück. Danach wird nichts erstattet.`,
    late: "So kurz vor dem Beginn wird bei einer Absage nichts erstattet.",
    moved: (until: string) => `Weil der Termin verschoben wurde, erhalten Sie bei Absage bis ${until} alles zurück.`,
    byRestaurant: "Sagt das Restaurant ab, erhalten Sie alles zurück.",
    noWithdrawal: "Kein Widerrufsrecht, weil der Termin feststeht (§\u00a0312g Abs.\u00a02 Nr.\u00a09 BGB).",
    /** The button that buys. */
    buy: (amount: string) => `Zahlungspflichtig buchen, ${amount}`,
    /** A link to the page with that button. */
    toPayment: (amount: string) => `Weiter zur Zahlung, ${amount}`,
    total: "Zusammen",
    seller: "Verkäufer",
  },
  en: {
    free: (until: string) => `Cancel by ${until} and you get everything back. After that there is no refund.`,
    late: "This close to the start there is no refund if you cancel.",
    moved: (until: string) => `Because the date was changed, you get everything back if you cancel by ${until}.`,
    byRestaurant: "If the restaurant cancels, you get everything back.",
    noWithdrawal: "No right of withdrawal, because the date is fixed (section\u00a0312g(2) no.\u00a09 of the German Civil Code).",
    buy: (amount: string) => `Book and pay ${amount}`,
    toPayment: (amount: string) => `Continue to payment, ${amount}`,
    total: "Total",
    seller: "Sold by",
  },
} as const;

export const checkoutTexts = (lang: PaymentLang) => TEXTS[lang];

export type TicketOrder = {
  title: string;
  start: Date;
  /** Hours before the start until which the money comes back. */
  refundHours: number;
  partySize: number;
  cents: number;
  /** What one person less gives back; 0 where the price is not per person. */
  centsPerPerson: number;
  /** An activity: the guest may show that the damage was smaller, as with a deposit. */
  activity: boolean;
  /** The seller charges no VAT (§ 19 UStG). */
  smallBusiness: boolean;
  lang: PaymentLang;
};

export function refundDeadline(start: Date, refundHours: number): Date {
  return new Date(start.getTime() - refundHours * 3_600_000);
}

export function ticketTerms(order: TicketOrder, now: Date = new Date()): AcceptedTerms {
  const { title, start, partySize, cents, lang } = order;
  const t = TEXTS[lang];
  const deadline = refundDeadline(start, order.refundHours);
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
    smallBusiness: order.smallBusiness,
    text: [
      ...(order.smallBusiness ? [vatText(true, lang)] : []),
      deadline > now ? t.free(formatMoment(deadline, lang)) : t.late,
      ...(order.activity ? [SMALLER_DAMAGE[lang]] : []),
      t.byRestaurant,
      t.noWithdrawal,
    ].join(" "),
    button: t.buy(formatCents(cents, lang)),
  };
}

/** What a guest accepted, and when. */
export type Accepted = { terms: Pick<AcceptedTerms, "visit" | "deadline">; acceptedAt: Date };
/** How it stands now. */
export type Dated = { start: Date; refundHours: number; movedAt: Date | null };

const wasMoved = (accepted: Accepted, now: Dated) =>
  Date.parse(accepted.terms.visit) !== now.start.getTime() || (now.movedAt !== null && now.movedAt > accepted.acceptedAt);

/**
 * Until when a guest gets the money back: the deadline they accepted, or a
 * later one the restaurant has set since. After the date was moved: until
 * the new start.
 */
export function moneyBackUntil(accepted: Accepted, now: Dated): Date {
  if (wasMoved(accepted, now)) return now.start;
  return new Date(Math.max(Date.parse(accepted.terms.deadline), refundDeadline(now.start, now.refundHours).getTime()));
}

/** The terms for a mail: what was accepted, or what holds since the date was moved. */
export function termsNow(accepted: Accepted & { terms: AcceptedTerms }, now: Dated, lang: PaymentLang): string {
  if (!wasMoved(accepted, now)) return accepted.terms.text;
  const t = TEXTS[lang];
  return [...(accepted.terms.smallBusiness ? [vatText(true, lang)] : []), t.moved(formatMoment(now.start, lang)), t.byRestaurant, t.noWithdrawal].join(" ");
}

/** Stripe takes no less than 50 cents. */
export const SMALLEST_TICKET_CENTS = 100;
