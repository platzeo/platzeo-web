"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { api } from "@/lib/api";
import { localDateStr, cn } from "@/lib/utils";
import { minuteOfDayInTz, todayAsLocalDate, todayStr as restaurantToday } from "@/lib/dates";
import { useAdminStore } from "@/lib/store";
import { useRealtimeTick } from "@/lib/realtime-client";
import type { ReservationStatus } from "@/lib/types";

/* ── Types ────────────────────────────────────────────────────────── */

interface DayReservation {
  id: string;
  date: string;
  time: string;
  partySize: number;
  durationMinutes: number;
  status: ReservationStatus;
  guest: { firstName: string; lastName: string } | null;
  table: { name: string } | null;
}

interface Shift {
  dayOfWeek: number;
  name: string;
  startTime: string;
  endTime: string;
  isActive: boolean;
}

/* ── Helpers ──────────────────────────────────────────────────────── */

const DAY_LABELS_LONG = [
  "Montag",
  "Dienstag",
  "Mittwoch",
  "Donnerstag",
  "Freitag",
  "Samstag",
  "Sonntag",
];

function addDays(d: Date, n: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}

function timeToMinutes(t: string): number {
  const parts = t.split(":");
  return (parseInt(parts[0]) || 0) * 60 + (parseInt(parts[1]) || 0);
}

function minutesToLabel(m: number): string {
  const h = Math.floor(m / 60);
  return `${h % 24} Uhr`;
}

const statusColor: Record<ReservationStatus, string> = {
  pending: "var(--color-status-pending)",
  confirmed: "var(--color-status-confirmed)",
  seated: "var(--color-status-seated)",
  completed: "var(--color-status-completed)",
  cancelled: "var(--color-status-cancelled)",
  no_show: "var(--color-status-no-show)",
};

const statusBg: Record<ReservationStatus, string> = {
  pending: "#fff8e1",
  confirmed: "#e8f5e9",
  seated: "#e3f2fd",
  completed: "var(--color-surface-container-low)",
  cancelled: "var(--color-surface-container-low)",
  no_show: "#fde8e8",
};

/* ── Overlap layout algorithm ─────────────────────────────────────── */

interface LayoutedEvent {
  event: DayReservation;
  col: number;
  totalCols: number;
}

function layoutEvents(events: DayReservation[]): LayoutedEvent[] {
  if (events.length === 0) return [];

  const sorted = [...events].sort((a, b) => {
    const diff = timeToMinutes(a.time) - timeToMinutes(b.time);
    if (diff !== 0) return diff;
    return (b.durationMinutes || 90) - (a.durationMinutes || 90);
  });

  const endTime = (r: DayReservation) =>
    timeToMinutes(r.time) + (r.durationMinutes || 90);

  const columns: { event: DayReservation; end: number }[][] = [];
  const eventCol = new Map<string, number>();

  for (const ev of sorted) {
    const evStart = timeToMinutes(ev.time);
    let placed = false;
    for (let c = 0; c < columns.length; c++) {
      const col = columns[c];
      const lastInCol = col[col.length - 1];
      if (lastInCol.end <= evStart) {
        col.push({ event: ev, end: endTime(ev) });
        eventCol.set(ev.id, c);
        placed = true;
        break;
      }
    }
    if (!placed) {
      columns.push([{ event: ev, end: endTime(ev) }]);
      eventCol.set(ev.id, columns.length - 1);
    }
  }

  function overlaps(a: DayReservation, b: DayReservation): boolean {
    const aStart = timeToMinutes(a.time);
    const aEnd = endTime(a);
    const bStart = timeToMinutes(b.time);
    const bEnd = endTime(b);
    return aStart < bEnd && bStart < aEnd;
  }

  const result: LayoutedEvent[] = [];
  const visited = new Set<string>();
  for (const ev of sorted) {
    if (visited.has(ev.id)) continue;
    const cluster: DayReservation[] = [];
    const queue = [ev];
    visited.add(ev.id);
    while (queue.length > 0) {
      const curr = queue.shift()!;
      cluster.push(curr);
      for (const other of sorted) {
        if (visited.has(other.id)) continue;
        if (overlaps(curr, other)) {
          visited.add(other.id);
          queue.push(other);
        }
      }
    }
    let maxCol = 0;
    for (const c of cluster) {
      maxCol = Math.max(maxCol, eventCol.get(c.id)! + 1);
    }
    for (const c of cluster) {
      result.push({ event: c, col: eventCol.get(c.id)!, totalCols: maxCol });
    }
  }

  return result;
}

/* ── Component ────────────────────────────────────────────────────── */

interface DayCalendarProps {
  date: Date;
  onDateChange: (d: Date) => void;
}

