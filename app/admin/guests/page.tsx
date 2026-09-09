"use client";

import { useState, useEffect, useMemo, useCallback } from "react";
import {
  Search,
  Loader2,
  ChevronUp,
  ChevronDown,
  X,
  Save,
  AlertTriangle,
  Sparkles,
  Mail,
} from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Drawer } from "@/components/ui/drawer";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useAsyncAction } from "@/components/admin/use-async-action";

interface LoyaltyCardSummary {
  status: "active" | "blocked" | "expired";
  mode: "stamp" | "points";
  stampCount: number;
  pointsBalance: number;
  redeemedCount: number;
  stampsRequired: number;
  rewardPointsCost: number;
}

interface GuestRow {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  noShowCount: number;
  reservationCount: number;
  completedCount: number;
  totalGuests: number;
  lastVisitAt: string | null;
  loyaltyCard: LoyaltyCardSummary | null;
}

interface LoyaltyCardDetail {
  id: string;
  cardNumber: string;
  status: "active" | "blocked" | "expired";
  stampCount: number;
  pointsBalance: number;
  redeemedCount: number;
  issuedAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  program: {
    id: string;
    mode: "stamp" | "points";
    stampsRequired: number;
    rewardPointsCost: number;
    rewardTitle: string;
    unitNameSingular: string | null;
    unitNamePlural: string | null;
  };
}

interface GuestDetail extends Omit<GuestRow, "loyaltyCard"> {
  notes: string | null;
  marketingConsent?: boolean;
  reservations: {
    id: string;
    date: string;
    time: string;
    partySize: number;
    status: string;
    table?: { name: string } | null;
  }[];
  loyaltyCard: LoyaltyCardDetail | null;
}

type SortKey =
  | "name"
  | "email"
  | "phone"
  | "noShowCount"
  | "reservationCount"
  | "loyalty";
type SortDir = "asc" | "desc";
type Filter = "all" | "frequent" | "noShows" | "loyalty";

const STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  pending: {
    label: "Ausstehend",
    cls: "bg-[var(--color-status-pending)]/15 text-[var(--color-status-pending)]",
  },
  confirmed: {
    label: "Bestätigt",
    cls: "bg-[var(--color-status-confirmed)]/15 text-[var(--color-status-confirmed)]",
  },
  seated: {
    label: "Platziert",
    cls: "bg-[var(--color-status-seated)]/15 text-[var(--color-status-seated)]",
  },
  completed: {
    label: "Abgeschlossen",
    cls: "bg-[var(--color-status-completed)]/15 text-[var(--color-status-completed)]",
  },
  cancelled: {
    label: "Storniert",
    cls: "bg-[var(--color-status-cancelled)]/15 text-[var(--color-status-cancelled)]",
  },
  no_show: {
    label: "No-Show",
    cls: "bg-[var(--color-error-container)] text-[var(--color-error)]",
  },
};

