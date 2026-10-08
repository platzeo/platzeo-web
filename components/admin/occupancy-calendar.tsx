"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { api } from "@/lib/api";
import { localDateStr, cn } from "@/lib/utils";
import { daysBetweenStr, todayAsLocalDate, todayStr as restaurantToday } from "@/lib/dates";
import { useAdminStore } from "@/lib/store";
import { useRealtimeTick } from "@/lib/realtime-client";
import type { ReservationStatus } from "@/lib/types";

interface OccReservation {
  id: string;
  date: string;
  time: string;
  partySize: number;
  durationMinutes: number;
  status: ReservationStatus;
  tableId: string | null;
  guest: { firstName: string; lastName: string } | null;
  table: { name: string } | null;
}

interface OccTable {
  id: string;
  name: string;
  area: { name?: string } | string | null;
  maxCapacity: number;
}

interface Shift {
  dayOfWeek: number;
  name: string;
  startTime: string;
  endTime: string;
  isActive: boolean;
}

type OccRange = "day" | "week" | "month";

const RANGE_LABELS: Record<OccRange, string> = {
  day: "Tag",
  week: "Woche",
  month: "Monat",
};

function addDays(d: Date, n: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}

function timeToMinutes(t: string): number {
  const parts = t.split(":");
  return (parseInt(parts[0]) || 0) * 60 + (parseInt(parts[1]) || 0);
}

function startOfWeek(d: Date): Date {
  const r = new Date(d);
  const dow = (r.getDay() + 6) % 7; // Mon=0
  r.setDate(r.getDate() - dow);
  r.setHours(0, 0, 0, 0);
  return r;
}

function startOfMonth(d: Date): Date {
  const r = new Date(d.getFullYear(), d.getMonth(), 1);
  r.setHours(0, 0, 0, 0);
  return r;
}

function daysInMonth(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
}

function areaName(a: OccTable["area"]): string {
  if (!a) return "";
  if (typeof a === "string") return a;
  return a.name || "";
}

const statusColor: Record<ReservationStatus, string> = {
  pending: "#B8860B",
  confirmed: "#1E5A3A",
  seated: "#1E4E8C",
  completed: "#6B7280",
  cancelled: "#9CA3AF",
  no_show: "#B91C1C",
};

const statusLabel: Record<ReservationStatus, string> = {
  pending: "Anfrage",
  confirmed: "Bestätigt",
  seated: "Besetzt",
  completed: "Abgeschlossen",
  cancelled: "Storniert",
  no_show: "No-Show",
};

interface OccupancyCalendarProps {
  date: Date;
  onDateChange: (d: Date) => void;
}

