"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronRight, FileDown, Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/components/access-provider";
import { useAdminStore } from "@/lib/store";
import { todayStr } from "@/lib/dates";
import { cardProgress } from "@/lib/loyalty/card-state";
import { buildCardsCsv } from "@/lib/loyalty/csv";
import { unitPlural } from "@/lib/loyalty/units";
import { CardDialog } from "./card-dialog";
import { StatusText, controlCls, dayLabel, num, units, unitsDative } from "./shared";
import { cardListUrl, loyaltyError, loyaltyRequest } from "./request";
import type { CardCounts, CardList, CardRow, CardStatus, Program } from "./types";

type StatusFilter = "all" | CardStatus;
type SortKey = "newest" | "oldest" | "progress" | "name" | "lastUsed";

/** Rows per "Weitere laden". */
const PAGE = 50;
/** The most the API hands out in one answer. */
const MAX_PER_REQUEST = 200;

/**
 * The card list. The server searches, filters, sorts and pages it
 * (GET /api/admin/loyalty/cards), so the search also finds cards that are
 * not on screen yet.
 */
export function CardsTab({
  program,
  counts,
  onCounts,
  onIssue,
}: {
  program: Program;
  /** Numbers about the whole programme, as far as the page knows them. */
  counts: CardCounts;
  /** Fresh numbers came back with a page of the list. */
  onCounts: (counts: CardCounts) => void;
  /** Open the "Ausgeben" tab. */
  onIssue: () => void;
}) {
  const { can } = useAccess();
  const { showNotice } = useAdminStore();
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sortKey, setSortKey] = useState<SortKey>("newest");
  const [cards, setCards] = useState<CardRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The card in the dialog. Kept apart from the list: a change can filter its row out. */
  const [open, setOpen] = useState<{ id: string; title: string } | null>(null);
  const requestSeq = useRef(0);

  // The search waits until typing pauses.
  useEffect(() => {
    const timer = window.setTimeout(() => setQ(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  /**
   * The first `count` cards that match the filters, fetched in as many
   * requests as that takes. `stale()` ends it early when the filters have
   * changed in the meantime.
   */
  const fetchRange = useCallback(
    async (count: number, stale: () => boolean = () => false): Promise<CardList | null> => {
      let rows: CardRow[] = [];
      let last: CardList | null = null;
      for (;;) {
        const limit = Math.min(MAX_PER_REQUEST, count - rows.length);
        const page = await loyaltyRequest<CardList>(
          cardListUrl({ limit, offset: rows.length, q, status: statusFilter, sort: sortKey }),
        );
        if (stale()) return null;
        const seen = new Set(rows.map((r) => r.id));
        rows = [...rows, ...page.cards.filter((c) => !seen.has(c.id))];
        last = page;
        if (page.cards.length < limit || rows.length >= count || rows.length >= page.total) break;
      }
      return last ? { ...last, cards: rows } : null;
    },
    [q, statusFilter, sortKey],
  );

  const load = useCallback(
    async (keep = 0) => {
      const seq = ++requestSeq.current;
      setError(null);
      try {
        // After a change the rows already on screen are fetched again, so
        // "Weitere laden" does not jump back to the first page.
        const res = await fetchRange(Math.max(PAGE, keep), () => seq !== requestSeq.current);
        if (!res) return;
        setCards(res.cards);
        setTotal(res.total);
        onCounts(res.counts);
      } catch (err) {
        if (seq !== requestSeq.current) return;
        setError(loyaltyError(err));
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    },
    [fetchRange, onCounts],
  );

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  async function loadMore() {
    if (loadingMore) return;
    setLoadingMore(true);
    const seq = requestSeq.current;
    try {
      const page = await loyaltyRequest<CardList>(
        cardListUrl({ limit: PAGE, offset: cards.length, q, status: statusFilter, sort: sortKey }),
      );
      if (seq !== requestSeq.current) return;
      setCards((rows) => {
        const seen = new Set(rows.map((r) => r.id));
        return [...rows, ...page.cards.filter((c) => !seen.has(c.id))];
      });
      setTotal(page.total);
      onCounts(page.counts);
    } catch (err) {
      showNotice({ tone: "error", text: loyaltyError(err) });
    } finally {
      setLoadingMore(false);
    }
  }

  /** Every card that matches search and status, not only the rows on screen. */
  async function exportCsv() {
    if (exporting) return;
    setExporting(true);
    try {
      const all = await fetchRange(Number.MAX_SAFE_INTEGER);
      if (!all) return;
      const csv = buildCardsCsv(
        all.cards.map((c) => ({
          cardNumber: c.cardNumber,
          firstName: c.firstName,
          lastName: c.lastName,
          email: c.email,
          phone: c.phone,
          status: c.effectiveStatus,
          balance: program.mode === "stamp" ? c.stampCount : c.pointsBalance,
          redeemedCount: c.redeemedCount,
          issuedAt: c.issuedAt,
          lastUsedAt: c.lastUsedAt,
          expiresAt: c.expiresAt,
          adminNotes: c.adminNotes,
        })),
        { unit: unitPlural(program), formatDay: dayLabel },
      );
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `treuekarten-${todayStr()}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      showNotice({ tone: "error", text: loyaltyError(err) });
    } finally {
      setExporting(false);
    }
  }

  if (counts.all === 0 && !error && cards.length === 0 && !q && statusFilter === "all") {
    return (
      <div className="text-sm text-[var(--color-on-surface-variant)] space-y-3">
        <p>Es wurden noch keine Karten ausgegeben.</p>
        {can("loyalty.cards.issue") && program.active && program.meta.access === "full" && (
          <Button variant="secondary" onClick={onIssue}>
            Erste Karte ausgeben
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-[1fr_auto_auto_auto] lg:items-end">
        <label className="block col-span-2 lg:col-span-1">
          <span className="block text-sm font-medium mb-1">Suche</span>
          <span className="relative block">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-on-surface-variant)] pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              maxLength={200}
              placeholder="Name, Kartennummer, Notiz"
              className={`${controlCls} pl-9 h-11`}
            />
          </span>
        </label>
        <label className="block">
          <span className="block text-sm font-medium mb-1">Status</span>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            className={`${controlCls} h-11`}
          >
            <option value="all">Alle ({num(counts.all)})</option>
            <option value="active">Aktiv ({num(counts.active)})</option>
            <option value="blocked">Gesperrt ({num(counts.blocked)})</option>
            <option value="expired">Abgelaufen ({num(counts.expired)})</option>
          </select>
        </label>
        <label className="block">
          <span className="block text-sm font-medium mb-1">Sortierung</span>
          <select value={sortKey} onChange={(e) => setSortKey(e.target.value as SortKey)} className={`${controlCls} h-11`}>
            <option value="newest">Neueste zuerst</option>
            <option value="oldest">Älteste zuerst</option>
            <option value="progress">Höchstes Guthaben</option>
            <option value="name">Name A–Z</option>
            <option value="lastUsed">Zuletzt genutzt</option>
          </select>
        </label>
        {can("loyalty.export") && (
          <Button
            variant="secondary"
            onClick={() => void exportCsv()}
            disabled={exporting || loading || total === 0}
            className="h-11 col-span-2 lg:col-span-1"
          >
            {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />} Als CSV
            exportieren
          </Button>
        )}
      </div>

      {error ? (
        <div className="space-y-3 py-2">
          <p role="alert" className="text-sm text-[var(--color-error)]">
            {error}
          </p>
          <Button
            variant="secondary"
            onClick={() => {
              setLoading(true);
              void load(cards.length);
            }}
          >
            Erneut versuchen
          </Button>
        </div>
      ) : loading && cards.length === 0 ? (
        <div className="flex justify-center py-10">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--color-on-surface-variant)]" />
        </div>
      ) : cards.length === 0 ? (
        <p className="text-sm text-[var(--color-on-surface-variant)] py-4">Keine Karte passt zu Suche und Status.</p>
      ) : (
        <ul
          className="bg-[var(--color-surface-container-lowest)] rounded-xl overflow-hidden"
          data-testid="loyalty-card-list"
          aria-busy={loading || undefined}
        >
          {cards.map((c, i) => {
            const progress = cardProgress(c, program);
            return (
              <li key={c.id} className={i % 2 === 1 ? "bg-[var(--color-surface-container-low)]/60" : undefined}>
                <button
                  type="button"
                  onClick={() => setOpen({ id: c.id, title: `${c.firstName} ${c.lastName}` })}
                  className="w-full text-left px-4 py-3 min-h-14 grid gap-x-4 gap-y-1 items-center grid-cols-[1fr_auto] lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1.6fr)_minmax(0,1.1fr)_6.5rem_1.25rem] hover:bg-[var(--color-surface-container-low)]"
                >
                  <span className="min-w-0">
                    <span className="block font-medium break-words [overflow-wrap:anywhere]">
                      {c.firstName} {c.lastName}
                    </span>
                    <span className="block font-mono text-xs text-[var(--color-on-surface-variant)]">{c.cardNumber}</span>
                  </span>
                  <span className="min-w-0 text-sm text-[var(--color-on-surface-variant)] col-span-2 lg:col-span-1 order-last lg:order-none empty:hidden">
                    {c.email && <span className="block break-all">{c.email}</span>}
                    {c.phone && <span className="block">{c.phone}</span>}
                  </span>
                  <span className="min-w-0 text-right lg:text-left">
                    <span className="block text-sm tabular-nums">
                      {progress.target > 0
                        ? `${num(progress.current)} von ${unitsDative(program, progress.target)}`
                        : units(program, progress.current)}
                    </span>
                    {progress.target > 0 && (
                      <span className="hidden lg:block h-1.5 bg-[var(--color-surface-container)] rounded-full overflow-hidden mt-1">
                        <span className="block h-full bg-[var(--color-primary)] rounded-full" style={{ width: `${progress.percent}%` }} />
                      </span>
                    )}
                    <StatusText status={c.effectiveStatus} className="lg:hidden block" />
                  </span>
                  <span className="hidden lg:block">
                    <StatusText status={c.effectiveStatus} />
                    {c.effectiveStatus === "active" && c.expiresAt && (
                      <span className="block text-xs text-[var(--color-on-surface-variant)]">bis {dayLabel(c.expiresAt)}</span>
                    )}
                  </span>
                  <ChevronRight className="hidden lg:block w-4 h-4 text-[var(--color-on-surface-variant)]" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {!error && cards.length > 0 && (
        <div className="flex flex-wrap items-center gap-3" data-testid="loyalty-card-paging">
          {cards.length < total && (
            <Button variant="secondary" onClick={() => void loadMore()} disabled={loadingMore} className="h-11">
              {loadingMore && <Loader2 className="w-4 h-4 animate-spin" />}
              Weitere laden
            </Button>
          )}
          <span className="text-sm text-[var(--color-on-surface-variant)]" aria-live="polite">
            {num(cards.length)} von {num(total)} {total === 1 ? "Karte" : "Karten"} angezeigt
          </span>
        </div>
      )}

      {open && (
        <CardDialog
          key={open.id}
          cardId={open.id}
          title={open.title}
          access={program.meta.access}
          onClose={() => setOpen(null)}
          onChanged={() => void load(cards.length)}
        />
      )}
    </div>
  );
}
