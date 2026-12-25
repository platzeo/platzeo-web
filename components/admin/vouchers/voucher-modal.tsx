"use client";

/** One voucher: what happened with it, print it, send it again, give money back. */
import { useCallback, useEffect, useState } from "react";
import { Loader2, Printer } from "lucide-react";
import { useAccess } from "@/components/access-provider";
import { ErrorLine } from "@/components/admin/error-line";
import { ReservationPayment } from "@/components/admin/reservation-payment";
import { useAsyncAction } from "@/components/admin/use-async-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { adminErrorMessage } from "@/lib/admin-errors";
import { api } from "@/lib/api";
import { dateStrInTz } from "@/lib/dates";
import { euroText, parseEuro } from "@/lib/payments/euro-input";
import { formatCents } from "@/lib/payments/guarantee";
import type { PaymentDetail } from "@/lib/payments/summary";
import type { VoucherDetail } from "@/lib/vouchers/find";
import { formatValidUntil } from "@/lib/vouchers/rules";

const euro = (cents: number) => formatCents(cents, "de");
const day = (iso: string) => formatValidUntil(dateStrInTz(new Date(iso)), "de");
const WORDS: Record<VoucherDetail["entries"][number]["kind"], string> = {
  issue: "Verkauft",
  redeem: "Eingelöst",
  undo: "Zurückgenommen",
  refund: "Erstattet",
  dispute: "Zurückgebucht",
};

export const PRINT_CLASS =
  "inline-flex h-11 w-full items-center justify-center gap-2 rounded-md text-sm font-medium bg-[var(--color-surface-container)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)] transition-colors";

