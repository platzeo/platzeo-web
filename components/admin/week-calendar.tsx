"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { api } from "@/lib/api";
import { localDateStr, cn } from "@/lib/utils";
import { isoWeekStr, minuteOfDayInTz, todayAsLocalDate, todayStr as restaurantToday } from "@/lib/dates";
import { useAdminStore } from "@/lib/store";
import { useRealtimeTick } from "@/lib/realtime-client";
import type { ReservationStatus } from "@/lib/types";

/* ── Types ────────────────────────────────────────────────────────── */

interface WeekReservation {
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
  dayOfWeek: number; // 0=Monday … 6=Sunday
  name: string;
  startTime: string; // "HH:MM:SS"
  endTime: string;
  isActive: boolean;
}

/* ── Helpers ──────────────────────────────────────────────────────── */

const DAY_LABELS_SHORT = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const DAY_LABELS_LONG = [
  "Montag",
  "Dienstag",
  "Mittwoch",
  "Donnerstag",
  "Freitag",
  "Samstag",
  "Sonntag",
];

function getMonday(d: Date): Date {
  const date = new Date(d);
  const day = date.getDay();
  const diff = date.getDate() - day + (day === 0 ? -6 : 1);
  date.setDate(diff);
  date.setHours(0, 0, 0, 0);
  return date;
}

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
  event: WeekReservation;
  col: number;
  totalCols: number;
}

