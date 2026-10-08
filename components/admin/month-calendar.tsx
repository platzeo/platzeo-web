"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { api } from "@/lib/api";
import { localDateStr, cn } from "@/lib/utils";
import { todayAsLocalDate, todayStr as restaurantToday } from "@/lib/dates";
import { useAdminStore } from "@/lib/store";
import { useRealtimeTick } from "@/lib/realtime-client";
import type { ReservationStatus } from "@/lib/types";

/* ── Types ────────────────────────────────────────────────────────── */

interface MonthReservation {
  id: string;
  date: string;
  time: string;
  partySize: number;
  status: ReservationStatus;
  guest: { firstName: string; lastName: string } | null;
  table: { name: string } | null;
}

/* ── Helpers ──────────────────────────────────────────────────────── */

const DAY_LABELS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

const statusColor: Record<ReservationStatus, string> = {
  pending: "var(--color-status-pending)",
  confirmed: "var(--color-status-confirmed)",
  seated: "var(--color-status-seated)",
  completed: "var(--color-status-completed)",
  cancelled: "var(--color-status-cancelled)",
  no_show: "var(--color-status-no-show)",
};

/* ── Component ────────────────────────────────────────────────────── */

interface MonthCalendarProps {
  date: Date;
  onDateChange: (d: Date) => void;
  onDayClick?: (d: Date) => void;
}

