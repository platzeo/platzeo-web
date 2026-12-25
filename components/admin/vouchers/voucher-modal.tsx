"use client";

/** One voucher: what happened with it, print it, send it again, give money back. */
import { useCallback, useEffect, useState } from "react";
import { Loader2, Printer } from "lucide-react";
import { useAccess } from "@/components/access-provider";
import { ErrorLine } from "@/components/admin/error-line";
import { ReservationPayment } from "@/components/admin/reservation-payment";
import { useAsyncAction } from "@/components/admin/use-async-action";
import { Button, buttonClass } from "@/components/ui/button";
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

/** What became of the mail to the person it is for. */
const GIFT_WORDS: Record<NonNullable<VoucherDetail["gift"]>, (on: string | null) => string> = {
  planned: (on) => (on ? `Geht am ${formatValidUntil(on, "de")} an` : "Geht an"),
  queued: () => "Unterwegs an",
  sent: () => "Gesendet an",
  failed: () => "Nicht zustellbar an",
};

export const PRINT_CLASS = buttonClass("secondary", "md", "w-full");

export function VoucherModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { can, overview } = useAccess();
  const [voucher, setVoucher] = useState<(VoucherDetail & { payment: PaymentDetail | null }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<"send" | "pay-out" | "forget" | null>(null);
  const [email, setEmail] = useState("");
  const [newCode, setNewCode] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [told, setTold] = useState<string | null>(null);
  const action = useAsyncAction();
  const own = overview.via !== "impersonation" && overview.via !== "support";
  // A new code or another address moves the money on it to somebody else.
  const mayManage = can("vouchers.manage");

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

  /** Within the 14 days: the whole price, by the way it came. The server refuses it once something was used. */
  async function giveBack() {
    const { payment, value } = voucher!;
    await api.admin.refundPayment(payment!.id, { amount: value, refunded: payment!.refunded, reason: "Widerruf" });
    return `${euro(value)} gehen an den Käufer zurück, der Gutschein gilt nicht mehr.`;
  }

  function submit() {
    if (!voucher) return;
    if (asking === "send") {
      void run(async () => {
        const { code } = await api.admin.sendVoucher(id, { email: email.trim(), newCode });
        return [email.trim() && `Die E-Mail an ${email.trim()} ist unterwegs.`, newCode && `Der neue Code ist ${code}.`].filter(Boolean).join(" ");
      });
      return;
    }
    if (asking === "forget") {
      void run(async () => {
        await api.admin.forgetVoucher(id);
        return "Die Daten sind entfernt.";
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
          {voucher.withdrawal && (
            <p className="font-medium text-[var(--color-error)]">
              {voucher.withdrawal.own === false
                ? `Der Kauf wurde am ${day(voucher.withdrawal.at)} widerrufen, aber nicht mit der Adresse des Käufers. Bitte fragen Sie bei ihm nach.`
                : `Der Kauf wurde am ${day(voucher.withdrawal.at)} widerrufen.`}
            </p>
          )}
          {voucher.loss > 0 && <p className="font-medium text-[var(--color-error)]">{euro(voucher.loss)} waren schon eingelöst, als das Geld zurückging. Dieser Betrag fehlt Ihnen.</p>}
          {(voucher.buyerEmail || voucher.recipientName || voucher.deliverTo || voucher.withdrawal) && (
            <dl className="space-y-1">
              {[
                ["Gekauft von", voucher.buyerEmail],
                ["Widerrufen von", voucher.withdrawal && [voucher.withdrawal.name, voucher.withdrawal.email].filter(Boolean).join(", ")],
                ["Für", voucher.recipientName],
                [GIFT_WORDS[voucher.gift ?? "planned"](voucher.deliverOn), voucher.deliverTo],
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
              {asking === "forget" ? (
                <p>
                  Namen, Adressen und Widmung werden entfernt. Der Gutschein gilt weiter für alle, die den Code haben.
                  {voucher.deliverTo && voucher.gift === "planned" && ` Er geht dann nicht mehr an ${voucher.deliverTo}.`}
                </p>
              ) : asking === "send" ? (
                <>
                  <Input id="voucher-email" label="E-Mail-Adresse" type="email" autoFocus={mayManage} readOnly={!mayManage} value={email} onChange={(e) => setEmail(e.target.value)} className="min-h-11 text-base" />
                  {mayManage && <label className="flex min-h-11 cursor-pointer items-center gap-3">
                    <input type="checkbox" className="h-5 w-5 accent-[var(--color-primary)]" checked={newCode} onChange={(e) => setNewCode(e.target.checked)} />
                    Neuer Code, der alte gilt dann nicht mehr
                  </label>}
                </>
              ) : (
                <>
                  <Input id="voucher-amount" label="Auszahlen (€)" inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} className="min-h-11 text-base" />
                  <Input id="voucher-reason" label="Grund, nur für Ihr Team" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} className="min-h-11 text-base" />
                </>
              )}
              <ErrorLine>{action.error}</ErrorLine>
              <Button type="submit" className="w-full" disabled={action.pending}>
                {action.pending && <Loader2 className="w-4 h-4 animate-spin" />}
                {asking === "send" ? (email.trim() ? "Senden" : "Neuer Code") : asking === "forget" ? "Daten entfernen" : "Auszahlen"}
              </Button>
              <Button type="button" variant="secondary" className="w-full" disabled={action.pending} onClick={() => setAsking(null)}>Abbrechen</Button>
            </form>
          ) : (
            own && <div className="space-y-2">
              {voucher.returnable && voucher.payment && can("payments.manage") && (
                <Button className="w-full" variant={voucher.withdrawal && voucher.withdrawal.own !== false ? "primary" : "secondary"} disabled={action.pending} onClick={() => void run(giveBack)}>
                  {action.pending && <Loader2 className="w-4 h-4 animate-spin" />}
                  Widerruf annehmen, {euro(voucher.value)} erstatten
                </Button>
              )}
              {voucher.withdrawal && mayManage && (
                <Button variant="secondary" className="w-full" disabled={action.pending} onClick={() => void run(async () => { await api.admin.settleWithdrawal(id); return "Der Widerruf ist erledigt."; })}>
                  Widerruf erledigt
                </Button>
              )}
              <ErrorLine>{action.error}</ErrorLine>
              {can("vouchers.sell") && (
                <a href={`/api/admin/vouchers/${id}/pdf`} target="_blank" className={PRINT_CLASS}>
                  <Printer className="w-4 h-4" aria-hidden /> Drucken
                </a>
              )}
              {can("vouchers.sell") && (mayManage || voucher.buyerEmail) && (
                <Button variant="secondary" className="w-full" onClick={() => { action.clearError(); setTold(null); setEmail(voucher.buyerEmail ?? ""); setNewCode(false); setAsking("send"); }}>
                  Noch einmal senden
                </Button>
              )}
              {voucher.soldBy === "counter" && voucher.balance > 0 && can("vouchers.manage") && (
                <Button variant="tertiary" className="w-full" onClick={() => { action.clearError(); setTold(null); setAmount(euroText(voucher.balance)); setReason(""); setAsking("pay-out"); }}>
                  Auszahlen
                </Button>
              )}
              {mayManage && (voucher.buyerEmail || voucher.recipientName || voucher.message || voucher.deliverTo) && (
                <Button variant="tertiary" className="w-full" onClick={() => { action.clearError(); setTold(null); setAsking("forget"); }}>
                  Daten entfernen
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
