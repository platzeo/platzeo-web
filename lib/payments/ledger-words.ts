/** The rows of "Zahlungen" and how they are named, for the page and the CSV. Pure. */

import type { PaymentSubject } from "./guarantee";

export type LedgerRow = {
  id: string;
  at: string;
  restaurant: string | null;
  /** What was paid: "Anzahlung", "No-Show-Gebühr", "Veranstaltung", "Aktivität", "Gutschein". */
  what: string;
  /** Of a sign-up `id` is the event. */
  about: { type: PaymentSubject; id: string; label: string } | null;
  /** The day of what was paid for. */
  visit: string | null;
  amount: number;
  /** Given back or on its way back. */
  refunded: number;
  /** Called back by the bank for good. */
  calledBack: number;
  /** Null while Stripe does not show the fees. */
  stripeFee: number | null;
  /** Ours, less what went back of it. */
  ourFee: number;
  net: number | null;
  payout: { on: string; state: string } | null;
  state: "paid" | "refund_sent" | "refunded" | "refund_failed" | "disputed" | "dispute_lost";
  stripeId: string;
};

export const LEDGER_STATES: Record<LedgerRow["state"], string> = {
  paid: "Bezahlt",
  refund_sent: "Erstattung veranlasst",
  refunded: "Erstattet",
  refund_failed: "Erstattung fehlgeschlagen",
  disputed: "Vom Gast bei der Bank beanstandet",
  dispute_lost: "Nach Beanstandung zurückgebucht",
};

export const LEDGER_FILTERS = ["all", "back", "disputed"] as const;
export type LedgerFilter = (typeof LEDGER_FILTERS)[number];

export const inFilter = (row: LedgerRow, filter: LedgerFilter): boolean =>
  filter === "all" ||
  (filter === "disputed" ? row.state === "disputed" || row.state === "dispute_lost" : row.refunded > 0 || row.state === "refund_failed");
