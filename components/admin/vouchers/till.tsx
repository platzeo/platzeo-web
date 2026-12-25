"use client";

/** At the till: read or type the code, enter the bill, done. */
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { CodeReader } from "@/components/admin/code-reader";
import { ErrorLine } from "@/components/admin/error-line";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminErrorMessage } from "@/lib/admin-errors";
import { api, ApiError } from "@/lib/api";
import { timeStrInTz } from "@/lib/dates";
import { euroText, parseEuro } from "@/lib/payments/euro-input";
import { formatCents } from "@/lib/payments/guarantee";
import { readCode, showCode } from "@/lib/vouchers/code";
import type { VoucherAtTill } from "@/lib/vouchers/find";
import type { Redeemed } from "@/lib/vouchers/ledger";
import { decided } from "@/lib/vouchers/retry";
import { formatValidUntil } from "@/lib/vouchers/rules";

const euro = (cents: number) => formatCents(cents, "de");
/** Without an answer nobody may think that it worked. */
const NO_ANSWER = "Keine Verbindung. Ob etwas eingelöst wurde, ist nicht sicher. Bitte tippen Sie noch einmal, es wird nur einmal abgezogen.";

export function Till({ code: given, onChanged }: { code: string | null; onChanged: () => void }) {
  const [code, setCode] = useState(given ?? "");
  const [voucher, setVoucher] = useState<VoucherAtTill | null>(null);
  const [bill, setBill] = useState("");
  const [done, setDone] = useState<Redeemed | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const billRef = useRef<HTMLInputElement>(null);
  /** The same until the server has decided, whatever is typed meanwhile: a second tap is the same redemption. */
  const action = useRef<string | null>(null);

  const look = useCallback(async (text: string) => {
    const read = readCode(text);
    setDone(null);
    setVoucher(null);
    action.current = null;
    if (!read) return setError("Das ist kein vollständiger Code. Er hat zwölf Zeichen.");
    setCode(showCode(read));
    setError(null);
    setBusy(true);
    try {
      setVoucher(await api.admin.lookUpVoucher(read));
      setBill("");
      window.requestAnimationFrame(() => billRef.current?.focus());
    } catch (err) {
      setError(adminErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }, []);

  const first = useRef(true);
  useEffect(() => {
    if (!first.current) return;
    first.current = false;
    if (given) void look(given);
  }, [given, look]);

  async function redeem() {
    if (!voucher || busy) return;
    const cents = parseEuro(bill);
    if (!cents) {
      setError("Bitte den Betrag der Rechnung eingeben.");
      return billRef.current?.focus();
    }
    setBusy(true);
    setError(null);
    action.current ??= crypto.randomUUID();
    try {
      const result = await api.admin.redeemVoucher({ code: voucher.code, bill: cents, actionId: action.current, acceptExpired: voucher.expired });
      action.current = null;
      setDone(result);
      setVoucher(null);
      setCode("");
      onChanged();
    } catch (err) {
      if (decided(err)) action.current = null;
      setError(err instanceof ApiError ? adminErrorMessage(err) : NO_ANSWER);
    } finally {
      setBusy(false);
    }
  }

  async function undo(entry: number) {
    setBusy(true);
    setError(null);
    try {
      await api.admin.undoRedemption(entry);
      setDone(null);
      onChanged();
      if (voucher) await look(voucher.code);
    } catch (err) {
      setError(adminErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Einlösen" className="max-w-md space-y-5">
      {done && (
        <div role="status" data-testid="redeemed" className="space-y-1 text-[var(--color-on-surface)]">
          <p className="font-display text-2xl font-semibold text-[var(--color-status-confirmed)]">{euro(done.redeemed)} eingelöst</p>
          {done.open > 0 && <p className="text-xl font-semibold">Noch {euro(done.open)} zu bezahlen</p>}
          <p className="text-base">{done.balance > 0 ? `Rest auf dem Gutschein: ${euro(done.balance)}` : "Der Gutschein ist aufgebraucht."}</p>
          <Button variant="tertiary" className="h-11 px-0" disabled={busy} onClick={() => void undo(done.entry)}>
            Zurücknehmen
          </Button>
        </div>
      )}

      {voucher ? (
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            void redeem();
          }}
        >
          <div className="text-[var(--color-on-surface)]" data-testid="voucher-balance">
            <p className="font-display text-3xl font-semibold tabular-nums">{euro(voucher.balance)}</p>
            <p className="text-sm text-[var(--color-on-surface-variant)]">
              {voucher.code}
              {voucher.balance < voucher.value && `, von ${euro(voucher.value)}`}
            </p>
            {voucher.expired && (
              <p className="text-sm font-medium text-[var(--color-error)] pt-1">
                War bis {formatValidUntil(voucher.validUntil, "de")} gültig. Sie können ihn trotzdem annehmen.
              </p>
            )}
            {voucher.withdrawn && <p className="text-sm font-medium text-[var(--color-error)] pt-1">Der Käufer hat den Kauf widerrufen. Bitte klären Sie das, bevor Sie einlösen.</p>}
            {voucher.frozen && <p className="text-sm font-medium text-[var(--color-error)] pt-1">Der Kauf wird gerade bei der Bank geprüft, bis dahin geht nichts.</p>}
          </div>
          {voucher.balance > 0 && !voucher.frozen && (
            <Input
              ref={billRef}
              id="voucher-bill"
              label="Rechnung (€)"
              inputMode="decimal"
              autoComplete="off"
              placeholder={euroText(voucher.balance)}
              value={bill}
              onChange={(e) => setBill(e.target.value)}
              className="min-h-12 text-xl"
            />
          )}
          <ErrorLine>{error}</ErrorLine>
          <div className="flex gap-3">
            <Button type="button" size="lg" variant="secondary" className="flex-1 px-3" disabled={busy} onClick={() => { setVoucher(null); setCode(""); setError(null); }}>
              Anderer Gutschein
            </Button>
            {voucher.balance > 0 && !voucher.frozen && (
              <Button type="submit" size="lg" className="flex-1" disabled={busy}>
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                {voucher.expired ? "Trotzdem einlösen" : "Einlösen"}
              </Button>
            )}
          </div>
          {voucher.today.length > 0 && (
            <ul className="text-sm text-[var(--color-on-surface)]">
              {voucher.today.map((t) => (
                <li key={t.entry} className="flex items-center justify-between gap-4 border-t border-[var(--color-surface-container)]">
                  <span>{timeStrInTz(new Date(t.at))} Uhr: {euro(t.amount)}</span>
                  <Button type="button" variant="tertiary" className="h-11 px-0" disabled={busy} onClick={() => void undo(t.entry)}>
                    Zurücknehmen
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </form>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void look(code);
          }}
        >
          <Input
            id="voucher-code"
            label="Code"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="XXXX-XXXX-XXXX"
            value={code}
            onChange={(e) => {
              setCode(e.target.value.toUpperCase());
              setError(null);
            }}
            className="min-h-12 text-xl tracking-wide"
          />
          <ErrorLine>{error}</ErrorLine>
          <Button type="submit" size="lg" className="w-full" disabled={busy || !code.trim()}>
            {busy && <Loader2 className="w-4 h-4 animate-spin" />} Prüfen
          </Button>
          <CodeReader label="Code scannen" variant="secondary" once onRead={(text) => void look(text)} />
        </form>
      )}
    </section>
  );
}
