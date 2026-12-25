"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Download, FileText } from "lucide-react";
import type { LedgerAnswer } from "@/app/api/admin/payments/route";
import { useAccess } from "@/components/access-provider";
import { SectionTitle } from "@/components/admin/access/ui";
import { ErrorLine } from "@/components/admin/error-line";
import { Select } from "@/components/ui/input";
import { adminErrorMessage } from "@/lib/admin-errors";
import { api } from "@/lib/api";
import { dateStrInTz, todayStr } from "@/lib/dates";
import { formatCents, formatDay } from "@/lib/payments/guarantee";
import { LEDGER_FILTERS, LEDGER_STATES, inFilter, type LedgerFilter, type LedgerRow } from "@/lib/payments/ledger-words";
import { useAdminStore } from "@/lib/store";

const euro = (cents: number) => formatCents(cents, "de");
const FILTERS: Record<LedgerFilter, string> = { all: "Alle Zahlungen", back: "Erstattungen", disputed: "Beanstandungen" };

const monthName = (month: string) =>
  new Date(`${month}-01T12:00:00Z`).toLocaleDateString("de-DE", { month: "long", year: "numeric", timeZone: "UTC" });

function shifted(month: string, by: number): string {
  const [year, m] = month.split("-").map(Number);
  return new Date(Date.UTC(year, m - 1 + by, 1)).toISOString().slice(0, 7);
}

/** "No-Show-Gebühr, vom Gast bei der Bank beanstandet" */
const inSentence = (state: string) => state.replace(/^(Vom|Nach|Erstattet)\b/, (word) => word.toLowerCase());

const day = (iso: string) => dateStrInTz(new Date(iso)).split("-").slice(1).reverse().map(Number).join(".") + ".";
const fees = (r: LedgerRow) => (r.stripeFee === null ? null : r.stripeFee + r.ourFee);
const back = (r: LedgerRow) => r.refunded + r.calledBack;

function payoutLine(next: NonNullable<LedgerAnswer["account"]>["next"]): string | null {
  if (!next) return null;
  const to = next.to ? ` auf ${next.to}` : "";
  return next.on ? `Nächste Auszahlung: ${euro(next.amount)} am ${formatDay(next.on)}${to}.` : `${euro(next.amount)} gehen mit der nächsten Auszahlung${to}.`;
}

const CELL = "py-3 pr-4 align-top text-sm";
const NUMBER = `${CELL} text-right whitespace-nowrap tabular-nums`;
const TOOL =
  "inline-flex items-center gap-2 min-h-10 pointer-coarse:min-h-11 px-1 text-sm font-medium text-[var(--color-primary)] hover:underline";

