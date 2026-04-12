"use client";

import { CalendarDays, Users, Armchair, Clock } from "lucide-react";
import { AdminHeader, QuickAddButton } from "@/components/admin/header";
import { StatCard } from "@/components/admin/stat-card";
import { StatusRibbon, StatusDot } from "@/components/ui/status-ribbon";
import { Badge } from "@/components/ui/badge";
import { useAdminStore } from "@/lib/store";

const sourceLabel: Record<string, string> = {
  online: "Online",
  phone:  "Telefon",
  walkin: "Walk-in",
  google: "Google",
  api:    "API",
};

export default function DashboardPage() {
  const { reservations, tables, openReservationDetail } = useAdminStore();

  const active = reservations.filter((r) => r.status !== "cancelled" && r.status !== "no_show");

  const stats = {
    totalReservations: active.length,
    totalCovers:       active.reduce((s, r) => s + r.partySize, 0),
    freeTables:        tables.filter((t) => t.status === "free").length,
    pending:           reservations.filter((r) => r.status === "pending").length,
  };

  const sorted = [...reservations].sort((a, b) => a.time.localeCompare(b.time));

  return (
    <div className="flex-1 flex flex-col">
      <AdminHeader title="Dashboard" action={<QuickAddButton />} />

      <main className="flex-1 px-8 py-8 space-y-8">
        {/* Stats */}
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
          <StatCard
            label="Reservierungen"
            value={stats.totalReservations}
            sub="heute aktiv"
            icon={CalendarDays}
            accent="primary"
          />
          <StatCard
            label="Gäste (Covers)"
            value={stats.totalCovers}
            sub="erwartete Personen"
            icon={Users}
            accent="tertiary"
          />
          <StatCard
            label="Freie Tische"
            value={stats.freeTables}
            sub={`von ${tables.length} Tischen`}
            icon={Armchair}
            accent="primary"
          />
          <StatCard
            label="Offene Anfragen"
            value={stats.pending}
            sub="warten auf Bestätigung"
            icon={Clock}
            accent="warning"
          />
        </div>

        {/* Two-column layout */}
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          {/* Reservation list */}
          <div
            className="xl:col-span-2 bg-[var(--color-surface-container-lowest)] rounded-lg"
            style={{ boxShadow: "var(--shadow-ambient)" }}
          >
            <div className="px-6 py-4 border-b border-[var(--color-surface-container)]">
              <h2 className="font-display text-base font-semibold text-[var(--color-on-surface)]">
                Heutige Reservierungen
              </h2>
            </div>
            <div className="divide-y divide-[var(--color-surface-container-low)]">
              {sorted.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 gap-2">
                  <span className="font-display text-3xl text-[var(--color-surface-container-highest)]">-</span>
                  <p className="text-sm text-[var(--color-on-surface-variant)]">Keine Reservierungen heute</p>
                </div>
              ) : (
                sorted.map((reservation) => (
                  <button
                    key={reservation.id}
                    onClick={() => openReservationDetail(reservation.id)}
                    className="w-full flex items-center gap-4 px-6 py-4 hover:bg-[var(--color-surface-container-low)] transition-colors text-left"
                  >
                    {/* Time */}
                    <div className="w-12 flex-shrink-0">
                      <p className="font-display text-sm font-semibold text-[var(--color-on-surface)]">
                        {reservation.time}
                      </p>
                    </div>

                    {/* Guest info */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-medium text-[var(--color-on-surface)] truncate">
                          {reservation.guest.firstName} {reservation.guest.lastName}
                        </p>
                        {reservation.occasion && (
                          <Badge variant="tertiary">{reservation.occasion}</Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-3 mt-0.5">
                        <span className="text-xs text-[var(--color-on-surface-variant)]">
                          {reservation.partySize} Personen
                        </span>
                        {reservation.table && (
                          <span className="text-xs text-[var(--color-on-surface-variant)]">
                            · {reservation.table.name}
                          </span>
                        )}
                        <Badge variant="muted">{sourceLabel[reservation.source]}</Badge>
                      </div>
                    </div>

                    <StatusRibbon status={reservation.status} />
                  </button>
                ))
              )}
            </div>
          </div>

          {/* Table overview */}
          <div
            className="bg-[var(--color-surface-container-lowest)] rounded-lg"
            style={{ boxShadow: "var(--shadow-ambient)" }}
          >
            <div className="px-6 py-4 border-b border-[var(--color-surface-container)]">
              <h2 className="font-display text-base font-semibold text-[var(--color-on-surface)]">
                Tischstatus
              </h2>
            </div>
            <div className="p-6 space-y-1">
              {tables.map((table) => (
                <div
                  key={table.id}
                  className="flex items-center justify-between py-2.5 hover:bg-[var(--color-surface-container-low)] px-2 rounded-md transition-colors"
                >
                  <div className="flex items-center gap-3">
                    <StatusDot
                      status={
                        table.status === "occupied"
                          ? "seated"
                          : table.status === "reserved"
                          ? "confirmed"
                          : table.status === "maintenance"
                          ? "cancelled"
                          : "completed"
                      }
                    />
                    <div>
                      <p className="text-sm font-medium text-[var(--color-on-surface)]">
                        {table.name}
                      </p>
                      <p className="text-xs text-[var(--color-on-surface-variant)]">{table.area}</p>
                    </div>
                  </div>
                  <span className="text-xs text-[var(--color-on-surface-variant)]">
                    {table.minCapacity}–{table.maxCapacity}P
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