export function OccupancyCalendar({ date, onDateChange }: OccupancyCalendarProps) {
  const { openReservationDetail, setSelectedDate } = useAdminStore();
  const [range, setRange] = useState<OccRange>("day");
  const [reservations, setReservations] = useState<OccReservation[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [tables, setTables] = useState<OccTable[]>([]);
  const [loading, setLoading] = useState(true);

  const { rangeStart, rangeEnd, rangeDays } = useMemo(() => {
    if (range === "day") {
      return { rangeStart: date, rangeEnd: date, rangeDays: 1 };
    }
    if (range === "week") {
      const s = startOfWeek(date);
      return { rangeStart: s, rangeEnd: addDays(s, 6), rangeDays: 7 };
    }
    const s = startOfMonth(date);
    const n = daysInMonth(date);
    return { rangeStart: s, rangeEnd: addDays(s, n - 1), rangeDays: n };
  }, [date, range]);

  const fromStr = localDateStr(rangeStart);
  const toStr = localDateStr(rangeEnd);
  // The restaurant's today, not the browser's.
  const todayStr = restaurantToday();

  // Changes made elsewhere (another browser, the staff app, a guest) arrive
  // as realtime events; the view then reloads without the loading state.
  const realtimeTick = useRealtimeTick(["reservation"]);
  const shownRange = useRef("");
  useEffect(() => {
    let cancelled = false;
    if (shownRange.current !== `${fromStr}|${toStr}`) {
      shownRange.current = `${fromStr}|${toStr}`;
      setLoading(true);
    }
    Promise.all([
      api.admin.getWeekReservations(fromStr, toStr),
      api.admin.getTables(),
    ])
      .then(([weekData, tableData]) => {
        if (cancelled) return;
        setReservations(weekData.reservations || []);
        setShifts(weekData.shifts || []);
        setTables(tableData || []);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fromStr, toStr, realtimeTick]);

  const dayOfWeek = (date.getDay() + 6) % 7;

  const { startHour, endHour } = useMemo(() => {
    const activeShifts = shifts.filter((s) =>
      range === "day" ? s.isActive && s.dayOfWeek === dayOfWeek : s.isActive,
    );
    if (activeShifts.length === 0) return { startHour: 17, endHour: 24 };
    let min = 24 * 60;
    let max = 0;
    for (const s of activeShifts) {
      min = Math.min(min, timeToMinutes(s.startTime));
      max = Math.max(max, timeToMinutes(s.endTime));
    }
    return {
      startHour: Math.max(0, Math.floor(min / 60)),
      endHour: Math.min(24, Math.ceil(max / 60)),
    };
  }, [shifts, dayOfWeek, range]);

  const totalMinutes = (endHour - startHour) * 60;

  // Active reservations within range
  const rangeRes = useMemo(() => {
    return reservations.filter(
      (r) =>
        r.date >= fromStr &&
        r.date <= toStr &&
        r.status !== "cancelled" &&
        r.status !== "no_show",
    );
  }, [reservations, fromStr, toStr]);

  const sortedTables = useMemo(() => {
    return [...tables].sort((a, b) => {
      const areaCmp = areaName(a.area).localeCompare(areaName(b.area));
      if (areaCmp !== 0) return areaCmp;
      return (a.name || "").localeCompare(b.name || "", undefined, {
        numeric: true,
      });
    });
  }, [tables]);

  const resByTable = useMemo(() => {
    const map = new Map<string, OccReservation[]>();
    for (const r of rangeRes) {
      if (!r.tableId) continue;
      const list = map.get(r.tableId) || [];
      list.push(r);
      map.set(r.tableId, list);
    }
    return map;
  }, [rangeRes]);

  // For day-range: x axis = minutes in hour window
  // For week/month: x axis = days (full day)
  const totalUnits =
    range === "day" ? totalMinutes : rangeDays * 24 * 60;

  function reservationBar(r: OccReservation): { leftPct: number; widthPct: number } | null {
    if (range === "day") {
      const start = Math.max(timeToMinutes(r.time), startHour * 60);
      const end = Math.min(
        timeToMinutes(r.time) + (r.durationMinutes || 90),
        endHour * 60,
      );
      if (end <= start) return null;
      return {
        leftPct: ((start - startHour * 60) / totalMinutes) * 100,
        widthPct: ((end - start) / totalMinutes) * 100,
      };
    }
    // day-unit mode: each day = 24*60 minutes. Counted in calendar days:
    // dividing local midnights by 24 hours is one day short after the
    // clocks go forward, and off by one west of UTC.
    const dayIndex = daysBetweenStr(fromStr, r.date);
    if (dayIndex < 0 || dayIndex >= rangeDays) return null;
    const startMin = dayIndex * 24 * 60 + timeToMinutes(r.time);
    const endMin = startMin + (r.durationMinutes || 90);
    return {
      leftPct: (startMin / totalUnits) * 100,
      widthPct: ((endMin - startMin) / totalUnits) * 100,
    };
  }

  const utilization = useMemo(() => {
    if (sortedTables.length === 0 || totalUnits === 0) return 0;
    let occupied = 0;
    for (const t of sortedTables) {
      const list = resByTable.get(t.id) || [];
      for (const r of list) {
        if (range === "day") {
          const start = Math.max(timeToMinutes(r.time), startHour * 60);
          const end = Math.min(
            timeToMinutes(r.time) + (r.durationMinutes || 90),
            endHour * 60,
          );
          if (end > start) occupied += end - start;
        } else {
          const dayIndex = daysBetweenStr(fromStr, r.date);
          if (dayIndex < 0 || dayIndex >= rangeDays) continue;
          occupied += r.durationMinutes || 90;
        }
      }
    }
    const total = sortedTables.length * totalUnits;
    return Math.round((occupied / total) * 100);
  }, [
    sortedTables,
    resByTable,
    range,
    rangeDays,
    fromStr,
    startHour,
    endHour,
    totalUnits,
  ]);

  const rangeLabel = useMemo(() => {
    if (range === "day") {
      return new Intl.DateTimeFormat("de-DE", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }).format(date);
    }
    if (range === "week") {
      const startFmt = new Intl.DateTimeFormat("de-DE", {
        day: "numeric",
        month: "short",
      }).format(rangeStart);
      const endFmt = new Intl.DateTimeFormat("de-DE", {
        day: "numeric",
        month: "short",
        year: "numeric",
      }).format(rangeEnd);
      return `${startFmt} – ${endFmt}`;
    }
    return new Intl.DateTimeFormat("de-DE", {
      month: "long",
      year: "numeric",
    }).format(date);
  }, [date, range, rangeStart, rangeEnd]);

  function prev() {
    if (range === "day") onDateChange(addDays(date, -1));
    else if (range === "week") onDateChange(addDays(date, -7));
    else onDateChange(new Date(date.getFullYear(), date.getMonth() - 1, 1));
  }
  function next() {
    if (range === "day") onDateChange(addDays(date, 1));
    else if (range === "week") onDateChange(addDays(date, 7));
    else onDateChange(new Date(date.getFullYear(), date.getMonth() + 1, 1));
  }

  const isToday = range === "day" && fromStr === todayStr;
  const summary =
    (isToday ? "Heute · " : "") +
    `${rangeRes.length} Reservierungen · ${utilization}% ausgelastet`;

  // x-axis tick labels
  const ticks = useMemo(() => {
    if (range === "day") {
      const hours = Array.from(
        { length: endHour - startHour + 1 },
        (_, i) => startHour + i,
      );
      return hours.map((h) => ({
        label: String(h),
        leftPct: ((h - startHour) * 60) / totalMinutes * 100,
      }));
    }
    if (range === "week") {
      const names = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
      return Array.from({ length: 7 }, (_, i) => {
        const d = addDays(rangeStart, i);
        return {
          label: `${names[i]} ${d.getDate()}.`,
          leftPct: (i / 7) * 100 + 100 / 7 / 2,
        };
      });
    }
    // month - label every 1-3 days for density
    const step = rangeDays > 20 ? 2 : 1;
    const out: { label: string; leftPct: number }[] = [];
    for (let i = 0; i < rangeDays; i += step) {
      out.push({
        label: String(i + 1),
        leftPct: (i / rangeDays) * 100 + 100 / rangeDays / 2,
      });
    }
    return out;
  }, [range, startHour, endHour, totalMinutes, rangeStart, rangeDays]);

  // grid lines
  const gridLines = useMemo(() => {
    if (range === "day") {
      const hours = Array.from(
        { length: endHour - startHour - 1 },
        (_, i) => startHour + 1 + i,
      );
      return hours.map(
        (h) => ((h - startHour) * 60) / totalMinutes * 100,
      );
    }
    if (range === "week") {
      return Array.from({ length: 6 }, (_, i) => ((i + 1) / 7) * 100);
    }
    return Array.from({ length: rangeDays - 1 }, (_, i) => ((i + 1) / rangeDays) * 100);
  }, [range, startHour, endHour, totalMinutes, rangeDays]);

  return (
    <div className="flex flex-col h-full">
      {/* ── Navigation bar ──────────────────────────────────────── */}
      <div className="flex items-center justify-between px-2 py-3 flex-shrink-0 gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <button
            onClick={prev}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            onClick={next}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <span className="font-display text-sm font-semibold text-[var(--color-on-surface)] capitalize ml-2">
            {rangeLabel}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center bg-[var(--color-surface-container)] rounded-lg p-0.5">
            {(["day", "week", "month"] as OccRange[]).map((r) => (
              <button
                key={r}
                onClick={() => setRange(r)}
                className={cn(
                  "px-3 py-1 rounded-md text-[11px] font-bold uppercase tracking-[0.04em] transition-colors",
                  range === r
                    ? "bg-[var(--color-surface-container-lowest)] text-[var(--color-on-surface)] shadow-sm"
                    : "text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]",
                )}
              >
                {RANGE_LABELS[r]}
              </button>
            ))}
          </div>
          <button
            onClick={() => onDateChange(todayAsLocalDate())}
            className="px-3 h-7 rounded-full text-xs font-bold uppercase tracking-[0.04em] bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)] transition-colors"
          >
            Heute
          </button>
        </div>
      </div>

      <div
        className="flex-1 overflow-auto rounded-lg bg-[var(--color-surface-container-lowest)]"
        style={{ boxShadow: "var(--shadow-ambient)" }}
      >
        {loading ? (
          <div className="flex items-center justify-center h-64">
            <Loader2 className="w-5 h-5 animate-spin text-[var(--color-outline)]" />
          </div>
        ) : (
          <div className="p-4 sm:p-6">
            {/* Header */}
            <div className="flex items-start justify-between gap-4 mb-4 flex-wrap">
              <div>
                <h3 className="font-display text-lg font-semibold text-[var(--color-on-surface)]">
                  Belegungsübersicht
                </h3>
                <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
                  {summary}
                </p>
              </div>
              <div className="flex items-center gap-4 text-xs text-[var(--color-on-surface-variant)]">
                {(["confirmed", "seated", "pending"] as ReservationStatus[]).map(
                  (s) => (
                    <div key={s} className="flex items-center gap-1.5">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: statusColor[s] }}
                      />
                      <span>{statusLabel[s]}</span>
                    </div>
                  ),
                )}
              </div>
            </div>

            {/* Timeline */}
            {sortedTables.length === 0 ? (
              <div className="text-center py-12 text-sm text-[var(--color-on-surface-variant)]">
                Keine Tische angelegt.
              </div>
            ) : (
              <div className="rounded-lg bg-[var(--color-surface-container-low)] p-3 sm:p-4 overflow-x-auto">
                <div style={{ minWidth: range === "month" ? 900 : 640 }}>
                  {/* X-axis header */}
                  <div className="grid grid-cols-[88px_1fr] mb-2">
                    <div />
                    <div className="relative h-5">
                      {ticks.map((t, i) => (
                        <span
                          key={i}
                          className="absolute -translate-x-1/2 text-[11px] font-medium text-[var(--color-on-surface-variant)]"
                          style={{ left: `${t.leftPct}%`, top: 0 }}
                        >
                          {t.label}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Rows */}
                  <div className="space-y-1.5">
                    {sortedTables.map((t) => {
                      const list = resByTable.get(t.id) || [];
                      return (
                        <div
                          key={t.id}
                          className="grid grid-cols-[88px_1fr] items-center"
                        >
                          <div
                            className="text-xs font-medium text-[var(--color-on-surface)] pr-2 truncate"
                            title={t.name}
                          >
                            {t.name}
                          </div>
                          <div className="relative h-6 rounded-sm bg-[var(--color-surface-container)]/60">
                            {/* Grid lines */}
                            {gridLines.map((leftPct, i) => (
                              <span
                                key={i}
                                className="absolute top-0 bottom-0 w-px bg-[var(--color-surface-container-high)]/70"
                                style={{ left: `${leftPct}%` }}
                              />
                            ))}
                            {/* Reservations */}
                            {list.map((r) => {
                              const bar = reservationBar(r);
                              if (!bar) return null;
                              const guestName = r.guest
                                ? `${r.guest.firstName} ${r.guest.lastName}`
                                : "Gast";
                              const title = `${r.date} ${(r.time || "").slice(
                                0,
                                5,
                              )} · ${guestName} · ${r.partySize}P`;
                              const showLabel =
                                range === "day" && bar.widthPct > 6;
                              return (
                                <button
                                  key={r.id}
                                  onClick={() => {
                                    setSelectedDate(r.date);
                                    openReservationDetail(r.id);
                                  }}
                                  title={title}
                                  className="absolute top-0 bottom-0 rounded-sm transition-opacity hover:opacity-80 cursor-pointer flex items-center px-1.5 overflow-hidden"
                                  style={{
                                    left: `${bar.leftPct}%`,
                                    width: `${bar.widthPct}%`,
                                    backgroundColor: statusColor[r.status],
                                  }}
                                >
                                  {showLabel && (
                                    <span className="text-[10px] font-semibold text-white whitespace-nowrap truncate">
                                      {(r.time || "").slice(0, 5)} ·{" "}
                                      {r.partySize}P
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
