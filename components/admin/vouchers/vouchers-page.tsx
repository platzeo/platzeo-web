"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, Plus, Search, Settings } from "lucide-react";
import { useAccess } from "@/components/access-provider";
import { AdminHeader } from "@/components/admin/header";
import { ErrorLine } from "@/components/admin/error-line";
import { SellVoucherModal } from "@/components/admin/vouchers/sell-modal";
import { VoucherSettingsModal } from "@/components/admin/vouchers/settings-modal";
import { Till } from "@/components/admin/vouchers/till";
import { VoucherModal } from "@/components/admin/vouchers/voucher-modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminErrorMessage } from "@/lib/admin-errors";
import { api } from "@/lib/api";
import { dateStrInTz, todayStr } from "@/lib/dates";
import { formatCents } from "@/lib/payments/guarantee";
import type { VoucherRow } from "@/lib/vouchers/find";
import { formatValidUntil, type VoucherSettings } from "@/lib/vouchers/rules";

const euro = (cents: number) => formatCents(cents, "de");
const TOOL = "inline-flex items-center gap-2 min-h-10 pointer-coarse:min-h-11 text-sm font-medium text-[var(--color-primary)] hover:underline";

/** Gift vouchers: the till on top, for whoever may see them what was sold, and the books. */
export function VouchersPage({ code, voucher }: { code: string | null; voucher: string | null }) {
  const { can, overview } = useAccess();
  const [settings, setSettings] = useState<VoucherSettings | null>(null);
  const [open, setOpen] = useState<"sell" | "settings" | { voucher: string } | null>(voucher ? { voucher } : null);
  const [version, setVersion] = useState(0);
  const changed = useCallback(() => setVersion((n) => n + 1), []);
  const [mayRedeem, mayRead, mayManage] = [can("vouchers.redeem"), can("vouchers.read"), can("vouchers.manage")];
  const own = overview.via !== "impersonation" && overview.via !== "support";

  // Read once. Left in the address, every request of this page would name the code to the server's log.
  useEffect(() => {
    if (code || voucher) window.history.replaceState(null, "", window.location.pathname);
  }, [code, voucher]);

  useEffect(() => {
    if (!mayRead) return;
    let left = false;
    api.admin.getVoucherSettings().then((next) => !left && setSettings(next), () => {});
    return () => {
      left = true;
    };
  }, [mayRead]);

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <AdminHeader
        title="Gutscheine"
        action={
          settings?.enabled && own && can("vouchers.sell") ? (
            <Button onClick={() => setOpen("sell")}>
              <Plus className="w-4 h-4" /> Verkaufen
            </Button>
          ) : undefined
        }
        more={
          mayManage && settings
            ? {
                inline: (
                  <Button variant="secondary" onClick={() => setOpen("settings")}>
                    <Settings className="w-4 h-4" /> Einstellungen
                  </Button>
                ),
                items: [{ key: "settings", label: "Einstellungen", icon: Settings, onSelect: () => setOpen("settings") }],
              }
            : undefined
        }
      />
      <main className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 space-y-10">
        {settings && !settings.enabled && mayManage && (
          <p className="text-sm text-[var(--color-on-surface)]">
            Der Verkauf ist ausgeschaltet.{" "}
            <button type="button" onClick={() => setOpen("settings")} className="font-medium text-[var(--color-primary)] underline underline-offset-2 min-h-11 pointer-fine:min-h-0">
              Einrichten
            </button>
          </p>
        )}
        {mayRedeem && own && <Till code={code} onChanged={changed} />}
        {mayRead && <Sold version={version} onOpen={(id) => setOpen({ voucher: id })} />}
        {mayManage && <Books version={version} />}
      </main>
      {open === "sell" && settings && <SellVoucherModal settings={settings} onClose={() => setOpen(null)} onSold={changed} />}
      {open === "settings" && settings && <VoucherSettingsModal settings={settings} onClose={() => setOpen(null)} onSaved={setSettings} />}
      {open && typeof open === "object" && mayRead && <VoucherModal id={open.voucher} onClose={() => setOpen(null)} onChanged={changed} />}
    </div>
  );
}

