"use client";

import { useEffect, useState } from "react";
import { ExternalLink, Copy, Check, Loader2 } from "lucide-react";
import { AdminHeader, QuickAddButton, QuickWalkInButton } from "@/components/admin/header";
import { StatusRibbon, StatusDot } from "@/components/ui/status-ribbon";
import { Badge } from "@/components/ui/badge";
import { useAdminStore } from "@/lib/store";
import { useRealtimeTick } from "@/lib/realtime-client";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { restaurantOrigin } from "@/lib/restaurant-url";
import { todayStr, zonedDateTime } from "@/lib/dates";

function isLate(date: string, time: string, status: string): boolean {
  if (
    status === "seated" ||
    status === "completed" ||
    status === "cancelled" ||
    status === "no_show"
  )
    return false;
  // Restaurant-local "today" (Europe/Berlin), not the UTC date.
  const today = todayStr();
  if (date !== today) return false;
  // The reservation time is restaurant wall-clock time as well.
  const hhmm = (time || "00:00").substring(0, 5);
  if (!/^\d{2}:\d{2}$/.test(hhmm)) return false;
  return zonedDateTime(date, hhmm).getTime() < Date.now();
}

function LatePill() {
  return (
    <span className="px-2 py-0.5 rounded-full bg-[var(--color-error)] text-white text-[10px] font-bold tracking-wider">
      VERSPÄTET
    </span>
  );
}

const sourceLabel: Record<string, string> = {
  online: "Online",
  phone: "Telefon",
  walkin: "Walk-in",
  google: "Google",
  api: "API",
};

function BookingLinkStrip({ slug }: { slug: string }) {
  const [copied, setCopied] = useState(false);
  const url = restaurantOrigin(slug);

  const handleCopy = () => {
    navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 sm:gap-4 px-4 sm:px-5 py-3.5 bg-[var(--color-primary)]/[0.06] rounded-lg">
      <div className="hidden sm:block w-[3px] h-7 rounded-full bg-[var(--color-primary)] flex-shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--color-primary)] opacity-80">
          Buchungslink
        </p>
        <p className="text-xs sm:text-sm font-medium text-[var(--color-on-surface)] truncate mt-0.5">
          {url}
        </p>
      </div>
      <div className="flex items-center gap-2 w-full sm:w-auto">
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
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)] text-xs font-medium transition-colors flex-shrink-0"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          Öffnen
        </a>
      </div>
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

  const [upcomingReservations, setUpcomingReservations] = useState<any[]>([]);

  useEffect(() => {
    setSelectedDate(todayStr());
  }, [setSelectedDate]);

  // Reloads when a reservation changes anywhere (realtime), or every 30 s
  // while the event stream is down.
  const realtimeTick = useRealtimeTick(["reservation"]);
  useEffect(() => {
    let cancelled = false;
    api.admin.getUpcomingReservations(10).then((data) => {
      if (!cancelled) setUpcomingReservations(data || []);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [realtimeTick]);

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
        <AdminHeader title="Dashboard" action={<div className="flex items-center gap-2"><QuickWalkInButton /><QuickAddButton /></div>} />
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex-1 flex flex-col">
        <AdminHeader title="Dashboard" action={<div className="flex items-center gap-2"><QuickWalkInButton /><QuickAddButton /></div>} />
        <div className="flex-1 flex items-center justify-center">
          <p className="text-sm text-[var(--color-error)]">{error}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col">
      <AdminHeader title="Dashboard" action={<div className="flex items-center gap-2"><QuickWalkInButton /><QuickAddButton /></div>} />

      <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 flex flex-col gap-6 sm:gap-8">
        {/* ── Stats strip ─────────────────────────────────────── */}
        <div className="bg-[var(--color-surface-container-low)] rounded-xl px-4 sm:px-7 py-5 sm:py-6 grid grid-cols-2 xl:grid-cols-4 gap-4 sm:gap-8">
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
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 sm:gap-10 flex-1">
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

                    <div className="flex flex-col items-end gap-1">
                      <StatusRibbon status={reservation.status} />
                      {isLate(reservation.date, reservation.time, reservation.status) && <LatePill />}
                    </div>
                  </button>
                ))}
              </div>
            )}

            {/* ── Upcoming reservations ──────────────────────────────── */}
            <div className="flex items-baseline justify-between mt-6">
              <h2 className="text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--color-on-surface-variant)]">
                Nächste Reservierungen
              </h2>
              <span className="text-xs text-[var(--color-outline)]">
                {upcomingReservations.length}{" "}
                {upcomingReservations.length === 1 ? "Eintrag" : "Einträge"}
              </span>
            </div>

            {upcomingReservations.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 gap-3">
                <span className="font-display text-5xl text-[var(--color-surface-container-highest)]">
                  -
                </span>
                <p className="text-sm text-[var(--color-on-surface-variant)]">
                  Keine kommenden Reservierungen
                </p>
              </div>
            ) : (
              <div className="bg-[var(--color-surface-container-lowest)] rounded-lg overflow-hidden">
                {upcomingReservations.map((reservation, i) => {
                  const d = new Date(reservation.date + "T00:00:00");
                  const dateLabel = d.toLocaleDateString("de-DE", {
                    weekday: "short",
                    day: "2-digit",
                    month: "2-digit",
                  });
                  return (
                    <button
                      key={reservation.id}
                      onClick={() => openReservationDetail(reservation.id)}
                      className={cn(
                        "w-full flex items-center gap-4 px-5 py-4 hover:bg-[var(--color-surface-container-low)] transition-colors text-left",
                        i < upcomingReservations.length - 1 &&
                          "border-b border-[var(--color-surface-container-low)]",
                      )}
                    >
                      <div className="w-24 flex-shrink-0">
                        <p className="font-display text-sm font-semibold text-[var(--color-on-surface)]">
                          {dateLabel}
                        </p>
                        <p className="text-xs text-[var(--color-on-surface-variant)]">
                          {(reservation.time || "").slice(0, 5)}
                        </p>
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-medium text-[var(--color-on-surface)] truncate">
                            {reservation.guest?.firstName}{" "}
                            {reservation.guest?.lastName}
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

                      <div className="flex flex-col items-end gap-1">
                        <StatusRibbon status={reservation.status} />
                        {isLate(reservation.date, reservation.time, reservation.status) && <LatePill />}
                      </div>
                    </button>
                  );
                })}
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