/** What guests paid, month by month, with fees, what is left and the payout. */
export function PaymentLedger() {
  const { can } = useAccess();
  const { openReservationDetail } = useAdminStore();
  const [month, setMonth] = useState(() => todayStr().slice(0, 7));
  const [filter, setFilter] = useState<LedgerFilter>("all");
  const [answer, setAnswer] = useState<LedgerAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let left = false;
    api.admin
      .getPayments(month)
      .then((next) => {
        if (left) return;
        setAnswer(next);
        setError(null);
      })
      .catch((err) => {
        if (!left) setError(adminErrorMessage(err, "Die Zahlungen konnten nicht geladen werden."));
      });
    return () => {
      left = true;
    };
  }, [month]);

  const current = answer?.month === month ? answer : null;
  const rows = current?.rows.filter((r) => inFilter(r, filter)) ?? [];
  const sum = (of: (r: LedgerRow) => number | null) => rows.reduce((total, r) => total + (of(r) ?? 0), 0);
  const line = answer?.account && payoutLine(answer.account.next);

  const name = (r: LedgerRow) => (
    <>
      {r.about?.type === "reservation" && can("reservations.read") ? (
        <button type="button" onClick={() => openReservationDetail(r.about!.id)} className="text-left font-medium text-[var(--color-on-surface)] hover:underline pointer-coarse:-my-3 pointer-coarse:py-3">
          {r.about.label}
        </button>
      ) : (
        <span className="font-medium text-[var(--color-on-surface)]">{r.about?.label ?? r.what}</span>
      )}
      <span className="block text-xs text-[var(--color-on-surface-variant)]">
        {[r.about && r.what, current?.severalRestaurants && r.restaurant, r.state !== "paid" && inSentence(LEDGER_STATES[r.state])].filter(Boolean).join(", ")}
      </span>
    </>
  );
  const payout = (r: LedgerRow) => (r.payout ? (r.payout.state === "failed" ? "gescheitert" : formatDay(r.payout.on)) : "offen");

  return (
    <div className="space-y-6">
      <SectionTitle className="max-md:sr-only">Zahlungen</SectionTitle>
      {answer && !answer.account ? (
        <p className="text-sm text-[var(--color-on-surface)]">
          Es ist kein Stripe-Konto verbunden.{" "}
          {can("settings.booking_rules") && (
            <Link href="/admin/settings?tab=booking&stripe=account" className="text-[var(--color-primary)] underline underline-offset-4">Zu den Buchungseinstellungen</Link>
          )}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <div className="flex items-center">
              <button type="button" aria-label="Voriger Monat" onClick={() => setMonth(shifted(month, -1))} className="w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 -ml-2 flex items-center justify-center rounded-md text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)]">
                <ChevronLeft className="w-4 h-4" />
              </button>
              <h2 className="w-40 text-center font-display text-sm font-semibold text-[var(--color-on-surface)]" aria-live="polite">{monthName(month)}</h2>
              <button type="button" aria-label="Nächster Monat" disabled={month >= todayStr().slice(0, 7)} onClick={() => setMonth(shifted(month, 1))} className="w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 flex items-center justify-center rounded-md text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] disabled:opacity-30">
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
            <div className="w-44">
              <Select
                aria-label="Auswahl"
                id="payments-filter"
                value={filter}
                onChange={(e) => setFilter(e.target.value as LedgerFilter)}
                options={LEDGER_FILTERS.map((f) => ({ value: f, label: FILTERS[f] }))}
              />
            </div>
            <div className="flex items-center gap-6 sm:ml-auto">
              <a href={`/api/admin/payments/export?month=${month}`} download className={TOOL}>
                <Download className="w-4 h-4" aria-hidden /> CSV
              </a>
              <a href={`/admin/payments/statement?month=${month}`} target="_blank" className={TOOL}>
                <FileText className="w-4 h-4" aria-hidden /> Platzeo-Gebühr
              </a>
            </div>
          </div>

          {/* Below the row of buttons: it comes with the answer, and the buttons stay where they are. */}
          {line && <p className="text-base font-medium text-[var(--color-on-surface)]" data-testid="next-payout">{line}</p>}
          {answer?.account?.line && <p className="text-sm text-[var(--color-on-surface)]">{answer.account.line}</p>}
          {answer?.stale && (
            <p role="status" className="text-sm text-[var(--color-on-surface-variant)]">Stripe antwortet gerade nicht. Auszahlungen und Gebühren können fehlen.</p>
          )}
          <ErrorLine>{error}</ErrorLine>
          {current && rows.length === 0 && (
            <p className="text-sm text-[var(--color-on-surface-variant)]">
              {current.rows.length === 0 ? "In diesem Monat gab es keine Zahlungen." : "Dazu gibt es in diesem Monat nichts."}
            </p>
          )}
          {rows.length > 0 && (
            <>
              <table className="hidden md:table w-full border-collapse">
                <thead>
                  <tr className="text-left text-xs font-semibold text-[var(--color-on-surface-variant)] border-b border-[var(--color-surface-container-high)]">
                    <th className="py-2 pr-4 font-semibold">Datum</th>
                    <th className="py-2 pr-4 font-semibold">Zahlung</th>
                    {["Betrag", "Zurück", "Gebühren", "Netto"].map((h) => (
                      <th key={h} className="py-2 pr-4 text-right font-semibold">{h}</th>
                    ))}
                    <th className="py-2 pl-4 font-semibold">Auszahlung</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="border-b border-[var(--color-surface-container-low)]">
                      <td className={`${CELL} whitespace-nowrap text-[var(--color-on-surface-variant)]`}>{day(r.at)}</td>
                      <td className={CELL}>{name(r)}</td>
                      <td className={NUMBER}>{euro(r.amount)}</td>
                      <td className={NUMBER}>{back(r) > 0 ? euro(back(r)) : ""}</td>
                      <td className={NUMBER}>{fees(r) === null ? "…" : euro(fees(r)!)}</td>
                      <td className={`${NUMBER} font-medium`}>{r.net === null ? "…" : euro(r.net)}</td>
                      <td className="py-3 pl-4 align-top text-sm whitespace-nowrap text-[var(--color-on-surface-variant)]">{payout(r)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="font-medium text-[var(--color-on-surface)]">
                    <td className={CELL} colSpan={2}>Summe</td>
                    <td className={NUMBER}>{euro(sum((r) => r.amount))}</td>
                    <td className={NUMBER}>{euro(sum(back))}</td>
                    <td className={NUMBER}>{euro(sum(fees))}</td>
                    <td className={NUMBER}>{euro(sum((r) => r.net))}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>

              <ul className="md:hidden">
                {rows.map((r) => (
                  <li key={r.id} className="flex justify-between gap-4 py-3 border-b border-[var(--color-surface-container-low)] text-sm">
                    <div className="min-w-0">{name(r)}</div>
                    <div className="text-right whitespace-nowrap tabular-nums flex-shrink-0">
                      <span className="font-medium text-[var(--color-on-surface)]">{euro(r.amount)}</span>
                      <span className="block text-xs text-[var(--color-on-surface-variant)]">
                        {back(r) > 0 && <span className="block">{euro(back(r))} zurück</span>}
                        <span className="block">{r.net === null ? "Gebühren folgen" : `${euro(fees(r)!)} Gebühren`}</span>
                        {r.net !== null && <span className="block">netto {euro(r.net)}</span>}
                        <span className="block">{r.payout ? `Auszahlung ${payout(r)}` : "Auszahlung offen"}</span>
                      </span>
                    </div>
                  </li>
                ))}
                <li className="flex justify-between py-3 text-sm font-medium text-[var(--color-on-surface)]">
                  <span>Summe netto</span>
                  <span className="tabular-nums">{euro(sum((r) => r.net))}</span>
                </li>
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}
