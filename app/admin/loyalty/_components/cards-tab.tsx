"use client";

import { useMemo, useState } from "react";
import { ChevronRight, FileDown, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/components/access-provider";
import { todayStr } from "@/lib/dates";
import { cardProgress } from "@/lib/loyalty/card-state";
import { matchesCard } from "@/lib/loyalty/card-search";
import { buildCardsCsv } from "@/lib/loyalty/csv";
import { unitPlural } from "@/lib/loyalty/units";
import { CardDialog } from "./card-dialog";
import { StatusText, controlCls, dayLabel, num, units } from "./shared";
import type { CardRow, CardStatus, Program } from "./types";

type StatusFilter = "all" | CardStatus;
type SortKey = "newest" | "oldest" | "progress" | "name" | "lastUsed";

const PAGE = 100;

export function CardsTab({
  cards,
  program,
  onReload,
  onIssue,
}: {
  cards: CardRow[];
  program: Program;
  onReload: () => void;
  /** Open the "Ausgeben" tab. */
  onIssue: () => void;
}) {
  const { can } = useAccess();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sortKey, setSortKey] = useState<SortKey>("newest");
  const [shown, setShown] = useState(PAGE);
  const [openId, setOpenId] = useState<string | null>(null);

  const balance = (c: CardRow) => (program.mode === "stamp" ? c.stampCount : c.pointsBalance);

  const filtered = useMemo(() => {
    const list = cards.filter(
      (c) => (statusFilter === "all" || c.effectiveStatus === statusFilter) && matchesCard(c, search),
    );
    const time = (iso: string | null) => (iso ? new Date(iso).getTime() : 0);
    const byMode = (c: CardRow) => (program.mode === "stamp" ? c.stampCount : c.pointsBalance);
    list.sort((a, b) => {
      switch (sortKey) {
        case "newest":
          return time(b.issuedAt) - time(a.issuedAt);
        case "oldest":
          return time(a.issuedAt) - time(b.issuedAt);
        case "progress":
          return byMode(b) - byMode(a);
        case "name":
          return `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`, "de");
        case "lastUsed":
          return time(b.lastUsedAt) - time(a.lastUsedAt);
      }
    });
    return list;
  }, [cards, search, statusFilter, sortKey, program.mode]);

  const counts = useMemo(() => {
    const c = { all: cards.length, active: 0, blocked: 0, expired: 0 };
    for (const card of cards) c[card.effectiveStatus] += 1;
    return c;
  }, [cards]);

  function exportCsv() {
    const csv = buildCardsCsv(
      filtered.map((c) => ({
        cardNumber: c.cardNumber,
        firstName: c.firstName,
        lastName: c.lastName,
        email: c.email,
        phone: c.phone,
        status: c.effectiveStatus,
        balance: balance(c),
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
  }

  if (cards.length === 0) {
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

  const open = openId ? cards.find((c) => c.id === openId) : undefined;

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
              onChange={(e) => {
                setSearch(e.target.value);
                setShown(PAGE);
              }}
              placeholder="Name, Kartennummer, Notiz"
              className={`${controlCls} pl-9 h-11`}
            />
          </span>
        </label>
        <label className="block">
          <span className="block text-sm font-medium mb-1">Status</span>
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as StatusFilter);
              setShown(PAGE);
            }}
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
          <Button variant="secondary" onClick={exportCsv} disabled={filtered.length === 0} className="h-11 col-span-2 lg:col-span-1">
            <FileDown className="w-4 h-4" /> Als CSV exportieren
          </Button>
        )}
      </div>

      {filtered.length === 0 ? (
        <p className="text-sm text-[var(--color-on-surface-variant)] py-4">Keine Karte passt zu Suche und Status.</p>
      ) : (
        <ul className="bg-[var(--color-surface-container-lowest)] rounded-xl overflow-hidden" data-testid="loyalty-card-list">
          {filtered.slice(0, shown).map((c, i) => {
            const progress = cardProgress(c, program);
            return (
              <li key={c.id} className={i % 2 === 1 ? "bg-[var(--color-surface-container-low)]/60" : undefined}>
                <button
                  type="button"
                  onClick={() => setOpenId(c.id)}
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
                        ? `${num(progress.current)} von ${units(program, progress.target)}`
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

      {filtered.length > shown && (
        <div className="flex items-center gap-3">
          <Button variant="secondary" onClick={() => setShown((n) => n + PAGE)}>
            Weitere {num(Math.min(PAGE, filtered.length - shown))} anzeigen
          </Button>
          <span className="text-sm text-[var(--color-on-surface-variant)]">
            {num(shown)} von {num(filtered.length)} Karten
          </span>
        </div>
      )}

      {open && (
        <CardDialog
          key={open.id}
          cardId={open.id}
          title={`${open.firstName} ${open.lastName}`}
          access={program.meta.access}
          onClose={() => setOpenId(null)}
          onChanged={onReload}
        />
      )}
    </div>
  );
}
