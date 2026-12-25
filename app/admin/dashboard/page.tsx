"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ExternalLink, Copy, Check, Loader2 } from "lucide-react";
import { AdminHeader, QuickAddButton, QuickWalkInButton } from "@/components/admin/header";
import { StatusLabel, StatusDot } from "@/components/ui/status-label";
import { Button } from "@/components/ui/button";
import { More } from "@/components/ui/more";
import { useAdminStore, mapApiReservation } from "@/lib/store";
import { adminErrorMessage } from "@/lib/admin-errors";
import type { Reservation, Table } from "@/lib/types";
import { specialStatusLabel } from "@/lib/reservation-status";
import {
  SOURCE_LABELS,
  germanDate,
  germanDayMonth,
  guestName,
  personsLabel,
  tableNames,
  tableWords,
} from "@/components/admin/reservation-format";
import { useRealtimeTick } from "@/lib/realtime-client";
import { api } from "@/lib/api";
import { cn, formatDate } from "@/lib/utils";
import { restaurantOrigin } from "@/lib/restaurant-url";
import { addDaysStr, todayAsLocalDate, todayStr, zonedDateTime } from "@/lib/dates";
import { overtimeMinutes, seatedNow } from "@/lib/seated-now";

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

/** One reservation in the dashboard lists: time, who, what, status. */
function ReservationRow({
  reservation,
  when,
  whenWidth,
  tables,
  now,
  onOpen,
}: {
  reservation: Reservation;
  when: React.ReactNode;
  whenWidth: string;
  tables: Table[];
  /** The clock the hints follow; a party of yesterday evening can still be seated. */
  now: Date;
  onOpen: (id: string) => void;
}) {
  const table = tableNames(reservation, tables);
  const late = isLate(reservation.date, reservation.time, reservation.status);
  const over = overtimeMinutes(reservation, now);
  return (
    <button
      type="button"
      onClick={() => onOpen(reservation.id)}
      className="w-full flex items-start gap-3 sm:gap-4 px-4 py-4 hover:bg-[var(--color-surface-container-low)] transition-colors text-left"
    >
      <div className={cn(whenWidth, "flex-shrink-0")}>{when}</div>

      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-[var(--color-on-surface)] truncate">
          {guestName(reservation)}
          {reservation.occasion && (
            <span className="font-normal text-[var(--color-on-surface-variant)]">, {reservation.occasion}</span>
          )}
        </p>
        <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
          <span className="whitespace-nowrap">{personsLabel(reservation.partySize)}</span>
          {", "}
          <span className="whitespace-nowrap">{table ? tableWords(table) : "kein Tisch"}</span>
          {", "}
          <span className="whitespace-nowrap">{SOURCE_LABELS[reservation.source] ?? reservation.source}</span>
        </p>
        {late && (
          <p className="text-xs font-semibold text-[var(--color-error)] mt-0.5">Verspätet</p>
        )}
        {over > 0 && (
          <p className="text-xs font-semibold text-[var(--color-error)] mt-0.5">
            {over} Min. über der geplanten Zeit
          </p>
        )}
      </div>

      <StatusLabel
        status={reservation.status}
        label={specialStatusLabel(reservation)}
        className="flex-shrink-0"
      />
    </button>
  );
}

function BookingLinkStrip({ slug }: { slug: string }) {
  const [copied, setCopied] = useState(false);
  const url = restaurantOrigin(slug);

  const handleCopy = () => {
    navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="flex flex-col sm:flex-row items-start sm:items-center gap-x-6 gap-y-3">
      <div className="min-w-0 max-w-full">
        <p className="text-xs text-[var(--color-on-surface-variant)]">
          Buchungslink
        </p>
        <p className="text-sm font-medium text-[var(--color-on-surface)] truncate mt-0.5">
          {url}
        </p>
      </div>
      <div className="flex items-center gap-2 w-full sm:w-auto">
        <button
          onClick={handleCopy}
          className="flex items-center gap-1.5 px-3 py-1.5 pointer-coarse:min-h-11 rounded-md bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)] text-xs font-medium transition-colors cursor-pointer flex-shrink-0"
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
          className="flex items-center gap-1.5 px-3 py-1.5 pointer-coarse:min-h-11 rounded-md bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)] text-xs font-medium transition-colors flex-shrink-0"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          Öffnen
        </a>
      </div>
    </div>
  );
}

