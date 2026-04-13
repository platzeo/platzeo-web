"use client";

import { useEffect, useState } from "react";
import { ExternalLink, Copy, Check, Loader2 } from "lucide-react";
import { AdminHeader, QuickAddButton } from "@/components/admin/header";
import { StatusRibbon, StatusDot } from "@/components/ui/status-ribbon";
import { Badge } from "@/components/ui/badge";
import { useAdminStore } from "@/lib/store";
import { cn } from "@/lib/utils";

const sourceLabel: Record<string, string> = {
  online: "Online",
  phone: "Telefon",
  walkin: "Walk-in",
  google: "Google",
  api: "API",
};

function BookingLinkStrip({ slug }: { slug: string }) {
  const [copied, setCopied] = useState(false);
  const url = `${window.location.origin}/${slug}`;

  const handleCopy = () => {
    navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="flex items-center gap-4 px-5 py-3.5 bg-[var(--color-primary)]/[0.06] rounded-lg">
      <div className="w-[3px] h-7 rounded-full bg-[var(--color-primary)] flex-shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--color-primary)] opacity-80">
          Buchungslink
        </p>
        <p className="text-sm font-medium text-[var(--color-on-surface)] truncate mt-0.5">
          {url}
        </p>
      </div>
      <button
        onClick={handleCopy}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)] text-xs font-medium transition-colors cursor-pointer flex-shrink-0"
      >
        {copied ? (
          <Check className="w-3.5 h-3.5" />
        ) : (
          <Copy className="w-3.5 h-3.5" />
        )}
        {copied ? "Kopiert!" : "Kopieren"}
      </button>
      <a
        href={`/${slug}`}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)] text-xs font-medium transition-colors flex-shrink-0"
      >
        <ExternalLink className="w-3.5 h-3.5" />
        Öffnen
      </a>
    </div>
  );
}

interface StatItemProps {
  value: number;
  label: string;
  sub: string;
  accentColor: string;
}

function StatItem({ value, label, sub, accentColor }: StatItemProps) {
  return (
    <div className="flex items-start gap-3">
      <div
        className="w-[3px] self-stretch rounded-full flex-shrink-0"
        style={{ backgroundColor: accentColor }}
      />
      <div>
        <p
          className="font-display text-[2rem] font-semibold leading-none"
          style={{ color: "var(--color-on-surface)" }}
        >
          {value}
        </p>
        <p className="text-[10px] font-bold uppercase tracking-[0.07em] text-[var(--color-on-surface-variant)] mt-2">
          {label}
        </p>
        <p className="text-xs text-[var(--color-outline)] mt-0.5">{sub}</p>
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const {
    reservations,
    tables,
    openReservationDetail,
    loading,
    error,
    setSelectedDate,
    restaurant,
  } = useAdminStore();

  useEffect(() => {
    setSelectedDate(new Date().toISOString().split("T")[0]);
  }, [setSelectedDate]);

  const active = reservations.filter(
    (r) => r.status !== "cancelled" && r.status !== "no_show",
  );

  const stats = {
    totalReservations: active.length,
    totalCovers: active.reduce((s, r) => s + r.partySize, 0),
    freeTables: tables.filter((t) => t.status === "free").length,
    pending: reservations.filter((r) => r.status === "pending").length,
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

      <main className="flex-1 px-8 py-8 flex flex-col gap-8">
        {/* ── Stats strip ─────────────────────────────────────── */}
        <div className="bg-[var(--color-surface-container-low)] rounded-xl px-7 py-6 grid grid-cols-2 xl:grid-cols-4 gap-8">
          <StatItem
            value={stats.totalReservations}
            label="Reservierungen"
            sub="heute aktiv"
            accentColor="var(--color-primary)"
          />
          <StatItem
            value={stats.totalCovers}
            label="Gäste"
            sub="erwartete Personen"
            accentColor="var(--color-tertiary)"
          />
          <StatItem
            value={stats.freeTables}
            label="Freie Tische"
            sub={`von ${tables.length} gesamt`}
            accentColor="var(--color-status-confirmed)"
          />
          <StatItem
            value={stats.pending}
            label="Offene Anfragen"
            sub="warten auf Bestätigung"
            accentColor="var(--color-status-pending)"
          />
        </div>

        {/* ── Booking link ─────────────────────────────────────── */}
        {restaurant?.slug && <BookingLinkStrip slug={restaurant.slug} />}

        {/* ── Content columns ──────────────────────────────────── */}
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-10 flex-1">
          {/* Reservations */}
          <div className="xl:col-span-2 flex flex-col gap-4">
            <div className="flex items-baseline justify-between">
              <h2 className="text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--color-on-surface-variant)]">
                Heutige Reservierungen
              </h2>
              <span className="text-xs text-[var(--color-outline)]">
                {sorted.length} {sorted.length === 1 ? "Eintrag" : "Einträge"}
              </span>
            </div>

            {sorted.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-20 gap-3">
                <span className="font-display text-5xl text-[var(--color-surface-container-highest)]">
                  -
                </span>
                <p className="text-sm text-[var(--color-on-surface-variant)]">
                  Keine Reservierungen heute
                </p>
              </div>
            ) : (
              <div className="bg-[var(--color-surface-container-lowest)] rounded-lg overflow-hidden">
                {sorted.map((reservation, i) => (
                  <button
                    key={reservation.id}
                    onClick={() => openReservationDetail(reservation.id)}
                    className={cn(
                      "w-full flex items-center gap-4 px-5 py-4 hover:bg-[var(--color-surface-container-low)] transition-colors text-left",
                      i < sorted.length - 1 &&
                        "border-b border-[var(--color-surface-container-low)]",
                    )}
                  >
                    <div className="w-12 flex-shrink-0">
                      <p className="font-display text-sm font-semibold text-[var(--color-on-surface)]">
                        {reservation.time}
                      </p>
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-medium text-[var(--color-on-surface)] truncate">
                          {reservation.guest.firstName}{" "}
                          {reservation.guest.lastName}
                        </p>
                        {reservation.occasion && (
                          <Badge variant="tertiary">
                            {reservation.occasion}
                          </Badge>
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
                        <Badge variant="muted">
                          {sourceLabel[reservation.source]}
                        </Badge>
                      </div>
                    </div>

                    <StatusRibbon status={reservation.status} />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Table status */}
          <div className="flex flex-col gap-4">
            <div className="flex items-baseline justify-between">
              <h2 className="text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--color-on-surface-variant)]">
                Tischstatus
              </h2>
              <span className="text-xs text-[var(--color-outline)]">
                {tables.length} Tische
              </span>
            </div>

            <div>
              {tables.length === 0 ? (
                <p className="text-sm text-[var(--color-outline)] py-4">
                  Keine Tische konfiguriert
                </p>
              ) : (
                tables.map((table) => (
                  <div
                    key={table.id}
                    className="flex items-center justify-between py-3 px-2 rounded-md hover:bg-[var(--color-surface-container-low)] transition-colors"
                  >
                    <div className="flex items-center gap-2.5">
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
                        <p className="text-xs text-[var(--color-on-surface-variant)]">
                          {table.area}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs text-[var(--color-outline)]">
                      {table.minCapacity}–{table.maxCapacity}P
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