export function DayCalendar({ date, onDateChange }: DayCalendarProps) {
  const { openReservationDetail } = useAdminStore();
  const [reservations, setReservations] = useState<DayReservation[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [loading, setLoading] = useState(true);

  const dateStr = localDateStr(date);
  // Today and the time line follow the restaurant's clock, not the browser's.
  const todayStr = restaurantToday();

  // Changes made elsewhere (another browser, the staff app, a guest) arrive
  // as realtime events; the view then reloads without the loading state.
  const realtimeTick = useRealtimeTick(["reservation"]);
  const shownRange = useRef("");
  useEffect(() => {
    let cancelled = false;
    if (shownRange.current !== `${dateStr}|${dateStr}`) {
      shownRange.current = `${dateStr}|${dateStr}`;
      setLoading(true);
    }
    api.admin
      .getWeekReservations(dateStr, dateStr)
      .then((data) => {
        if (cancelled) return;
        setReservations(data.reservations || []);
        setShifts(data.shifts || []);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [dateStr, realtimeTick]);

  function prevDay() {
    onDateChange(addDays(date, -1));
  }
  function nextDay() {
    onDateChange(addDays(date, 1));
  }
  function goToday() {
    onDateChange(todayAsLocalDate());
  }

  const dayOfWeek = (date.getDay() + 6) % 7; // Mon=0
  const isToday = dateStr === todayStr;

  const { startHour, endHour } = useMemo(() => {
    const activeShifts = shifts.filter((s) => s.isActive);
    if (activeShifts.length === 0) return { startHour: 8, endHour: 22 };
    let min = 24 * 60;
    let max = 0;
    for (const s of activeShifts) {
      min = Math.min(min, timeToMinutes(s.startTime));
      max = Math.max(max, timeToMinutes(s.endTime));
    }
    return {
      startHour: Math.max(0, Math.floor(min / 60) - 1),
      endHour: Math.ceil(max / 60) + 1,
    };
  }, [shifts]);

  const totalMinutes = (endHour - startHour) * 60;
  const hourSlots = Array.from(
    { length: endHour - startHour },
    (_, i) => startHour + i,
  );

  const dayRes = useMemo(() => {
    return reservations.filter(
      (r) => r.date === dateStr && r.status !== "cancelled" && r.status !== "no_show",
    );
  }, [reservations, dateStr]);

  const dayShifts = useMemo(() => {
    return shifts.filter((s) => s.isActive && s.dayOfWeek === dayOfWeek);
  }, [shifts, dayOfWeek]);

  const dayLabel = useMemo(() => {
    const fmt = new Intl.DateTimeFormat("de-DE", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
    return fmt.format(date);
  }, [date]);

  return (
    <div className="flex flex-col h-full">
      {/* ── Navigation bar ──────────────────────────────────────── */}
      <div className="flex items-center justify-between px-2 py-3 flex-shrink-0">
        <div className="flex items-center gap-2">
          <button
            onClick={prevDay}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            onClick={nextDay}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <span className="font-display text-sm font-semibold text-[var(--color-on-surface)] capitalize ml-2">
            {dayLabel}
          </span>
        </div>
        <button
          onClick={goToday}
          className="px-3 h-7 rounded-full text-xs font-bold uppercase tracking-[0.04em] bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)] transition-colors"
        >
          Heute
        </button>
      </div>

      {/* ── Calendar grid ───────────────────────────────────────── */}
      <div
        className="flex-1 overflow-auto rounded-lg bg-[var(--color-surface-container-lowest)]"
        style={{ boxShadow: "var(--shadow-ambient)" }}
      >
        {loading ? (
          <div className="flex items-center justify-center h-64">
            <Loader2 className="w-5 h-5 animate-spin text-[var(--color-outline)]" />
          </div>
        ) : (
          <div>
            {/* ── Day header ───────────────────────────────────── */}
            <div className="grid grid-cols-[60px_1fr] border-b border-[var(--color-surface-container)] sticky top-0 bg-[var(--color-surface-container-lowest)] z-10">
              <div className="border-r border-[var(--color-surface-container)]" />
              <div className="text-center py-3">
                <p
                  className={cn(
                    "text-[10px] font-bold uppercase tracking-[0.06em]",
                    isToday
                      ? "text-[var(--color-primary)]"
                      : "text-[var(--color-on-surface-variant)]",
                  )}
                >
                  {DAY_LABELS_LONG[dayOfWeek]}
                </p>
                <p
                  className={cn(
                    "font-display text-lg font-semibold leading-tight mt-0.5",
                    isToday
                      ? "text-[var(--color-primary)]"
                      : "text-[var(--color-on-surface)]",
                  )}
                >
                  {date.getDate()}
                </p>
                {dayShifts.length === 0 && (
                  <p className="text-[9px] text-[var(--color-outline)] italic mt-0.5">
                    Geschlossen
                  </p>
                )}
              </div>
            </div>

            {/* ── Time grid ─────────────────────────────────────── */}
            <div
              className="grid grid-cols-[60px_1fr] relative"
              style={{ height: `${totalMinutes * 0.8}px` }}
            >
              {/* Time labels column */}
              <div className="relative border-r border-[var(--color-surface-container)]">
                {hourSlots.map((h) => (
                  <div
                    key={h}
                    className="absolute w-full text-right pr-2 text-[10px] font-medium text-[var(--color-on-surface-variant)] -translate-y-1/2"
                    style={{ top: `${(h - startHour) * 60 * 0.8}px` }}
                  >
                    {minutesToLabel(h * 60)}
                  </div>
                ))}
              </div>

              {/* Day column */}
              <div
                className={cn(
                  "relative",
                  isToday && "bg-[var(--color-primary)]/[0.03]",
                )}
              >
                {/* Hour grid lines */}
                {hourSlots.map((h) => (
                  <div
                    key={h}
                    className="absolute w-full border-t border-[var(--color-surface-container-low)]"
                    style={{ top: `${(h - startHour) * 60 * 0.8}px` }}
                  />
                ))}

                {/* Opening hours background */}
                {dayShifts.map((shift, si) => {
                  const sMin = timeToMinutes(shift.startTime);
                  const eMin = timeToMinutes(shift.endTime);
                  const top = (sMin - startHour * 60) * 0.8;
                  const height = (eMin - sMin) * 0.8;
                  return (
                    <div
                      key={si}
                      className="absolute left-0 right-0 rounded-sm"
                      style={{
                        top: `${top}px`,
                        height: `${height}px`,
                        backgroundColor: "var(--color-primary)",
                        opacity: 0.04,
                      }}
                    >
                      <span className="absolute top-1 left-1.5 text-[9px] font-bold uppercase tracking-wider text-[var(--color-primary)] opacity-60">
                        {shift.name}
                      </span>
                    </div>
                  );
                })}

                {/* Current time indicator */}
                {isToday &&
                  (() => {
                    const nowMin = minuteOfDayInTz(new Date());
                    if (nowMin < startHour * 60 || nowMin > endHour * 60)
                      return null;
                    const top = (nowMin - startHour * 60) * 0.8;
                    return (
                      <div
                        className="absolute left-0 right-0 z-20 pointer-events-none"
                        style={{ top: `${top}px` }}
                      >
                        <div className="flex items-center">
                          <div className="w-2 h-2 rounded-full bg-[var(--color-error)] -ml-1 flex-shrink-0" />
                          <div className="flex-1 h-[2px] bg-[var(--color-error)]" />
                        </div>
                      </div>
                    );
                  })()}

                {/* Reservation blocks */}
                {layoutEvents(dayRes).map(({ event: r, col, totalCols }) => {
                  const rMin = timeToMinutes(r.time);
                  const dur = r.durationMinutes || 90;
                  const top = (rMin - startHour * 60) * 0.8;
                  const height = Math.max(dur * 0.8, 24);
                  const guestName = r.guest
                    ? `${r.guest.firstName} ${r.guest.lastName}`
                    : "Gast";

                  const leftPct = (col / totalCols) * 100;
                  const widthPct = (1 / totalCols) * 100;

                  return (
                    <button
                      key={r.id}
                      onClick={() => openReservationDetail(r.id)}
                      className="absolute rounded-md overflow-hidden text-left transition-shadow hover:shadow-md cursor-pointer z-10"
                      style={{
                        top: `${top}px`,
                        height: `${height}px`,
                        left: `calc(${leftPct}% + 2px)`,
                        width: `calc(${widthPct}% - 4px)`,
                        borderLeft: `3px solid ${statusColor[r.status]}`,
                        backgroundColor: statusBg[r.status],
                      }}
                    >
                      <div className="px-2 py-1.5 h-full flex flex-col">
                        <p
                          className="text-xs font-bold"
                          style={{ color: statusColor[r.status] }}
                        >
                          {(r.time || "").slice(0, 5)}
                        </p>
                        <p className="text-sm font-medium text-[var(--color-on-surface)] truncate leading-tight">
                          {guestName}
                        </p>
                        {height > 40 && (
                          <p className="text-xs text-[var(--color-on-surface-variant)] truncate mt-0.5">
                            {r.partySize} Personen
                            {r.table ? ` · ${r.table.name}` : ""}
                          </p>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
