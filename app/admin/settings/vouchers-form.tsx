"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { usePaymentsHere } from "@/components/admin/payment-mode";
import { useAsyncAction } from "@/components/admin/use-async-action";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { api, ApiError } from "@/lib/api";
import { euroText, parseEuro } from "@/lib/payments/euro-input";
import type { VoucherSettings } from "@/lib/vouchers/rules";
import { SaveRow, readableError } from "./save-helpers";

const FAILED = "Das konnte nicht gespeichert werden.";
const textsOf = (s: VoucherSettings) => ({ amounts: s.amounts.map(euroText).join("; "), minCents: euroText(s.minCents), maxCents: euroText(s.maxCents) });
type Texts = ReturnType<typeof textsOf>;

/** Settings tab "Gutscheine". The switch counts at once; the menu shows the page from then on. */
export function VouchersForm() {
  const router = useRouter();
  const payments = usePaymentsHere();
  const [saved, setSaved] = useState<VoucherSettings | null>(null);
  const [texts, setTexts] = useState<Texts | null>(null);
  const [errors, setErrors] = useState<Partial<Texts>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const action = useAsyncAction();

  useEffect(() => {
    let left = false;
    api.admin.getVoucherSettings().then(
      (now) => {
        if (left) return;
        setSaved(now);
        setTexts(textsOf(now));
      },
      (err: unknown) => !left && setLoadError(readableError(err, "Die Einstellungen konnten nicht geladen werden.")),
    );
    return () => {
      left = true;
    };
  }, []);

  if (loadError) return <p className="text-sm text-[var(--color-error)]" role="alert">{loadError}</p>;
  if (!saved || !texts) return <Loader2 className="w-5 h-5 animate-spin text-[var(--color-outline)]" aria-label="Lädt" />;

  const store = (next: VoucherSettings, key: string) =>
    action.run(async () => {
      try {
        const now = await api.admin.saveVoucherSettings(next);
        setSaved(now);
        if (key === "amounts") setTexts(textsOf(now));
        if (now.enabled !== saved.enabled) router.refresh();
      } catch (err) {
        if (err instanceof ApiError && err.fieldErrors) setErrors(Object.fromEntries(Object.entries(err.fieldErrors).map(([field, text]) => [field.split(".")[0], text])));
        throw new Error(readableError(err, FAILED));
      }
    }, key);

  function saveAmounts() {
    // A comma belongs to an amount, so the list is split at everything else.
    const list = texts!.amounts.split(/[;\s€]+/).filter(Boolean).map(parseEuro);
    const [minCents, maxCents] = [parseEuro(texts!.minCents), parseEuro(texts!.maxCents)];
    const wrong: Partial<Texts> = {};
    if (list.length === 0 || list.includes(null)) wrong.amounts = "Bitte Beträge mit Strichpunkt dazwischen eingeben, zum Beispiel 25; 50; 100.";
    if (minCents === null) wrong.minCents = "Bitte einen Betrag eingeben";
    if (maxCents === null) wrong.maxCents = "Bitte einen Betrag eingeben";
    setErrors(wrong);
    if (Object.keys(wrong).length === 0) void store({ enabled: saved!.enabled, amounts: list as number[], minCents: minCents!, maxCents: maxCents! }, "amounts");
  }

  const field = (name: keyof Texts) => ({
    id: `voucher-${name}`,
    value: texts[name],
    error: errors[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setTexts({ ...texts, [name]: e.target.value }),
  });

  return (
    <section className="max-w-lg space-y-6">
      <div>
        <div className="flex items-center justify-between gap-4">
          <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)]">Gutscheine verkaufen</h3>
          <Switch checked={saved.enabled} disabled={action.pending} label="Gutscheine verkaufen" onChange={(enabled) => void store({ ...saved, enabled }, "switch")} />
        </div>
        <p className="mt-2 text-sm text-[var(--color-on-surface-variant)]">
          {payments === "off" ? "Sie verkaufen sie im Restaurant und lösen sie dort ein, auch in Teilen." : "Sie verkaufen sie im Restaurant oder auf Ihrer Buchungsseite und lösen sie hier ein, auch in Teilen."}
        </p>
      </div>
      {saved.enabled ? (
        <>
          {payments !== "ready" && payments !== "off" && (
            <p className="text-sm text-[var(--color-on-surface)]">
              Für den Verkauf auf der Buchungsseite brauchen Sie ein Stripe-Konto.{" "}
              <Link href="/admin/settings?tab=booking" className="text-[var(--color-primary)] underline underline-offset-2">Einrichten</Link>
            </p>
          )}
          <Input label="Beträge zur Auswahl (€)" placeholder="25; 50; 100" {...field("amounts")} />
          <div className="grid grid-cols-2 gap-4">
            <Input label="Freier Betrag ab (€)" inputMode="decimal" {...field("minCents")} />
            <Input label="bis (€)" inputMode="decimal" {...field("maxCents")} />
          </div>
          {payments !== "off" && <p className="text-xs text-[var(--color-on-surface-variant)]">Auf online verkaufte Gutscheine fallen 1,5 % Platzeo-Gebühr und die Gebühren von Stripe an.</p>}
          <SaveRow saved={action.success === "amounts"} saving={action.pending} error={action.error} onSave={saveAmounts} />
        </>
      ) : (
        action.error && <p className="text-sm text-[var(--color-error)]" role="alert">{action.error}</p>
      )}
    </section>
  );
}
