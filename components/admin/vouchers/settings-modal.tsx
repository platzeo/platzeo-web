"use client";

import Link from "next/link";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { ErrorLine } from "@/components/admin/error-line";
import { usePaymentsHere } from "@/components/admin/payment-mode";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { Switch } from "@/components/ui/switch";
import { adminErrorMessage } from "@/lib/admin-errors";
import { api, ApiError } from "@/lib/api";
import { euroText, parseEuro } from "@/lib/payments/euro-input";
import type { VoucherSettings } from "@/lib/vouchers/rules";

export function VoucherSettingsModal({ settings, onClose, onSaved }: { settings: VoucherSettings; onClose: () => void; onSaved: (next: VoucherSettings) => void }) {
  const payments = usePaymentsHere();
  const [enabled, setEnabled] = useState(settings.enabled);
  const [amounts, setAmounts] = useState(settings.amounts.map(euroText).join("; "));
  const [min, setMin] = useState(euroText(settings.minCents));
  const [max, setMax] = useState(euroText(settings.maxCents));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    // A comma belongs to an amount, so the list is split at everything else.
    const list = amounts.split(/[;\s€]+/).filter(Boolean).map(parseEuro);
    const [minCents, maxCents] = [parseEuro(min), parseEuro(max)];
    const wrong: Record<string, string> = {};
    if (list.length === 0 || list.includes(null)) wrong.amounts = "Bitte Beträge mit Strichpunkt dazwischen eingeben, zum Beispiel 25; 50; 100.";
    if (minCents === null) wrong.minCents = "Bitte einen Betrag eingeben";
    if (maxCents === null) wrong.maxCents = "Bitte einen Betrag eingeben";
    setErrors(wrong);
    setError(null);
    if (Object.keys(wrong).length > 0) return;
    setBusy(true);
    try {
      onSaved(await api.admin.saveVoucherSettings({ enabled, amounts: list as number[], minCents: minCents!, maxCents: maxCents! }));
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.fieldErrors) setErrors(Object.fromEntries(Object.entries(err.fieldErrors).map(([field, text]) => [field.split(".")[0], text])));
      else setError(adminErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="Verkauf von Gutscheinen" className="max-w-md">
      <form
        noValidate
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="flex items-center justify-between gap-4">
          <p className="text-sm font-medium text-[var(--color-on-surface)]">Gutscheine verkaufen</p>
          <Switch checked={enabled} label="Gutscheine verkaufen" onChange={setEnabled} />
        </div>
        {enabled && (
          <>
            {payments !== "ready" && payments !== "off" && (
              <p className="text-sm text-[var(--color-on-surface)]">
                Im Restaurant geht das sofort. Für den Verkauf auf der Buchungsseite brauchen Sie ein Stripe-Konto.{" "}
                <Link href="/admin/settings?tab=booking" className="text-[var(--color-primary)] underline underline-offset-2">Einrichten</Link>
              </p>
            )}
            <Input id="voucher-amounts" label="Beträge zur Auswahl (€)" placeholder="25; 50; 100" value={amounts} onChange={(e) => setAmounts(e.target.value)} error={errors.amounts} className="min-h-11 text-base" />
            <div className="grid grid-cols-2 gap-4">
              <Input id="voucher-min" label="Freier Betrag ab (€)" inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} error={errors.minCents} className="min-h-11 text-base" />
              <Input id="voucher-max" label="bis (€)" inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} error={errors.maxCents} className="min-h-11 text-base" />
            </div>
            {payments !== "off" && <p className="text-xs text-[var(--color-on-surface-variant)]">Auf online verkaufte Gutscheine fallen 1,5 % Platzeo-Gebühr und die Gebühren von Stripe an.</p>}
          </>
        )}
        <ErrorLine>{error}</ErrorLine>
        <Button type="submit" className="w-full h-11" disabled={busy}>
          {busy && <Loader2 className="w-4 h-4 animate-spin" />} Speichern
        </Button>
      </form>
    </Modal>
  );
}
