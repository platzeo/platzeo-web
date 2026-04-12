"use client";

import { useState } from "react";
import { Plus, Search, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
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
    openReservationDetail,
    loading,
  } = useAdminStore();

  const [filterStatus, setFilterStatus] = useState<ReservationStatus | "all">("all");
  const [search, setSearch] = useState("");

  const selectedDateObj = new Date(selectedDate + "T00:00:00");

  function shiftDate(days: number) {
    const d = new Date(selectedDateObj);
    d.setDate(d.getDate() + days);
    setSelectedDate(d.toISOString().split("T")[0]);
  }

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
    <div className="flex-1 flex flex-col">
      <AdminHeader
        title="Reservierungen"
        subtitle={formatShortDate(selectedDateObj)}
        action={
          <Button size="sm" variant="primary" onClick={openNewReservation}>
            <Plus className="w-3.5 h-3.5" />
            Neue Reservierung
          </Button>
        }
      />

      <main className="flex-1 px-8 py-6 flex flex-col gap-5">
        {/* Date navigator */}
        <div className="flex items-center gap-3">
          <button
            onClick={() => shiftDate(-1)}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="font-display text-sm font-semibold text-[var(--color-on-surface)]">
            {formatShortDate(selectedDateObj)}
          </span>
          <button
            onClick={() => shiftDate(1)}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            onClick={() => setSelectedDate(new Date().toISOString().split("T")[0])}
            className="ml-1 text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-primary)] hover:underline"
          >
            Heute
          </button>
          {loading && <Loader2 className="w-4 h-4 animate-spin text-[var(--color-outline)]" />}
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

        {/* Table */}
        <div
          className="bg-[var(--color-surface-container-lowest)] rounded-lg flex-1 overflow-hidden"
          style={{ boxShadow: "var(--shadow-ambient)" }}
        >
          <div className="grid grid-cols-[80px_1fr_100px_120px_140px_120px] px-6 py-3 border-b border-[var(--color-surface-container)]">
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
                  className="w-full grid grid-cols-[80px_1fr_100px_120px_140px_120px] px-6 py-4 hover:bg-[var(--color-surface-container-low)] transition-colors text-left border-b border-[var(--color-surface-container-low)] last:border-0"
                >
                  <span className="font-display text-sm font-semibold text-[var(--color-on-surface)] self-center">
                    {r.time}
                  </span>
                  <div className="self-center min-w-0">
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
                  <div className="self-center flex items-center gap-1 text-sm text-[var(--color-on-surface)]">
                    <span>{r.partySize}</span>
                    <span className="text-xs text-[var(--color-on-surface-variant)]">Pers.</span>
                  </div>
                  <span className="self-center text-sm text-[var(--color-on-surface-variant)]">
                    {r.table?.name ?? (
                      <span className="text-[var(--color-outline)] italic text-xs">Kein Tisch</span>
                    )}
                  </span>
                  <div className="self-center">
                    <StatusRibbon status={r.status} />
                  </div>
                  <div className="self-center">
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
  );
}