export function VoucherModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { can, overview } = useAccess();
  const [voucher, setVoucher] = useState<(VoucherDetail & { payment: PaymentDetail | null }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<"send" | "pay-out" | null>(null);
  const [email, setEmail] = useState("");
  const [newCode, setNewCode] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [told, setTold] = useState<string | null>(null);
  const action = useAsyncAction();
  const own = overview.via !== "impersonation" && overview.via !== "support";

  const load = useCallback(async () => {
    try {
      setVoucher(await api.admin.getVoucher(id));
      setError(null);
    } catch (err) {
      setError(adminErrorMessage(err));
    }
  }, [id]);
  useEffect(() => {
    // Sets state after the server has answered.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const run = (work: () => Promise<string>) =>
    action.run(async () => {
      let done: string;
      try {
        done = await work();
      } catch (err) {
        await load();
        throw new Error(adminErrorMessage(err));
      }
      setAsking(null);
      setTold(done);
      await load();
      onChanged();
    });

  function submit() {
    if (!voucher) return;
    if (asking === "send") {
      void run(async () => {
        const { code } = await api.admin.sendVoucher(id, { email: email.trim(), newCode });
        return [email.trim() && `An ${email.trim()} gesendet.`, newCode && `Der neue Code ist ${code}.`].filter(Boolean).join(" ");
      });
      return;
    }
    const cents = parseEuro(amount);
    if (!cents || cents > voucher.balance) return action.setError(`Bitte einen Betrag bis ${euro(voucher.balance)} eingeben.`);
    void run(async () => {
      await api.admin.payOutVoucher(id, { amount: cents, balance: voucher.balance, reason: reason.trim() || undefined });
      return `${euro(cents)} abgezogen. Bitte zahlen Sie sie jetzt aus.`;
    });
  }

  return (
    <Modal open onClose={onClose} title={voucher?.code ?? "Gutschein"} className="max-w-md">
      <ErrorLine>{error}</ErrorLine>
      {!voucher ? (
        !error && <Loader2 className="w-5 h-5 animate-spin text-[var(--color-on-surface-variant)]" />
      ) : (
        <div className="space-y-5 text-sm text-[var(--color-on-surface)]">
          <div>
            <p className="font-display text-2xl font-semibold tabular-nums">{euro(voucher.balance)}</p>
            <p className="text-[var(--color-on-surface-variant)]">
              {voucher.balance < voucher.value && `von ${euro(voucher.value)}, `}gültig bis {formatValidUntil(voucher.validUntil, "de")}
            </p>
          </div>
          {voucher.frozen && <p className="font-medium text-[var(--color-error)]">Der Käufer hat die Zahlung bei der Bank beanstandet. Bis zur Entscheidung kann niemand einlösen.</p>}
          {voucher.loss > 0 && <p className="font-medium text-[var(--color-error)]">{euro(voucher.loss)} waren schon eingelöst, als das Geld zurückging. Dieser Betrag fehlt Ihnen.</p>}
          {(voucher.buyerEmail || voucher.recipientName || voucher.deliverTo) && (
            <dl className="space-y-1">
              {[
                ["Gekauft von", voucher.buyerEmail],
                ["Für", voucher.recipientName],
                [voucher.deliverOn ? `Geht am ${formatValidUntil(voucher.deliverOn, "de")} an` : "Gesendet an", voucher.deliverTo],
              ].map(
                ([label, value]) =>
                  value && (
                    <div key={label} className="flex justify-between gap-4">
                      <dt className="text-[var(--color-on-surface-variant)] flex-shrink-0">{label}</dt>
                      <dd className="text-right [overflow-wrap:anywhere]">{value}</dd>
                    </div>
                  ),
              )}
            </dl>
          )}
          <ul className="border-t border-[var(--color-surface-container)]">
            {voucher.entries.map((e, i) => (
              <li key={i} className="flex justify-between gap-4 py-2 border-b border-[var(--color-surface-container-low)]">
                <span>
                  {WORDS[e.kind]}
                  <span className="block text-xs text-[var(--color-on-surface-variant)]">
                    {[day(e.at), e.restaurant, e.by, e.note].filter(Boolean).join(", ")}
                  </span>
                </span>
                <span className="tabular-nums whitespace-nowrap">{e.amount > 0 ? "+" : "−"}{euro(Math.abs(e.amount))}</span>
              </li>
            ))}
          </ul>

          {told && <p role="status" className="font-medium">{told}</p>}
          {asking ? (
            <form
              noValidate
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              {asking === "send" ? (
                <>
                  <Input id="voucher-email" label="E-Mail-Adresse" type="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} className="min-h-11 text-base" />
                  <label className="flex min-h-11 cursor-pointer items-center gap-3">
                    <input type="checkbox" className="h-5 w-5 accent-[var(--color-primary)]" checked={newCode} onChange={(e) => setNewCode(e.target.checked)} />
                    Neuer Code, der alte gilt dann nicht mehr
                  </label>
                </>
              ) : (
                <>
                  <Input id="voucher-amount" label="Auszahlen (€)" inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} className="min-h-11 text-base" />
                  <Input id="voucher-reason" label="Grund, nur für Ihr Team" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} className="min-h-11 text-base" />
                </>
              )}
              <ErrorLine>{action.error}</ErrorLine>
              <Button type="submit" className="w-full h-11" disabled={action.pending}>
                {action.pending && <Loader2 className="w-4 h-4 animate-spin" />}
                {asking === "send" ? (email.trim() ? "Senden" : "Neuer Code") : "Auszahlen"}
              </Button>
              <Button type="button" variant="secondary" className="w-full h-11" disabled={action.pending} onClick={() => setAsking(null)}>Abbrechen</Button>
            </form>
          ) : (
            own && <div className="space-y-2">
              <a href={`/api/admin/vouchers/${id}/pdf`} target="_blank" className={PRINT_CLASS}>
                <Printer className="w-4 h-4" aria-hidden /> Drucken
              </a>
              {can("vouchers.sell") && (
                <Button variant="secondary" className="w-full h-11" onClick={() => { action.clearError(); setTold(null); setEmail(voucher.buyerEmail ?? ""); setNewCode(false); setAsking("send"); }}>
                  Noch einmal senden
                </Button>
              )}
              {voucher.soldBy === "counter" && voucher.balance > 0 && can("vouchers.manage") && (
                <Button variant="tertiary" className="w-full h-11" onClick={() => { action.clearError(); setTold(null); setAmount(euroText(voucher.balance)); setReason(""); setAsking("pay-out"); }}>
                  Auszahlen
                </Button>
              )}
            </div>
          )}
          {voucher.payment && !asking && (
            <ReservationPayment reservationId="" payment={voucher.payment} upcoming={false} onChanged={async () => { await load(); onChanged(); }} />
          )}
        </div>
      )}
    </Modal>
  );
}