function formatDateDE(date: string) {
  return new Date(date + "T00:00:00").toLocaleDateString("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function formatDateTimeDE(iso: string) {
  return new Date(iso).toLocaleDateString("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function loyaltyProgress(card: LoyaltyCardSummary | LoyaltyCardDetail | null) {
  if (!card) return null;
  const program =
    "program" in card
      ? card.program
      : {
          mode: card.mode,
          stampsRequired: card.stampsRequired,
          rewardPointsCost: card.rewardPointsCost,
        };
  if (program.mode === "stamp") {
    const required = program.stampsRequired || 0;
    return {
      current: card.stampCount,
      required,
      pct: required > 0 ? Math.min(100, (card.stampCount / required) * 100) : 0,
      label: `${card.stampCount}/${required}`,
    };
  }
  const required = program.rewardPointsCost || 0;
  return {
    current: card.pointsBalance,
    required,
    pct:
      required > 0 ? Math.min(100, (card.pointsBalance / required) * 100) : 0,
    label:
      required > 0
        ? `${card.pointsBalance}/${required}`
        : `${card.pointsBalance}`,
  };
}

const LOYALTY_STATUS_LABELS: Record<string, string> = {
  active: "Aktiv",
  blocked: "Gesperrt",
  expired: "Abgelaufen",
};

// Module-level so it isn't remounted on every render of the page.
function SortIcon({
  col,
  sortKey,
  sortDir,
}: {
  col: SortKey;
  sortKey: SortKey;
  sortDir: SortDir;
}) {
  if (sortKey !== col) return null;
  return sortDir === "asc" ? (
    <ChevronUp className="w-3 h-3 inline ml-0.5" />
  ) : (
    <ChevronDown className="w-3 h-3 inline ml-0.5" />
  );
}

export default function GuestsPage() {
  const [guests, setGuests] = useState<GuestRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [filter, setFilter] = useState<Filter>("all");

  // Detail drawer
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<GuestDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Inline editing
  const [editFirstName, setEditFirstName] = useState("");
  const [editLastName, setEditLastName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const editSave = useAsyncAction();
  const clearEditError = editSave.clearError;
  const [editDirty, setEditDirty] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const data = await api.admin.getGuests();
        if (!cancelled) setGuests(data || []);
      } catch (err: any) {
        if (!cancelled) setError(err.message || "Fehler beim Laden");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  // Load detail when selected
  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    api.admin
      .getGuest(selectedId)
      .then((data: GuestDetail) => {
        if (cancelled) return;
        setDetail(data);
        setEditFirstName(data.firstName);
        setEditLastName(data.lastName);
        setEditPhone(data.phone || "");
        setEditNotes(data.notes || "");
        setEditDirty(false);
        clearEditError();
      })
      .catch(() => {
        if (!cancelled) setDetail(null);
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, clearEditError]);

  const filtered = useMemo(() => {
    let list = guests;

    if (filter === "frequent")
      list = list.filter((g) => g.reservationCount >= 5);
    if (filter === "noShows") list = list.filter((g) => g.noShowCount > 0);
    if (filter === "loyalty") list = list.filter((g) => !!g.loyaltyCard);

    if (search) {
      const q = search.toLowerCase();
      list = list.filter(
        (g) =>
          `${g.firstName} ${g.lastName}`.toLowerCase().includes(q) ||
          g.email.toLowerCase().includes(q) ||
          g.phone.includes(q),
      );
    }

    list = [...list].sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case "name":
          cmp = `${a.firstName} ${a.lastName}`.localeCompare(
            `${b.firstName} ${b.lastName}`,
          );
          break;
        case "email":
          cmp = a.email.localeCompare(b.email);
          break;
        case "phone":
          cmp = a.phone.localeCompare(b.phone);
          break;
        case "noShowCount":
          cmp = a.noShowCount - b.noShowCount;
          break;
        case "reservationCount":
          cmp = a.reservationCount - b.reservationCount;
          break;
        case "loyalty": {
          const ap = loyaltyProgress(a.loyaltyCard)?.pct ?? -1;
          const bp = loyaltyProgress(b.loyaltyCard)?.pct ?? -1;
          cmp = ap - bp;
          break;
        }
      }
      return sortDir === "asc" ? cmp : -cmp;
    });

    return list;
  }, [guests, search, sortKey, sortDir, filter]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  const handleEditChange = useCallback(() => setEditDirty(true), []);

  async function saveEdit() {
    if (!detail) return;
    await editSave.run(async () => {
      await api.admin.updateGuest(detail.id, {
        firstName: editFirstName,
        lastName: editLastName,
        phone: editPhone,
        notes: editNotes || null,
      });
      // Update local list
      setGuests((prev) =>
        prev.map((g) =>
          g.id === detail.id
            ? {
                ...g,
                firstName: editFirstName,
                lastName: editLastName,
                phone: editPhone,
              }
            : g,
        ),
      );
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              firstName: editFirstName,
              lastName: editLastName,
              phone: editPhone,
              notes: editNotes || null,
            }
          : null,
      );
      setEditDirty(false);
    }, null);
  }

  // Stats from detail
  const avgPartySize = detail?.reservations?.length
    ? Math.round(
        (detail.reservations.reduce((sum, r) => sum + r.partySize, 0) /
          detail.reservations.length) *
          10,
      ) / 10
    : 0;
  const completedCount = detail?.reservations
    ? detail.reservations.filter(
        (r) => r.status === "completed" || r.status === "seated",
      ).length
    : 0;
  const totalGuestsServed = detail?.reservations
    ? detail.reservations
        .filter((r) => r.status === "completed" || r.status === "seated")
        .reduce((sum, r) => sum + r.partySize, 0)
    : 0;
  const cancelledCount = detail?.reservations
    ? detail.reservations.filter((r) => r.status === "cancelled").length
    : 0;
  const noShowRate =
    detail && detail.reservations && detail.reservations.length > 0
      ? Math.round(
          (detail.noShowCount / detail.reservations.length) * 100,
        )
      : 0;
  const lastVisit = detail?.reservations
    ? [...detail.reservations]
        .filter((r) => r.status === "completed" || r.status === "seated")
        .sort((a, b) => b.date.localeCompare(a.date))[0]
    : undefined;
  const detailProgress = loyaltyProgress(detail?.loyaltyCard ?? null);

  return (
    <div className="flex-1 flex flex-col">
      <AdminHeader
        title="Gäste"
        subtitle={`${guests.length} Gäste im System`}
      />

      <main className="flex-1 px-4 sm:px-8 py-4 sm:py-6 flex flex-col gap-4 sm:gap-5">
        {/* Search + filters */}
        <div className="flex items-center gap-3 flex-wrap">
          <div
            className="flex items-center gap-2 bg-[var(--color-surface-container-lowest)] rounded-md px-3 h-9 border border-[var(--color-surface-container-high)] max-w-sm flex-1"
            style={{ boxShadow: "var(--shadow-ambient)" }}
          >
            <Search className="w-3.5 h-3.5 text-[var(--color-outline)] flex-shrink-0" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Name, E-Mail oder Telefon…"
              className="flex-1 text-sm bg-transparent outline-none text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)]"
            />
          </div>

          <div className="flex gap-1.5 flex-wrap">
            {(
              [
                ["all", "Alle"],
                ["frequent", "Stammgäste"],
                ["loyalty", "Treueprogramm"],
                ["noShows", "No-Shows"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setFilter(key)}
                className={cn(
                  "px-3 py-1.5 rounded-md text-xs font-medium transition-colors",
                  filter === key
                    ? "bg-[var(--color-primary)] text-[var(--color-on-primary)]"
                    : "bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)]",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="flex-1 flex items-center justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
          </div>
        ) : error ? (
          <div className="flex-1 flex items-center justify-center">
            <p className="text-sm text-[var(--color-error)]">{error}</p>
          </div>
        ) : (
          <>
            <div
              className="bg-[var(--color-surface-container-lowest)] rounded-lg overflow-hidden"
              style={{ boxShadow: "var(--shadow-ambient)" }}
            >
              {/* Header - desktop only */}
              <div className="hidden md:grid grid-cols-[1fr_180px_130px_120px_80px_60px] px-6 py-3 border-b border-[var(--color-surface-container)]">
                {(
                  [
                    ["name", "Gast"],
                    ["email", "E-Mail"],
                    ["phone", "Telefon"],
                    ["loyalty", "Treue"],
                    ["noShowCount", "No-Shows"],
                    ["reservationCount", "Res."],
                  ] as [SortKey, string][]
                ).map(([key, label]) => (
                  <button
                    key={key}
                    onClick={() => toggleSort(key)}
                    className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] text-left hover:text-[var(--color-on-surface)] transition-colors flex items-center"
                  >
                    {label}
                    <SortIcon col={key} sortKey={sortKey} sortDir={sortDir} />
                  </button>
                ))}
              </div>

              {/* Rows */}
              {filtered.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 gap-3">
                  <span className="font-display text-3xl text-[var(--color-surface-container-highest)]">
                    -
                  </span>
                  <p className="text-sm text-[var(--color-on-surface-variant)]">
                    Keine Gäste gefunden
                  </p>
                </div>
              ) : (
                filtered.map((guest) => {
                  const progress = loyaltyProgress(guest.loyaltyCard);
                  return (
                  <button
                    key={guest.id}
                    onClick={() => setSelectedId(guest.id)}
                    className={cn(
                      "w-full md:grid md:grid-cols-[1fr_180px_130px_120px_80px_60px] px-4 sm:px-6 py-4 border-b border-[var(--color-surface-container-low)] last:border-0 hover:bg-[var(--color-surface-container-low)] transition-colors text-left",
                      selectedId === guest.id &&
                        "bg-[var(--color-surface-container-low)]",
                    )}
                  >
                    {/* Mobile layout */}
                    <div className="md:hidden flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-8 h-8 rounded-full bg-[var(--color-primary)]/10 flex items-center justify-center flex-shrink-0">
                          <span className="text-xs font-bold text-[var(--color-primary)]">
                            {guest.firstName[0]}
                            {guest.lastName[0]}
                          </span>
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="text-sm font-medium text-[var(--color-on-surface)] truncate">
                              {guest.firstName} {guest.lastName}
                            </p>
                            {guest.loyaltyCard && (
                              <Sparkles
                                className="w-3.5 h-3.5 text-[var(--color-primary)] flex-shrink-0"
                                aria-label="Treueprogramm"
                              />
                            )}
                            {guest.noShowCount > 0 && (
                              <AlertTriangle className="w-3.5 h-3.5 text-[var(--color-error)] flex-shrink-0" />
                            )}
                          </div>
                          <p className="text-xs text-[var(--color-on-surface-variant)] truncate">
                            {guest.email}
                          </p>
                        </div>
                      </div>
                      <span className="font-display text-sm font-semibold text-[var(--color-on-surface)] flex-shrink-0">
                        {guest.reservationCount}
                      </span>
                    </div>

                    {/* Desktop layout */}
                    <div className="hidden md:flex items-center gap-3 self-center">
                      <div className="w-8 h-8 rounded-full bg-[var(--color-primary)]/10 flex items-center justify-center flex-shrink-0">
                        <span className="text-xs font-bold text-[var(--color-primary)]">
                          {guest.firstName[0]}
                          {guest.lastName[0]}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-medium text-[var(--color-on-surface)]">
                          {guest.firstName} {guest.lastName}
                        </p>
                        {guest.noShowCount > 0 && (
                          <AlertTriangle className="w-3.5 h-3.5 text-[var(--color-error)]" />
                        )}
                      </div>
                    </div>
                    <p className="hidden md:block text-sm text-[var(--color-on-surface-variant)] self-center truncate">
                      {guest.email}
                    </p>
                    <p className="hidden md:block text-sm text-[var(--color-on-surface-variant)] self-center">
                      {guest.phone || "–"}
                    </p>
                    <div className="hidden md:flex items-center self-center">
                      {progress && guest.loyaltyCard ? (
                        <div className="flex items-center gap-2 w-full pr-2">
                          <Sparkles className="w-3.5 h-3.5 text-[var(--color-primary)] flex-shrink-0" />
                          <div className="flex-1 min-w-0">
                            <div className="h-1.5 rounded-full bg-[var(--color-surface-container)] overflow-hidden">
                              <div
                                className={cn(
                                  "h-full rounded-full",
                                  guest.loyaltyCard.status === "active"
                                    ? "bg-[var(--color-primary)]"
                                    : "bg-[var(--color-outline)]",
                                )}
                                style={{ width: `${progress.pct}%` }}
                              />
                            </div>
                            <p className="text-[10px] mt-0.5 text-[var(--color-on-surface-variant)] truncate">
                              {progress.label}
                              {guest.loyaltyCard.redeemedCount > 0
                                ? ` · ${guest.loyaltyCard.redeemedCount}× eingelöst`
                                : ""}
                            </p>
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs text-[var(--color-outline)]">
                          –
                        </span>
                      )}
                    </div>
                    <div className="hidden md:block self-center">
                      {guest.noShowCount > 0 ? (
                        <Badge
                          variant="default"
                          className="bg-[var(--color-error-container)] text-[var(--color-error)]"
                        >
                          {guest.noShowCount}×
                        </Badge>
                      ) : (
                        <span className="text-xs text-[var(--color-outline)]">
                          –
                        </span>
                      )}
                    </div>
                    <div className="hidden md:block self-center">
                      <span className="font-display text-sm font-semibold text-[var(--color-on-surface)]">
                        {guest.reservationCount}
                      </span>
                    </div>
                  </button>
                  );
                })
              )}
            </div>

            <p className="text-xs text-[var(--color-on-surface-variant)]">
              {filtered.length} Gast{filtered.length !== 1 ? "einträge" : ""}
            </p>
          </>
        )}
      </main>

      {/* Detail drawer */}
      <Drawer
        open={!!selectedId}
        onClose={() => setSelectedId(null)}
        title="Gast-Details"
        width="max-w-md"
      >
        {detailLoading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
          </div>
        ) : detail ? (
          <div className="space-y-6">
            {/* Editable fields */}
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label="Vorname"
                  value={editFirstName}
                  onChange={(e) => {
                    setEditFirstName(e.target.value);
                    handleEditChange();
                  }}
                />
                <Input
                  label="Nachname"
                  value={editLastName}
                  onChange={(e) => {
                    setEditLastName(e.target.value);
                    handleEditChange();
                  }}
                />
              </div>
              <div>
                <p className="text-xs font-medium text-[var(--color-on-surface-variant)] mb-1">
                  E-Mail
                </p>
                <p className="text-sm text-[var(--color-on-surface)]">
                  {detail.email}
                </p>
              </div>
              {detail.marketingConsent && (
                <div className="flex items-center gap-2">
                  <Mail className="w-4 h-4 text-[var(--color-status-confirmed)] flex-shrink-0" />
                  <span className="text-sm text-[var(--color-on-surface)]">
                    Newsletter abonniert
                  </span>
                </div>
              )}
              <Input
                label="Telefon"
                value={editPhone}
                onChange={(e) => {
                  setEditPhone(e.target.value);
                  handleEditChange();
                }}
              />
              <div>
                <label className="block text-xs font-medium text-[var(--color-on-surface-variant)] mb-1">
                  Notizen
                </label>
                <textarea
                  value={editNotes}
                  onChange={(e) => {
                    setEditNotes(e.target.value);
                    handleEditChange();
                  }}
                  rows={3}
                  className="w-full rounded-md border border-[var(--color-outline-variant)] bg-[var(--color-surface-container-lowest)] px-3 py-2 text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] focus:outline-none focus:border-[var(--color-primary)]"
                  placeholder="Notizen zum Gast…"
                />
              </div>

              {editSave.error && (
                <p className="text-sm text-[var(--color-error)]" role="alert">
                  {editSave.error}
                </p>
              )}
              {editDirty && (
                <Button
                  onClick={saveEdit}
                  disabled={editSave.pending}
                  className="w-full"
                >
                  {editSave.pending ? (
                    <span className="flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Speichern…
                    </span>
                  ) : (
                    <span className="flex items-center gap-2">
                      <Save className="w-4 h-4" />
                      Änderungen speichern
                    </span>
                  )}
                </Button>
              )}
            </div>

            {/* Stats */}
            <div>
              <h4 className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-3">
                Statistik
              </h4>
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-lg bg-[var(--color-surface-container)] p-3 text-center">
                  <p className="font-display text-lg font-semibold text-[var(--color-on-surface)]">
                    {detail.reservations?.length || 0}
                  </p>
                  <p className="text-xs text-[var(--color-on-surface-variant)]">
                    Reservierungen
                  </p>
                </div>
                <div className="rounded-lg bg-[var(--color-surface-container)] p-3 text-center">
                  <p className="font-display text-lg font-semibold text-[var(--color-on-surface)]">
                    {completedCount}
                  </p>
                  <p className="text-xs text-[var(--color-on-surface-variant)]">
                    Besuche
                  </p>
                </div>
                <div className="rounded-lg bg-[var(--color-surface-container)] p-3 text-center">
                  <p className="font-display text-lg font-semibold text-[var(--color-on-surface)]">
                    {totalGuestsServed}
                  </p>
                  <p className="text-xs text-[var(--color-on-surface-variant)]">
                    Σ Personen
                  </p>
                </div>
                <div className="rounded-lg bg-[var(--color-surface-container)] p-3 text-center">
                  <p className="font-display text-lg font-semibold text-[var(--color-on-surface)]">
                    {avgPartySize}
                  </p>
                  <p className="text-xs text-[var(--color-on-surface-variant)]">
                    Ø Personen
                  </p>
                </div>
                <div
                  className={cn(
                    "rounded-lg p-3 text-center",
                    detail.noShowCount > 0
                      ? "bg-[var(--color-error-container)]"
                      : "bg-[var(--color-surface-container)]",
                  )}
                >
                  <p
                    className={cn(
                      "font-display text-lg font-semibold",
                      detail.noShowCount > 0
                        ? "text-[var(--color-error)]"
                        : "text-[var(--color-on-surface)]",
                    )}
                  >
                    {detail.noShowCount}
                    {detail.noShowCount > 0 ? (
                      <span className="text-xs font-normal opacity-70">
                        {" "}
                        ({noShowRate}%)
                      </span>
                    ) : null}
                  </p>
                  <p className="text-xs text-[var(--color-on-surface-variant)]">
                    No-Shows
                  </p>
                </div>
                <div className="rounded-lg bg-[var(--color-surface-container)] p-3 text-center">
                  <p className="font-display text-lg font-semibold text-[var(--color-on-surface)]">
                    {cancelledCount}
                  </p>
                  <p className="text-xs text-[var(--color-on-surface-variant)]">
                    Storniert
                  </p>
                </div>
              </div>
              {lastVisit && (
                <p className="text-xs text-[var(--color-on-surface-variant)] mt-3">
                  Letzter Besuch:{" "}
                  <span className="text-[var(--color-on-surface)] font-medium">
                    {formatDateDE(lastVisit.date)} · {lastVisit.time}
                  </span>
                </p>
              )}
            </div>

            {/* Loyalty card */}
            <div>
              <h4 className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-3 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[var(--color-primary)]" />
                Treueprogramm
              </h4>
              {detail.loyaltyCard ? (
                <div className="rounded-lg bg-[var(--color-surface-container)] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-[var(--color-on-surface)]">
                        {detail.loyaltyCard.program.rewardTitle ||
                          (detail.loyaltyCard.program.mode === "stamp"
                            ? "Stempelkarte"
                            : "Punktekarte")}
                      </p>
                      <p className="text-[11px] text-[var(--color-on-surface-variant)] font-mono mt-0.5">
                        {detail.loyaltyCard.cardNumber}
                      </p>
                    </div>
                    <Badge
                      variant="default"
                      className={cn(
                        detail.loyaltyCard.status === "active"
                          ? "bg-[var(--color-primary)]/15 text-[var(--color-primary)]"
                          : detail.loyaltyCard.status === "blocked"
                            ? "bg-[var(--color-error-container)] text-[var(--color-error)]"
                            : "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)]",
                      )}
                    >
                      {LOYALTY_STATUS_LABELS[detail.loyaltyCard.status] ??
                        detail.loyaltyCard.status}
                    </Badge>
                  </div>

                  {detailProgress && (
                    <div>
                      <div className="flex items-center justify-between text-xs text-[var(--color-on-surface-variant)] mb-1">
                        <span>
                          {detail.loyaltyCard.program.mode === "stamp"
                            ? "Stempel"
                            : "Punkte"}
                        </span>
                        <span className="font-medium text-[var(--color-on-surface)]">
                          {detailProgress.label}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[var(--color-surface-container-high)] overflow-hidden">
                        <div
                          className={cn(
                            "h-full rounded-full",
                            detail.loyaltyCard.status === "active"
                              ? "bg-[var(--color-primary)]"
                              : "bg-[var(--color-outline)]",
                          )}
                          style={{ width: `${detailProgress.pct}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2 pt-1">
                    <div>
                      <p className="text-[11px] text-[var(--color-on-surface-variant)]">
                        Eingelöst
                      </p>
                      <p className="text-sm font-semibold text-[var(--color-on-surface)]">
                        {detail.loyaltyCard.redeemedCount}×
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[var(--color-on-surface-variant)]">
                        Ausgestellt
                      </p>
                      <p className="text-sm font-medium text-[var(--color-on-surface)]">
                        {formatDateTimeDE(detail.loyaltyCard.issuedAt)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[var(--color-on-surface-variant)]">
                        Zuletzt
                      </p>
                      <p className="text-sm font-medium text-[var(--color-on-surface)]">
                        {detail.loyaltyCard.lastUsedAt
                          ? formatDateTimeDE(detail.loyaltyCard.lastUsedAt)
                          : "–"}
                      </p>
                    </div>
                  </div>
                  {detail.loyaltyCard.expiresAt && (
                    <p className="text-[11px] text-[var(--color-on-surface-variant)]">
                      Läuft ab am{" "}
                      <span className="text-[var(--color-on-surface)] font-medium">
                        {formatDateTimeDE(detail.loyaltyCard.expiresAt)}
                      </span>
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-sm text-[var(--color-outline)]">
                  Keine Treuekarte
                </p>
              )}
            </div>

            {/* Reservation history */}
            <div>
              <h4 className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-3">
                Reservierungshistorie
              </h4>
              {!detail.reservations || detail.reservations.length === 0 ? (
                <p className="text-sm text-[var(--color-outline)]">
                  Keine Reservierungen
                </p>
              ) : (
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {detail.reservations.map((r) => {
                    const st = STATUS_LABELS[r.status] || {
                      label: r.status,
                      cls: "",
                    };
                    return (
                      <div
                        key={r.id}
                        className="flex items-center justify-between py-2 px-3 rounded-md bg-[var(--color-surface-container-low)]"
                      >
                        <div>
                          <p className="text-sm font-medium text-[var(--color-on-surface)]">
                            {formatDateDE(r.date)} · {r.time}
                          </p>
                          <p className="text-xs text-[var(--color-on-surface-variant)]">
                            {r.partySize} Pers.
                            {r.table ? ` · ${r.table.name}` : ""}
                          </p>
                        </div>
                        <Badge variant="default" className={st.cls}>
                          {st.label}
                        </Badge>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : (
          <p className="text-sm text-[var(--color-outline)] py-8 text-center">
            Gast nicht gefunden
          </p>
        )}
      </Drawer>
    </div>
  );
}
