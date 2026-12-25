"use client";

/** Sold in the restaurant and paid there: the amount, how it was paid, print it. */
import { useRef, useState } from "react";
import { Loader2, Printer } from "lucide-react";
import { ErrorLine } from "@/components/admin/error-line";
import { PRINT_CLASS } from "@/components/admin/vouchers/voucher-modal";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { adminErrorMessage } from "@/lib/admin-errors";
import { api, ApiError } from "@/lib/api";
import { parseEuro } from "@/lib/payments/euro-input";
import { formatCents } from "@/lib/payments/guarantee";
import { cn } from "@/lib/utils";
import type { VoucherDetail } from "@/lib/vouchers/find";
import { decided } from "@/lib/vouchers/retry";
import { MAX_MESSAGE, MAX_NAME, mayBuy, type VoucherSettings } from "@/lib/vouchers/rules";

const euro = (cents: number) => formatCents(cents, "de");

/** Without an answer nobody may think that it failed. */
const UNCLEAR = "Ob der Gutschein verkauft wurde, ist nicht sicher. Bitte tippen Sie noch einmal, es wird nur einer verkauft. Bevor Sie das Fenster schließen, sehen Sie in der Liste nach.";

export function SellVoucherModal({ settings, onClose, onSold }: { settings: VoucherSettings; onClose: () => void; onSold: () => void }) {
  const [amount, setAmount] = useState("");
  const [paidWith, setPaidWith] = useState<"cash" | "card">("cash");
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sold, setSold] = useState<VoucherDetail | null>(null);
  /** The same until the server has decided: a second tap sells no second one. */
  const action = useRef<string | null>(null);
  const cents = parseEuro(amount);

  async function submit() {
    if (busy) return;
    if (cents === null || !mayBuy(settings, cents)) return setError(`Bitte einen Betrag von ${euro(settings.minCents)} bis ${euro(settings.maxCents)} eingeben.`);
    setBusy(true);
    setError(null);
    action.current ??= crypto.randomUUID();
    try {
      setSold(await api.admin.sellVoucher({ value: cents, paidWith, recipientName: name.trim(), message: message.trim(), buyerEmail: email.trim(), actionId: action.current }));
      onSold();
    } catch (err) {
      setError(decided(err) ? adminErrorMessage(err) : UNCLEAR);
      // If it came through, it is in the list behind this window.
      if (!decided(err)) onSold();
      else if (err instanceof ApiError && err.status === 409) {
        // The first press may have come through. Only when that can be seen in the list is the next one a new sale.
        const seen = await api.admin.getVouchers("").then(() => true, () => false);
        if (seen) {
          action.current = null;
          onSold();
        }
      } else action.current = null;
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={sold ? "Gutschein verkauft" : "Gutschein verkaufen"}
      className="max-w-md"
      dirty={!sold && (amount !== "" || name !== "" || message !== "")}
      error={error && <ErrorLine>{error}</ErrorLine>}
    >
      {sold ? (
        <div className="space-y-5" role="status">
          <div>
            <p className="font-display text-2xl font-semibold tabular-nums">{euro(sold.value)}</p>
            <p className="font-display text-lg tracking-wide" data-testid="sold-code">{sold.code}</p>
          </div>
          <a href={`/api/admin/vouchers/${sold.id}/pdf`} target="_blank" className={PRINT_CLASS}>
            <Printer className="w-4 h-4" aria-hidden /> Drucken
          </a>
          <Button className="w-full" onClick={onClose}>Fertig</Button>
        </div>
      ) : (
        <form
          noValidate
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {settings.amounts.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={cents === value}
                  onClick={() => setAmount(String(value / 100).replace(".", ","))}
                  className={cn(
                    "min-h-11 min-w-20 rounded-md border px-3 text-sm font-medium",
                    cents === value ? "border-[var(--color-primary)] text-[var(--color-primary)]" : "border-[var(--color-outline-variant)] text-[var(--color-on-surface)]",
                  )}
                >
                  {euro(value)}
                </button>
              ))}
            </div>
            <Input id="sell-amount" label="Betrag (€)" inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} className="min-h-11 text-base" />
          </div>
          <Select
            id="sell-paid"
            label="Bezahlt"
            value={paidWith}
            onChange={(e) => setPaidWith(e.target.value as "cash" | "card")}
            options={[{ value: "cash", label: "Bar" }, { value: "card", label: "Mit Karte an der Kasse" }]}
          />
          <Input id="sell-name" label="Für (freiwillig)" maxLength={MAX_NAME} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} className="min-h-11 text-base" />
          <div className="flex flex-col gap-1">
            <label htmlFor="sell-message" className="text-sm font-medium text-[var(--color-on-surface-variant)]">Widmung (freiwillig)</label>
            <textarea id="sell-message" rows={2} maxLength={MAX_MESSAGE} value={message} onChange={(e) => setMessage(e.target.value)} className="input-underline w-full py-2 text-base pointer-fine:text-sm text-[var(--color-on-surface)] resize-none" />
          </div>
          <Input id="sell-email" label="E-Mail des Käufers, falls er verloren geht" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} className="min-h-11 text-base" />
          <Button type="submit" className="w-full" disabled={busy}>
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            Verkaufen
          </Button>
        </form>
      )}
    </Modal>
  );
}