function Sold({ version, onOpen }: { version: number; onOpen: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ q: string; rows: VoucherRow[]; more: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let left = false;
    const timer = window.setTimeout(
      () =>
        api.admin.getVouchers(q).then(
          (next) => {
            if (left) return;
            setFound({ q, ...next });
            setError(null);
          },
          (err: unknown) => !left && setError(adminErrorMessage(err, "Die Gutscheine konnten nicht geladen werden.")),
        ),
      q ? 200 : 0,
    );
    return () => {
      left = true;
      window.clearTimeout(timer);
    };
  }, [q, version]);

  async function more() {
    if (!found) return;
    try {
      const next = await api.admin.getVouchers(found.q, found.rows.length);
      setFound((f) => (f?.q === found.q ? { ...f, rows: [...f.rows, ...next.rows], more: next.more } : f));
    } catch (err) {
      setError(adminErrorMessage(err));
    }
  }

  if (found && found.rows.length === 0 && !q) return null;
  return (
    <section aria-label="Verkaufte Gutscheine" className="space-y-3">
      <div className="relative max-w-md">
        <Search className="absolute left-0 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--color-on-surface-variant)]" aria-hidden />
        <Input id="voucher-search" aria-label="Gutschein suchen" type="search" placeholder="E-Mail des Käufers, Name oder Code" value={q} onChange={(e) => setQ(e.target.value)} className="min-h-11 pl-7 text-base pointer-fine:text-sm" />
      </div>
      <ErrorLine>{error}</ErrorLine>
      {found && found.rows.length === 0 && <p className="text-sm text-[var(--color-on-surface-variant)]">Dazu gibt es keinen Gutschein.</p>}
      <ul>
        {found?.rows.map((v) => (
          <li key={v.id} className="border-b border-[var(--color-surface-container-low)]">
            <button type="button" onClick={() => onOpen(v.id)} className="flex w-full items-center justify-between gap-4 py-3 text-left text-sm hover:bg-[var(--color-surface-container-low)]">
              <span className="min-w-0">
                <span className="block truncate font-medium text-[var(--color-on-surface)]">{v.recipientName || v.buyerEmail || v.code}</span>
                <span className="block truncate text-xs text-[var(--color-on-surface-variant)]">
                  {[formatValidUntil(dateStrInTz(new Date(v.soldAt)), "de"), v.soldBy === "online" ? "online" : v.paidWith === "cash" ? "bar" : "mit Karte", v.recipientName && v.buyerEmail].filter(Boolean).join(", ")}
                </span>
              </span>
              <span className="text-right tabular-nums whitespace-nowrap">
                <span className="block font-medium text-[var(--color-on-surface)]">{euro(v.balance)}</span>
                {v.balance < v.value && <span className="block text-xs text-[var(--color-on-surface-variant)]">von {euro(v.value)}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {found?.more && (
        <Button variant="tertiary" className="h-11 px-0" onClick={() => void more()}>Weitere anzeigen</Button>
      )}
    </section>
  );
}

function Books({ version }: { version: number }) {
  const today = todayStr();
  const [date, setDate] = useState(today);
  const [sum, setSum] = useState<{ date: string; count: number; open: number } | null>(null);
  useEffect(() => {
    if (!date) return;
    let left = false;
    api.admin.getOpenVouchers(date).then((next) => !left && setSum(next), () => {});
    return () => {
      left = true;
    };
  }, [date, version]);
  const from = `${date.slice(0, 4)}-01-01`;
  return (
    <section aria-label="Für die Buchhaltung" className="space-y-3 border-t border-[var(--color-surface-container)] pt-6">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div className="w-40">
          <Input id="voucher-day" label="Offen am" type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} className="min-h-11" />
        </div>
        <p className="font-display text-2xl font-semibold tabular-nums text-[var(--color-on-surface)]" data-testid="open-vouchers">{sum?.date === date ? euro(sum.open) : " "}</p>
      </div>
      {date && (
        <div className="flex flex-wrap gap-x-6">
          <a href={`/api/admin/vouchers/export?open=${date}`} download className={TOOL}>
            <Download className="w-4 h-4" aria-hidden /> Offene Gutscheine
          </a>
          <a href={`/api/admin/vouchers/export?from=${from}&to=${date}`} download className={TOOL}>
            <Download className="w-4 h-4" aria-hidden /> Verkäufe und Einlösungen {date.slice(0, 4)}
          </a>
        </div>
      )}
    </section>
  );
}
