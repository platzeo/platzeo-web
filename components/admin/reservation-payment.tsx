"use client";

/**
 * The card or deposit of a reservation, in its drawer: how it stands, what
 * the guest accepted, and what can be done with it now. What a person may not
 * do is not there. The server checks every request.
 */
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { useAccess } from "@/components/access-provider";
import { ErrorLine } from "@/components/admin/error-line";
import { useAsyncAction } from "@/components/admin/use-async-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminErrorMessage } from "@/lib/admin-errors";
import { api } from "@/lib/api";
import { euroText, parseEuro } from "@/lib/payments/euro-input";
import { formatCents, formatMoment } from "@/lib/payments/guarantee";
import type { PaymentDetail } from "@/lib/payments/summary";

const at = (iso: string) => formatMoment(new Date(iso), "de");
const euro = (cents: number) => formatCents(cents, "de");
const REFUND_WORDS: Record<PaymentDetail["refunds"][number]["state"], string> = {
  requested: "Erstattung veranlasst",
  pending: "Erstattung veranlasst",
  succeeded: "erstattet",
  failed: "Erstattung fehlgeschlagen",
  canceled: "Erstattung entfallen",
};

export function ReservationPayment({
  reservationId,
  payment,
  upcoming,
  alone = false,
  onChanged,
}: {
  reservationId: string;
  /** The guest can still cancel. */
  upcoming: boolean;
  /** In a window of its own, with nothing above it. */
  alone?: boolean;
  payment: PaymentDetail;
  /** Something was done: load it and the list again. */
  onChanged: () => Promise<void>;
}) {
  const { can, overview } = useAccess();
  // Not for the platform, which is only visiting (lib/payments/staff.ts).
  const mayPay = can("payments.manage") && overview.via !== "impersonation";
  const action = useAsyncAction();
  const [asking, setAsking] = useState<"collect" | "refund" | null>(null);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const { collect } = payment;
  const [now] = useState(() => Date.now());
  const begun = !!collect && Date.parse(collect.from) <= now;
  /** A part was collected: more is possible, and rarely wanted. */
  const further = payment.paid > payment.refunded;
  const holds = payment.state === "card" || payment.state === "deposit" || payment.state === "ticket";

  function ask(what: "collect" | "refund", cents: number) {
    action.clearError();
    setAmount(euroText(cents));
    setReason("");
    setAsking(what);
  }

  const run = (work: () => Promise<unknown>) =>
    action.run(async () => {
      try {
        await work();
      } catch (err) {
        // What changed meanwhile is shown with the sentence about it.
        await onChanged().catch(() => {});
        throw new Error(adminErrorMessage(err));
      }
      setAsking(null);
      await onChanged();
    });

  function submit() {
    const cents = parseEuro(amount);
    const most = asking === "collect" ? (collect?.most ?? 0) : payment.refundable;
    if (cents === null || cents < 1 || cents > most) {
      action.setError(`Bitte einen Betrag bis ${euro(most)} eingeben.`);
      return;
    }
    void run(() =>
      asking === "collect"
        ? api.admin.collectFee(payment.id, { amount: cents, collected: collect!.collected })
        : api.admin.refundPayment(payment.id, { amount: cents, refunded: payment.refunded, reason: reason.trim() || undefined }),
    );
  }

  const small = "text-xs leading-relaxed text-[var(--color-on-surface-variant)]";
  return (
    <section aria-label="Zahlung" data-testid="reservation-payment" className={`space-y-2${alone ? "" : " pt-4 border-t border-[var(--color-surface-container)]"}`}>
      <p className="text-sm font-medium text-[var(--color-on-surface)]">{payment.words}</p>
      {holds && upcoming && !payment.late && payment.freeUntil && (
        <p className={small}>Kostenlos stornierbar bis {at(payment.freeUntil)}</p>
      )}
      {payment.disputeDue && <p className={small}>Widerspruch bei Stripe bis {at(payment.disputeDue)}</p>}
      {payment.refunds
        // Said above already, unless somebody wrote down why.
        .filter((r) => r.note || !payment.state.startsWith("refund"))
        .map((r) => (
          <p key={r.at} className={small}>{`${euro(r.amount)} ${REFUND_WORDS[r.state]} am ${at(r.at)}${r.note ? `: ${r.note}` : ""}`}</p>
        ))}
      {payment.state !== "missing" && payment.state !== "paying" && payment.state !== "invited" && (
        <p className={small}>
          Akzeptiert am {at(payment.accepted.at)}: „{payment.accepted.text}“
        </p>
      )}
      {payment.waitsForStripe && (
        <p className={small}>Zu einer Gebühr steht die Antwort von Stripe noch aus.</p>
      )}
      {payment.cancelled && (
        <p className={small}>
          Storniert am {at(payment.cancelled.at)}, {payment.cancelled.late ? "nach" : "innerhalb"} der kostenlosen Frist
        </p>
      )}

      {asking ? (
        <form
          className="space-y-3 pt-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Input
            label={asking === "collect" ? "Gebühr (€)" : "Erstattung (€)"}
            id="payment-amount"
            inputMode="decimal"
            autoFocus
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="min-h-11 text-base"
          />
          {asking === "refund" && (
            <Input label="Grund, nur für Ihr Team" id="payment-reason" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} className="min-h-11 text-base" />
          )}
          <ErrorLine>{action.error}</ErrorLine>
          <Button type="submit" className="w-full h-11" disabled={action.pending}>
            {action.pending && <Loader2 className="w-4 h-4 animate-spin" />}
            {asking === "collect" ? "Einziehen" : "Erstatten"}
          </Button>
          <Button variant="secondary" className="w-full h-11" disabled={action.pending} onClick={() => setAsking(null)}>
            Abbrechen
          </Button>
        </form>
      ) : (
        <div className="space-y-2 pt-1">
          <ErrorLine>{action.error}</ErrorLine>
          {payment.state === "deposit" && can("reservations.status") && (
            <Button
              variant={payment.deducted ? "tertiary" : "secondary"}
              className="w-full h-11"
              disabled={action.pending}
              onClick={() => void run(() => api.admin.markDeducted(reservationId, !payment.deducted))}
            >
              {payment.deducted ? "Doch nicht abgezogen" : "Als abgezogen markieren"}
            </Button>
          )}
          {collect && mayPay && begun && (
            <Button
              variant={further ? "tertiary" : "primary"}
              className="w-full h-11"
              disabled={action.pending}
              onClick={() => ask("collect", collect.most)}
            >
              {further ? "Weitere Gebühr einziehen" : "Gebühr einziehen"}
            </Button>
          )}
          {collect && (
            <p className={small}>{begun ? `Gebühr möglich bis ${at(collect.until)}` : `Gebühr möglich ab ${at(collect.from)}, bis ${at(collect.until)}`}</p>
          )}
          {payment.refundable > 0 && mayPay && (
            <Button variant="tertiary" className="w-full h-11" disabled={action.pending} onClick={() => ask("refund", payment.refundable)}>
              Erstatten
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