function layoutEvents(events: WeekReservation[]): LayoutedEvent[] {
  if (events.length === 0) return [];

  // Sort by start time, then by duration (longer first)
  const sorted = [...events].sort((a, b) => {
    const diff = timeToMinutes(a.time) - timeToMinutes(b.time);
    if (diff !== 0) return diff;
    return (b.durationMinutes || 90) - (a.durationMinutes || 90);
  });

  // Build overlap groups: connected components of overlapping events
  const endTime = (r: WeekReservation) =>
    timeToMinutes(r.time) + (r.durationMinutes || 90);

  // Assign columns using a greedy algorithm
  const columns: { event: WeekReservation; end: number }[][] = [];
  const eventCol = new Map<string, number>();

  for (const ev of sorted) {
    const evStart = timeToMinutes(ev.time);
    // Find the first column where this event doesn't overlap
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

  // Now determine the actual number of concurrent columns for each event's
  // overlap cluster. We walk through events and find connected groups.
  const result: LayoutedEvent[] = [];

  // Build adjacency: two events overlap if their time ranges intersect
  function overlaps(a: WeekReservation, b: WeekReservation): boolean {
    const aStart = timeToMinutes(a.time);
    const aEnd = endTime(a);
    const bStart = timeToMinutes(b.time);
    const bEnd = endTime(b);
    return aStart < bEnd && bStart < aEnd;
  }

  // Find connected components of overlapping events
  const visited = new Set<string>();
  for (const ev of sorted) {
    if (visited.has(ev.id)) continue;
    // BFS to find the full cluster
    const cluster: WeekReservation[] = [];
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
    // The number of columns for this cluster = max column index + 1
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

interface WeekCalendarProps {
  date?: Date;
  onDateChange?: (d: Date) => void;
}

export function WeekCalendar({ date, onDateChange }: WeekCalendarProps = {}) {
  const { openReservationDetail } = useAdminStore();
  const [internalWeekStart, setInternalWeekStart] = useState(() => getMonday(todayAsLocalDate()));

  const weekStart = date ? getMonday(date) : internalWeekStart;
  const setWeekStart = onDateChange
    ? (fn: (d: Date) => Date) => onDateChange(fn(weekStart))
    : (fn: (d: Date) => Date) => setInternalWeekStart(fn);
  const [reservations, setReservations] = useState<WeekReservation[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [loading, setLoading] = useState(true);

  const weekDates = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)),
    [weekStart],
  );

  const from = localDateStr(weekDates[0]);
  const to = localDateStr(weekDates[6]);

  // Changes made elsewhere (another browser, the staff app, a guest) arrive
  // as realtime events; the view then reloads without the loading state.
  const realtimeTick = useRealtimeTick(["reservation"]);
  const shownRange = useRef("");
  useEffect(() => {
    let cancelled = false;
    if (shownRange.current !== `${from}|${to}`) {
      shownRange.current = `${from}|${to}`;
      setLoading(true);
    }
    api.admin
      .getWeekReservations(from, to)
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
  }, [from, to, realtimeTick]);

  function prevWeek() {
    setWeekStart((d) => addDays(d, -7));
  }
  function nextWeek() {
    setWeekStart((d) => addDays(d, 7));
  }
  function goToday() {
    if (onDateChange) {
      onDateChange(todayAsLocalDate());
    } else {
      setInternalWeekStart(getMonday(todayAsLocalDate()));
    }
  }

  // Determine the visible time range from shifts (or default 8-22)
  const { startHour, endHour } = useMemo(() => {
    const activeShifts = shifts.filter((s) => s.isActive);
    if (activeShifts.length === 0) return { startHour: 8, endHour: 22 };
    let min = 24 * 60;
    let max = 0;
    for (const s of activeShifts) {
      min = Math.min(min, timeToMinutes(s.startTime));
      max = Math.max(max, timeToMinutes(s.endTime));
    }
    // Add 1h padding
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

  // Group reservations by date
  const resByDate = useMemo(() => {
    const map = new Map<string, WeekReservation[]>();
    for (const r of reservations) {
      if (r.status === "cancelled" || r.status === "no_show") continue;
      const arr = map.get(r.date) || [];
      arr.push(r);
      map.set(r.date, arr);
    }
    return map;
  }, [reservations]);

  // Group shifts by day of week
  const shiftsByDay = useMemo(() => {
    const map = new Map<number, Shift[]>();
    for (const s of shifts) {
      if (!s.isActive) continue;
      const arr = map.get(s.dayOfWeek) || [];
      arr.push(s);
      map.set(s.dayOfWeek, arr);
    }
    return map;
  }, [shifts]);

  // Today and the time line follow the restaurant's clock, not the browser's.
  const todayStr = restaurantToday();

  // Week/month label
  const weekLabel = useMemo(() => {
    const d = weekDates[0];
    const monthName = new Intl.DateTimeFormat("de-DE", { month: "long" }).format(d);
    const year = d.getFullYear();
    // ISO week number of the Monday shown. The old formula was one week low
    // in every year whose 4 January is a Sunday (2026) and wrong around New Year.
    const weekNum = isoWeekStr(localDateStr(d)).week;
    return `${monthName} ${year} - KW ${weekNum}`;
  }, [weekDates]);

  return (
    <div className="flex flex-col h-full">
      {/* ── Navigation bar ──────────────────────────────────────── */}
      <div className="flex items-center justify-between px-2 py-3 flex-shrink-0">
        <div className="flex items-center gap-2">
          <button
            onClick={prevWeek}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            onClick={nextWeek}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <span className="font-display text-sm font-semibold text-[var(--color-on-surface)] capitalize ml-2">
            {weekLabel}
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
      <div className="flex-1 overflow-auto rounded-lg bg-[var(--color-surface-container-lowest)]" style={{ boxShadow: "var(--shadow-ambient)" }}>
        {loading ? (
          <div className="flex items-center justify-center h-64">
            <Loader2 className="w-5 h-5 animate-spin text-[var(--color-outline)]" />
          </div>
        ) : (
          <div className="min-w-[800px]">
            {/* ── Day headers ───────────────────────────────────── */}
            <div className="grid grid-cols-[60px_repeat(7,1fr)] border-b border-[var(--color-surface-container)] sticky top-0 bg-[var(--color-surface-container-lowest)] z-10">
              <div className="border-r border-[var(--color-surface-container)]" />
              {weekDates.map((d, i) => {
                const dateStr = localDateStr(d);
                const isToday = dateStr === todayStr;
                const dayOfWeek = (d.getDay() + 6) % 7; // Mon=0
                const isClosed = !shiftsByDay.has(dayOfWeek);
                return (
                  <div
                    key={i}
                    className={cn(
                      "text-center py-3 border-r border-[var(--color-surface-container)] last:border-r-0",
                      isClosed && "opacity-50",
                    )}
                  >
                    <p
                      className={cn(
                        "text-[10px] font-bold uppercase tracking-[0.06em]",
                        isToday
                          ? "text-[var(--color-primary)]"
                          : "text-[var(--color-on-surface-variant)]",
                      )}
                    >
                      {DAY_LABELS_SHORT[i]}
                    </p>
                    <p
                      className={cn(
                        "font-display text-lg font-semibold leading-tight mt-0.5",
                        isToday
                          ? "text-[var(--color-primary)]"
                          : "text-[var(--color-on-surface)]",
                      )}
                    >
                      {d.getDate()}
                    </p>
                    {isClosed && (
                      <p className="text-[9px] text-[var(--color-outline)] italic mt-0.5">
                        Geschlossen
                      </p>
                    )}
                  </div>
                );
              })}
            </div>

            {/* ── Time grid ─────────────────────────────────────── */}
            <div
              className="grid grid-cols-[60px_repeat(7,1fr)] relative"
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

              {/* Day columns */}
              {weekDates.map((d, dayIdx) => {
                const dateStr = localDateStr(d);
                const dayOfWeek = (d.getDay() + 6) % 7;
                const dayShifts = shiftsByDay.get(dayOfWeek) || [];
                const dayRes = resByDate.get(dateStr) || [];
                const isToday = dateStr === todayStr;

                return (
                  <div
                    key={dayIdx}
                    className={cn(
                      "relative border-r border-[var(--color-surface-container)] last:border-r-0",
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
                    {isToday && (() => {
                      const nowMin = minuteOfDayInTz(new Date());
                      if (nowMin < startHour * 60 || nowMin > endHour * 60) return null;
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
                          <div className="px-1.5 py-1 h-full flex flex-col">
                            <p className="text-[10px] font-bold text-[var(--color-on-surface)]" style={{ color: statusColor[r.status] }}>
                              {(r.time || "").slice(0, 5)}
                            </p>
                            <p className="text-[11px] font-medium text-[var(--color-on-surface)] truncate leading-tight">
                              {guestName}
                            </p>
                            {height > 40 && (
                              <p className="text-[9px] text-[var(--color-on-surface-variant)] truncate">
                                {r.partySize}P{r.table ? ` · ${r.table.name}` : ""}
                              </p>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
