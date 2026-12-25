/**
 * How a payment stands, in the words staff read. One state per payment, the
 * most pressing first, for the list, the drawer, the staff app and the
 * assistants. Pure: the server computes the state (summary.ts), the screens
 * use the words.
 */
import { formatCents, formatMoment } from "./guarantee";

export const PAYMENT_STATES = [
  // The guest is paying right now.
  "paying",
  "card",
  "deposit",
  // A deposit of a visit that did not happen, not given back.
  "kept",
  "collecting",
  "waits_for_guest",
  "collected",
  "not_collected",
  "refund_sent",
  "refunded",
  "refund_failed",
  "disputed",
  "dispute_lost",
  // The card was removed and nothing was charged.
  "released",
  // The Stripe account could not take a payment when the guest booked.
  "missing",
] as const;
export type PaymentState = (typeof PAYMENT_STATES)[number];

/** What every list of reservations says about a payment. Cents. */
export type PaymentBrief = {
  id: string;
  kind: "card" | "deposit";
  state: PaymentState;
  /** The most that can be charged, or the deposit. */
  amount: number;
  paid: number;
  refunded: number;
  /** What the state is about: the fee, the refund, the disputed sum. */
  stateAmount: number;
  /** The guest has until then to finish a fee. */
  until: string | null;
  /** Free to cancel until then. */
  deadline: string | null;
  /** A deposit that was taken off the bill. */
  deducted: boolean;
};

export function paymentWords(p: PaymentBrief): string {
  const [amount, of] = [formatCents(p.amount, "de"), formatCents(p.stateAmount, "de")];
  switch (p.state) {
    case "paying":
      return p.kind === "card" ? "Der Gast hinterlegt gerade eine Karte" : `Der Gast zahlt gerade ${amount} an`;
    case "card":
      return `Karte hinterlegt, bis ${amount}`;
    case "deposit":
      return p.deducted ? `${of} angezahlt, von der Rechnung abgezogen` : `${of} angezahlt, bei der Rechnung abziehen`;
    case "kept":
      return `Anzahlung von ${of} einbehalten`;
    case "collecting":
      return `Gebühr von ${of} wird eingezogen`;
    case "waits_for_guest":
      return `Gebühr von ${of}: wartet auf den Gast${p.until ? ` bis ${formatMoment(new Date(p.until), "de")}` : ""}`;
    case "collected":
      return `Gebühr von ${of} eingezogen`;
    case "not_collected":
      return `Gebühr von ${of} nicht eingezogen`;
    case "refund_sent":
      return `Erstattung von ${of} veranlasst`;
    case "refunded":
      return p.refunded < p.paid ? `${of} von ${formatCents(p.paid, "de")} erstattet` : `${of} erstattet`;
    case "refund_failed":
      return `Erstattung von ${of} fehlgeschlagen`;
    case "disputed":
      return `${of} vom Gast bei der Bank beanstandet`;
    case "dispute_lost":
      return `${of} nach Beanstandung an den Gast zurückgebucht`;
    case "released":
      return "Karte gelöscht, nichts berechnet";
    case "missing":
      return p.kind === "card" ? "Ohne hinterlegte Karte angenommen" : "Ohne Anzahlung angenommen";
  }
}

/** For a row of the list: what the host needs at the door. Null: nothing. */
export function paymentShort(p: PaymentBrief): string | null {
  switch (p.state) {
    case "card":
      return `Karte bis ${formatCents(p.amount, "de")}`;
    case "deposit":
      return p.deducted ? "Anzahlung abgezogen" : `${formatCents(p.stateAmount, "de")} angezahlt`;
    case "waits_for_guest":
      return `Gebühr von ${formatCents(p.stateAmount, "de")} noch nicht bezahlt`;
    case "paying":
    case "released":
      return null;
    case "missing":
      return p.kind === "card" ? "Keine Karte" : "Keine Anzahlung";
    default:
      return paymentWords(p);
  }
}
