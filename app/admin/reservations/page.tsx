"use client";

import { useState } from "react";
import { Plus, Search, Loader2, UserPlus } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { CalendarPicker } from "@/components/admin/calendar-picker";
import { Button } from "@/components/ui/button";
import { StatusRibbon } from "@/components/ui/status-ribbon";
import { Badge } from "@/components/ui/badge";
import { useAdminStore } from "@/lib/store";
import { formatShortDate } from "@/lib/utils";
import type { ReservationStatus } from "@/lib/types";

const ALL_STATUSES: ReservationStatus[] = [
  "pending", "confirmed", "seated", "completed", "cancelled", "no_show",
];

const statusFilterLabel: Record<ReservationStatus, string> = {
  pending:   "Anfragen",
  confirmed: "Bestätigt",
  seated:    "Am Tisch",
  completed: "Abgeschl.",
  cancelled: "Storniert",
  no_show:   "No Show",
};

const sourceLabel: Record<string, string> = {
  online: "Online", phone: "Telefon", walkin: "Walk-in", google: "Google", api: "API",
};

export default function ReservationsPage() {
  const {
    reservations,
    selectedDate,
    setSelectedDate,
    openNewReservation,
    openNewWalkin,
    openReservationDetail,
    loading,
  } = useAdminStore();

  const [filterStatus, setFilterStatus] = useState<ReservationStatus | "all">("all");
  const [search, setSearch] = useState("");

  const selectedDateObj = new Date(selectedDate + "T00:00:00");

  const filtered = reservations
    .filter((r) => {
      const statusMatch = filterStatus === "all" || r.status === filterStatus;
      const searchMatch =
        search === "" ||
        `${r.guest.firstName} ${r.guest.lastName}`
          .toLowerCase()
          .includes(search.toLowerCase()) ||
        r.guest.email.toLowerCase().includes(search.toLowerCase()) ||
        r.guest.phone.includes(search);
      return statusMatch && searchMatch;
    })
    .sort((a, b) => a.time.localeCompare(b.time));

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <AdminHeader
        title="Reservierungen"
        subtitle={formatShortDate(selectedDateObj)}
        action={
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" onClick={openNewWalkin}>
              <UserPlus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Walk-in</span>
            </Button>
            <Button size="sm" variant="primary" onClick={openNewReservation}>
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Neue Reservierung</span>
            </Button>
          </div>
        }
      />

      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        {/* ── Left: Calendar sidebar (hidden on mobile, shown on lg+) ───────────────────────── */}
        <aside className="hidden lg:block w-64 flex-shrink-0 p-5 border-r border-[var(--color-surface-container)] overflow-y-auto">
          <CalendarPicker
            selectedDate={selectedDate}
            onSelect={setSelectedDate}
          />
        </aside>

        {/* ── Right: Filters + Reservation list ───────────── */}
        <main className="flex-1 px-4 sm:px-8 py-4 sm:py-6 flex flex-col gap-4 sm:gap-5 overflow-y-auto">
          {/* Date label + loading */}
          <div className="flex items-center gap-2">
            <span className="font-display text-sm font-semibold text-[var(--color-on-surface)]">
              {formatShortDate(selectedDateObj)}
            </span>
            {loading && (
              <Loader2 className="w-4 h-4 animate-spin text-[var(--color-outline)]" />
            )}
          </div>

          {/* Mobile date picker */}
          <div className="lg:hidden">
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="w-full rounded-md border border-[var(--color-surface-container-high)] bg-[var(--color-surface-container-lowest)] px-3 py-2 text-sm text-[var(--color-on-surface)]"
            />
          </div>

          {/* Filters */}
          <div className="flex items-center gap-3 flex-wrap">
            <div
              className="flex items-center gap-2 bg-[var(--color-surface-container-lowest)] rounded-md px-3 h-9 border border-[var(--color-surface-container-high)] flex-1 max-w-xs"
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

            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                onClick={() => setFilterStatus("all")}
                className={`px-3 h-7 rounded-full text-xs font-bold uppercase tracking-[0.04em] transition-colors ${
                  filterStatus === "all"
                    ? "bg-[var(--color-primary)] text-white"
                    : "bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)]"
                }`}
              >
                Alle
              </button>
              {ALL_STATUSES.map((s) => (
                <button
                  key={s}
                  onClick={() => setFilterStatus(s)}
                  className={`px-3 h-7 rounded-full text-xs font-bold uppercase tracking-[0.04em] transition-colors ${
                    filterStatus === s
                      ? "bg-[var(--color-primary)] text-white"
                      : "bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)]"
                  }`}
                >
                  {statusFilterLabel[s]}
                </button>
              ))}
            </div>
          </div>

          {/* Table - desktop grid, mobile card list */}
          <div
            className="bg-[var(--color-surface-container-lowest)] rounded-lg flex-1 overflow-hidden"
            style={{ boxShadow: "var(--shadow-ambient)" }}
          >
            {/* Desktop header */}
            <div className="hidden md:grid grid-cols-[80px_1fr_100px_120px_140px_120px] px-6 py-3 border-b border-[var(--color-surface-container)]">
              {["Zeit", "Gast", "Größe", "Tisch", "Status", "Kanal"].map((h) => (
                <span
                  key={h}
                  className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]"
                >
                  {h}
                </span>
              ))}
            </div>

            {filtered.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-20 gap-3">
                <span className="font-display text-3xl text-[var(--color-surface-container-highest)]">
                  -
                </span>
                <p className="text-sm text-[var(--color-on-surface-variant)]">
                  Keine Reservierungen gefunden
                </p>
              </div>
            ) : (
              <div>
                {filtered.map((r) => (
                  <button
                    key={r.id}
                    onClick={() => openReservationDetail(r.id)}
                    className="w-full md:grid md:grid-cols-[80px_1fr_100px_120px_140px_120px] px-4 sm:px-6 py-4 hover:bg-[var(--color-surface-container-low)] transition-colors text-left border-b border-[var(--color-surface-container-low)] last:border-0"
                  >
                    {/* Mobile layout */}
                    <div className="md:hidden flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="font-display text-sm font-semibold text-[var(--color-on-surface)] flex-shrink-0">
                          {r.time}
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[var(--color-on-surface)] truncate">
                            {r.guest.firstName} {r.guest.lastName}
                          </p>
                          <div className="flex items-center gap-2 mt-0.5">
                            <span className="text-xs text-[var(--color-on-surface-variant)]">
                              {r.partySize} Pers.
                            </span>
                            {r.table && (
                              <span className="text-xs text-[var(--color-on-surface-variant)]">
                                · {r.table.name}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <StatusRibbon status={r.status} />
                    </div>

                    {/* Desktop layout */}
                    <span className="hidden md:block font-display text-sm font-semibold text-[var(--color-on-surface)] self-center">
                      {r.time}
                    </span>
                    <div className="hidden md:block self-center min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-medium text-[var(--color-on-surface)] truncate">
                          {r.guest.firstName} {r.guest.lastName}
                        </p>
                        {r.occasion && <Badge variant="tertiary">{r.occasion}</Badge>}
                      </div>
                      <p className="text-xs text-[var(--color-on-surface-variant)] truncate">
                        {r.guest.email}
                      </p>
                    </div>
                    <div className="hidden md:flex self-center items-center gap-1 text-sm text-[var(--color-on-surface)]">
                      <span>{r.partySize}</span>
                      <span className="text-xs text-[var(--color-on-surface-variant)]">Pers.</span>
                    </div>
                    <span className="hidden md:block self-center text-sm text-[var(--color-on-surface-variant)]">
                      {r.table?.name ?? (
                        <span className="text-[var(--color-outline)] italic text-xs">Kein Tisch</span>
                      )}
                    </span>
                    <div className="hidden md:block self-center">
                      <StatusRibbon status={r.status} />
                    </div>
                    <div className="hidden md:block self-center">
                      <Badge variant="muted">{sourceLabel[r.source]}</Badge>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <p className="text-xs text-[var(--color-on-surface-variant)]">
            {filtered.length} Reservierung{filtered.length !== 1 ? "en" : ""}
          </p>
        </main>
      </div>
    </div>
  );
}