export function MonthCalendar({
  date,
  onDateChange,
  onDayClick,
}: MonthCalendarProps) {
  const { openReservationDetail } = useAdminStore();
  const [reservations, setReservations] = useState<MonthReservation[]>([]);
  const [loading, setLoading] = useState(true);

  const year = date.getFullYear();
  const month = date.getMonth(); // 0-based

  const firstOfMonth = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDow = (firstOfMonth.getDay() + 6) % 7; // Mon=0

  // Compute visible range (includes padding days from prev/next month)
  const firstVisibleDate = useMemo(() => {
    const d = new Date(year, month, 1);
    d.setDate(d.getDate() - firstDow);
    return d;
  }, [year, month, firstDow]);

  const totalCells = Math.ceil((firstDow + daysInMonth) / 7) * 7;

  const lastVisibleDate = useMemo(() => {
    const d = new Date(firstVisibleDate);
    d.setDate(d.getDate() + totalCells - 1);
    return d;
  }, [firstVisibleDate, totalCells]);

  const from = localDateStr(firstVisibleDate);
  const to = localDateStr(lastVisibleDate);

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
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [from, to, realtimeTick]);

  // Group reservations by date
  const resByDate = useMemo(() => {
    const map = new Map<string, MonthReservation[]>();
    for (const r of reservations) {
      if (r.status === "cancelled" || r.status === "no_show") continue;
      const arr = map.get(r.date) || [];
      arr.push(r);
      map.set(r.date, arr);
    }
    // Sort each day's reservations by time
    for (const [key, arr] of map) {
      arr.sort((a, b) => a.time.localeCompare(b.time));
      map.set(key, arr);
    }
    return map;
  }, [reservations]);

  function prevMonth() {
    onDateChange(new Date(year, month - 1, 1));
  }
  function nextMonth() {
    onDateChange(new Date(year, month + 1, 1));
  }
  function goToday() {
    onDateChange(todayAsLocalDate());
  }

  // The restaurant's today, not the browser's.
  const todayStr = restaurantToday();

  const monthLabel = new Intl.DateTimeFormat("de-DE", {
    month: "long",
    year: "numeric",
  }).format(firstOfMonth);

  // Build grid cells
  const cells: { date: Date; dateStr: string; isCurrentMonth: boolean }[] = [];
  for (let i = 0; i < totalCells; i++) {
    const d = new Date(firstVisibleDate);
    d.setDate(d.getDate() + i);
    cells.push({
      date: d,
      dateStr: localDateStr(d),
      isCurrentMonth: d.getMonth() === month,
    });
  }

  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) {
    weeks.push(cells.slice(i, i + 7));
  }

  return (
    <div className="flex flex-col h-full">
      {/* ── Navigation bar ──────────────────────────────────────── */}
      <div className="flex items-center justify-between px-2 py-3 flex-shrink-0">
        <div className="flex items-center gap-2">
          <button
            onClick={prevMonth}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            onClick={nextMonth}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <span className="font-display text-sm font-semibold text-[var(--color-on-surface)] capitalize ml-2">
            {monthLabel}
          </span>
        </div>
        <button
          onClick={goToday}
          className="px-3 h-7 rounded-full text-xs font-bold uppercase tracking-[0.04em] bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)] transition-colors"
        >
          Heute
        </button>
      </div>

      {/* ── Month grid ──────────────────────────────────────────── */}
      <div
        className="flex-1 overflow-auto rounded-lg bg-[var(--color-surface-container-lowest)]"
        style={{ boxShadow: "var(--shadow-ambient)" }}
      >
        {loading ? (
          <div className="flex items-center justify-center h-64">
            <Loader2 className="w-5 h-5 animate-spin text-[var(--color-outline)]" />
          </div>
        ) : (
          <div className="flex flex-col h-full">
            {/* Weekday headers */}
            <div className="grid grid-cols-7 border-b border-[var(--color-surface-container)] sticky top-0 bg-[var(--color-surface-container-lowest)] z-10">
              {DAY_LABELS.map((l) => (
                <div
                  key={l}
                  className="text-center py-2.5 text-[10px] font-bold uppercase tracking-[0.06em] text-[var(--color-on-surface-variant)] border-r border-[var(--color-surface-container)] last:border-r-0"
                >
                  {l}
                </div>
              ))}
            </div>

            {/* Week rows */}
            <div className="flex-1 flex flex-col">
              {weeks.map((week, wi) => (
                <div
                  key={wi}
                  className="grid grid-cols-7 flex-1 min-h-[100px] border-b border-[var(--color-surface-container)] last:border-b-0"
                >
                  {week.map((cell) => {
                    const isToday = cell.dateStr === todayStr;
                    const dayReservations = resByDate.get(cell.dateStr) || [];

                    return (
                      <div
                        key={cell.dateStr}
                        className={cn(
                          "border-r border-[var(--color-surface-container)] last:border-r-0 p-1.5 flex flex-col overflow-hidden",
                          !cell.isCurrentMonth && "bg-[var(--color-surface-container-low)]/40",
                          isToday && "bg-[var(--color-primary)]/[0.04]",
                        )}
                      >
                        {/* Day number */}
                        <button
                          onClick={() => onDayClick?.(cell.date)}
                          className={cn(
                            "w-6 h-6 rounded-full flex items-center justify-center text-xs font-medium mb-1 flex-shrink-0 transition-colors",
                            isToday
                              ? "bg-[var(--color-primary)] text-white font-bold"
                              : cell.isCurrentMonth
                                ? "text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container)]"
                                : "text-[var(--color-outline)] hover:bg-[var(--color-surface-container)]",
                          )}
                        >
                          {cell.date.getDate()}
                        </button>

                        {/* Reservation previews */}
                        <div className="flex-1 overflow-hidden flex flex-col gap-px">
                          {dayReservations.slice(0, 3).map((r) => {
                            const guestName = r.guest
                              ? `${r.guest.firstName} ${r.guest.lastName}`
                              : "Gast";
                            return (
                              <button
                                key={r.id}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openReservationDetail(r.id);
                                }}
                                className="w-full text-left rounded px-1 py-0.5 truncate text-[10px] leading-tight transition-opacity hover:opacity-80 cursor-pointer"
                                style={{
                                  borderLeft: `2px solid ${statusColor[r.status]}`,
                                  backgroundColor: "var(--color-surface-container-low)",
                                }}
                              >
                                <span className="font-semibold" style={{ color: statusColor[r.status] }}>
                                  {(r.time || "").slice(0, 5)}
                                </span>{" "}
                                <span className="text-[var(--color-on-surface-variant)]">
                                  {guestName}
                                </span>
                              </button>
                            );
                          })}
                          {dayReservations.length > 3 && (
                            <button
                              onClick={() => onDayClick?.(cell.date)}
                              className="text-[9px] font-bold text-[var(--color-primary)] px-1 mt-0.5 text-left hover:underline"
                            >
                              +{dayReservations.length - 3} weitere
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
