"use client";

import { useEffect, useState } from "react";
import { CalendarDays, Users, Armchair, Clock, Loader2, ExternalLink, Copy, Check } from "lucide-react";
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

function BookingLinkBanner({ slug }: { slug: string }) {
  const [copied, setCopied] = useState(false);
  const url = `${window.location.origin}/${slug}`;

  const handleCopy = () => {
    navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="flex items-center gap-4 px-6 py-4 bg-[var(--color-primary-container)] rounded-lg">
      <div className="flex-1 min-w-0">
        <p className="text-xs font-medium text-[var(--color-on-primary-container)] opacity-70">
          Öffentlicher Reservierungslink
        </p>
        <p className="text-sm font-semibold text-[var(--color-on-primary-container)] truncate mt-0.5">
          {url}
        </p>
      </div>
      <button
        onClick={handleCopy}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/20 hover:bg-white/30 text-[var(--color-on-primary-container)] text-xs font-medium transition-colors cursor-pointer"
      >
        {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
        {copied ? "Kopiert!" : "Kopieren"}
      </button>
      <a
        href={`/${slug}`}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/20 hover:bg-white/30 text-[var(--color-on-primary-container)] text-xs font-medium transition-colors"
      >
        <ExternalLink className="w-3.5 h-3.5" />
        Öffnen
      </a>
    </div>
  );
}

export default function DashboardPage() {
  const { reservations, tables, openReservationDetail, loading, error, setSelectedDate, restaurant } = useAdminStore();

  // Always show today on dashboard
  useEffect(() => {
    setSelectedDate(new Date().toISOString().split("T")[0]);
  }, [setSelectedDate]);

  const active = reservations.filter((r) => r.status !== "cancelled" && r.status !== "no_show");

  const stats = {
    totalReservations: active.length,
    totalCovers:       active.reduce((s, r) => s + r.partySize, 0),
    freeTables:        tables.filter((t) => t.status === "free").length,
    pending:           reservations.filter((r) => r.status === "pending").length,
  };

  const sorted = [...reservations].sort((a, b) => a.time.localeCompare(b.time));

  if (loading && reservations.length === 0) {
    return (
      <div className="flex-1 flex flex-col">
        <AdminHeader title="Dashboard" action={<QuickAddButton />} />
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex-1 flex flex-col">
        <AdminHeader title="Dashboard" action={<QuickAddButton />} />
        <div className="flex-1 flex items-center justify-center">
          <p className="text-sm text-[var(--color-error)]">{error}</p>
        </div>
      </div>
    );
  }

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

        {/* Booking link */}
        {restaurant?.slug && <BookingLinkBanner slug={restaurant.slug} />}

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