const TABLE_STATUS_LABELS: Record<Table["status"], string> = {
  free: "Frei",
  reserved: "Reserviert",
  occupied: "Besetzt",
  maintenance: "Gesperrt",
};

interface StatItemProps {
  /** null: not known (still loading, or the request failed). Never shown as 0. */
  value: number | null;
  label: string;
  sub: string;
  /** Where the figure leads: the list it counts. */
  href?: string;
}

function StatItem({ value, label, sub, href }: StatItemProps) {
  if (href) {
    return (
      <Link
        href={href}
        className="block rounded-md -m-2 p-2 hover:bg-[var(--color-surface-container-low)] transition-colors"
      >
        <StatItem value={value} label={label} sub={sub} />
      </Link>
    );
  }
  return (
    <div>
      <p className="font-display text-[2rem] font-semibold leading-none text-[var(--color-on-surface)]">
        {value ?? <span aria-label="nicht bekannt">–</span>}
      </p>
      <p className="text-sm font-medium text-[var(--color-on-surface)] mt-2">{label}</p>
      <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">{sub}</p>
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
    reservationsError,
    reservationsLoaded,
    stillSeated,
    refetchReservations,
    openRequests,
    openRequestsError,
    setSelectedDate,
    restaurant,
  } = useAdminStore();

  // null: not answered yet (an empty list would read as "nothing coming up").
  const [upcomingReservations, setUpcomingReservations] = useState<Reservation[] | null>(null);
  const [upcomingError, setUpcomingError] = useState<string | null>(null);
  const [upcomingRun, setUpcomingRun] = useState(0);
  const [upcomingRetrying, setUpcomingRetrying] = useState(false);

  // "Verspätet" and the overtime hint follow the clock: look again every minute.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    setSelectedDate(todayStr());
  }, [setSelectedDate]);

  // Reloads when a reservation changes anywhere (realtime), or every 30 s
  // while the event stream is down.
  const realtimeTick = useRealtimeTick(["reservation"]);
  useEffect(() => {
    let cancelled = false;
    api.admin.getUpcomingReservations(10).then((data) => {
      if (cancelled) return;
      setUpcomingReservations((data || []).map((r) => mapApiReservation(r)));
      setUpcomingError(null);
    }).catch((err) => {
      if (cancelled) return;
      // No list stays "not answered": an empty one would read as "0 Einträge".
      setUpcomingError(adminErrorMessage(err, "Die kommenden Reservierungen konnten nicht geladen werden."));
    }).finally(() => {
      if (!cancelled) setUpcomingRetrying(false);
    });
    return () => { cancelled = true; };
  }, [realtimeTick, upcomingRun]);

  const active = reservations.filter(
    (r) => r.status !== "cancelled" && r.status !== "no_show",
  );

  const stats = {
    totalReservations: active.length,
    totalCovers: active.reduce((s, r) => s + r.partySize, 0),
    freeTables: tables.filter((t) => t.status === "free").length,
  };
  // Every open request from today on: the number the bell shows.
  const openToday = openRequests?.filter((r) => r.date === todayStr()).length ?? 0;
  const openLater = (openRequests?.length ?? 0) - openToday;
  const openSub = !openRequests
    ? openRequestsError
      ? "nicht geladen"
      : "wird geladen…"
    : openRequests.length === 0
      ? "nichts zu tun"
      : openLater === 0
        ? "für heute, warten auf Bestätigung"
        : `${openToday} für heute, ${openLater} für später`;

  // The parties still at their tables from the evening before are here too: a
  // service that runs past midnight has not ended because the date changed.
  const byTime = [...reservations].sort((a, b) => a.time.localeCompare(b.time));
  const isDone = (r: Reservation) => ["completed", "cancelled", "no_show"].includes(r.status);
  const done = byTime.filter(isDone);
  // Who is still to come, then who sits at a table.
  const current = [
    ...byTime.filter((r) => !isDone(r) && r.status !== "seated"),
    ...seatedNow(stillSeated, now),
    ...byTime.filter((r) => r.status === "seated"),
  ];
  const yesterday = addDaysStr(todayStr(), -1);

  const todayRow = (reservation: Reservation) => (
    <li key={reservation.id} className="border-b border-[var(--color-surface-container-low)] last:border-0">
      <ReservationRow
        reservation={reservation}
        when={
          <>
            <span className="block font-display text-sm font-semibold text-[var(--color-on-surface)]">{reservation.time}</span>
            {reservation.date < todayStr() && (
              <span className="block text-xs text-[var(--color-on-surface-variant)]">
                {reservation.date === yesterday ? "gestern" : germanDayMonth(reservation.date)}
              </span>
            )}
          </>
        }
        whenWidth="w-12"
        tables={tables}
        now={now}
        onOpen={openReservationDetail}
      />
    </li>
  );

  // A day whose list did not arrive is not a day with 0 reservations: the
  // figures say so instead of counting an empty list.
  const dayKnown = reservationsLoaded && !reservationsError;
  const dayUnknown = reservationsError ? "nicht geladen" : "wird geladen…";

  if (loading && reservations.length === 0 && !reservationsLoaded && !reservationsError) {
    return (
      <div className="flex-1 flex flex-col">
        <AdminHeader title="Übersicht" subtitle={formatDate(todayAsLocalDate())} shortSubtitle={germanDate(todayStr())} action={<div className="flex items-center gap-2"><QuickWalkInButton /><QuickAddButton /></div>} />
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex-1 flex flex-col">
        <AdminHeader title="Übersicht" subtitle={formatDate(todayAsLocalDate())} shortSubtitle={germanDate(todayStr())} action={<div className="flex items-center gap-2"><QuickWalkInButton /><QuickAddButton /></div>} />
        <div role="alert" className="flex-1 flex flex-col items-center justify-center gap-4 px-6 text-center">
          <p className="text-sm text-[var(--color-on-surface)] max-w-sm">{error}</p>
          <Button variant="secondary" className="h-11" onClick={() => window.location.reload()}>
            Seite neu laden
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col">
      <AdminHeader title="Übersicht" subtitle={formatDate(todayAsLocalDate())} shortSubtitle={germanDate(todayStr())} action={<div className="flex items-center gap-2"><QuickWalkInButton /><QuickAddButton /></div>} />

      <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 flex flex-col gap-6 sm:gap-8">
        {/* ── Stats strip ─────────────────────────────────────── */}
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-6 sm:gap-8">
          <StatItem
            value={dayKnown ? stats.totalReservations : null}
            label="Reservierungen"
            sub={dayKnown ? "heute aktiv" : dayUnknown}
          />
          <StatItem
            value={dayKnown ? stats.totalCovers : null}
            label="Gäste"
            sub={dayKnown ? "erwartete Personen" : dayUnknown}
          />
          <StatItem
            value={stats.freeTables}
            label="Freie Tische"
            sub={`von ${tables.length} gesamt`}
          />
          <StatItem
            value={openRequests ? openRequests.length : null}
            label="Offene Anfragen"
            sub={openSub}
            href="/admin/reservations?filter=requests"
          />
        </div>

        {/* ── Booking link ─────────────────────────────────────── */}
        {restaurant?.slug && <BookingLinkStrip slug={restaurant.slug} />}

        {/* ── Content columns ──────────────────────────────────── */}
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 sm:gap-10 flex-1">
          {/* Reservations */}
          <div className="xl:col-span-2 flex flex-col gap-4 min-w-0">
            <div className="flex items-baseline justify-between">
              <h2 className="text-sm font-semibold text-[var(--color-on-surface)]">
                Heutige Reservierungen
              </h2>
              {!reservationsError && (
                <span className="text-xs text-[var(--color-outline)]">
                  {current.length} {current.length === 1 ? "Eintrag" : "Einträge"}
                </span>
              )}
            </div>

            {reservationsError ? (
              <div role="alert" className="flex flex-col items-center justify-center py-12 px-4 gap-4 text-center">
                <p className="text-sm text-[var(--color-on-surface)] max-w-sm">{reservationsError}</p>
                <Button variant="secondary" className="h-11" onClick={() => void refetchReservations()}>
                  Erneut versuchen
                </Button>
              </div>
            ) : !reservationsLoaded ? (
              <div className="flex items-center justify-center py-16 gap-3 text-sm text-[var(--color-on-surface-variant)]">
                <Loader2 className="w-4 h-4 animate-spin" />
                Reservierungen werden geladen…
              </div>
            ) : (
              <>
                {current.length === 0 ? (
                  <p className="text-sm text-[var(--color-on-surface-variant)] py-12 text-center">
                    {done.length === 0 ? "Für heute gibt es keine Reservierungen." : "Heute kommt niemand mehr."}
                  </p>
                ) : (
                  <ul className="-mx-4">{current.map(todayRow)}</ul>
                )}
                {done.length > 0 && (
                  <More label={`Erledigt (${done.length})`}>
                    <ul className="-mx-4">{done.map(todayRow)}</ul>
                  </More>
                )}
              </>
            )}

            {/* ── Upcoming reservations ──────────────────────────────── */}
            <div className="flex items-baseline justify-between mt-6">
              <h2 className="text-sm font-semibold text-[var(--color-on-surface)]">
                Nächste Reservierungen
              </h2>
              {upcomingReservations !== null && (
                <span className="text-xs text-[var(--color-outline)]">
                  {upcomingReservations.length}{" "}
                  {upcomingReservations.length === 1 ? "Eintrag" : "Einträge"}
                </span>
              )}
            </div>

            {upcomingReservations === null && upcomingError ? (
              // Only while there is no list at all: a failed refresh keeps
              // the list that is on screen.
              <div role="alert" className="flex flex-col items-center justify-center py-8 px-4 gap-4 text-center">
                <p className="text-sm text-[var(--color-on-surface)] max-w-sm">{upcomingError}</p>
                <Button
                  variant="secondary"
                  className="h-11"
                  disabled={upcomingRetrying}
                  onClick={() => {
                    setUpcomingRetrying(true);
                    setUpcomingRun((n) => n + 1);
                  }}
                >
                  {upcomingRetrying ? "Lädt…" : "Erneut versuchen"}
                </Button>
              </div>
            ) : upcomingReservations === null ? (
              <div className="flex items-center justify-center py-10 gap-3 text-sm text-[var(--color-on-surface-variant)]">
                <Loader2 className="w-4 h-4 animate-spin" />
                Wird geladen…
              </div>
            ) : upcomingReservations.length === 0 ? (
              <p className="text-sm text-[var(--color-on-surface-variant)] py-10 text-center">
                Keine kommenden Reservierungen.
              </p>
            ) : (
              <ul className="-mx-4">
                {upcomingReservations.map((reservation) => (
                  <li key={reservation.id} className="border-b border-[var(--color-surface-container-low)] last:border-0">
                    <ReservationRow
                      reservation={reservation}
                      when={
                        <>
                          <span className="block font-display text-sm font-semibold text-[var(--color-on-surface)]">
                            {germanDate(reservation.date).slice(0, 11)}
                          </span>
                          <span className="block text-xs text-[var(--color-on-surface-variant)]">
                            {reservation.time} Uhr
                          </span>
                        </>
                      }
                      whenWidth="w-[4.75rem]"
                      tables={tables}
                      now={now}
                      onOpen={openReservationDetail}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Table status */}
          <div className="flex flex-col gap-4">
            <div className="flex items-baseline justify-between">
              <h2 className="text-sm font-semibold text-[var(--color-on-surface)]">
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
                    className="flex items-center justify-between py-3"
                  >
                    <div className="flex items-center gap-2.5">
                      <StatusDot
                        status={
                          table.status === "occupied"
                            ? "seated"
                            : table.status === "reserved"
                              ? "pending"
                              : table.status === "maintenance"
                                ? "no_show"
                                : "confirmed"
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
                    <span className="text-xs text-[var(--color-on-surface-variant)] text-right">
                      {TABLE_STATUS_LABELS[table.status]}
                      <span className="block text-[var(--color-outline)]">
                        {table.minCapacity}–{table.maxCapacity} Pers.
                      </span>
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
