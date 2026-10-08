"use client";

import { useState, useEffect } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { api } from "@/lib/api";
import { todayStr } from "@/lib/dates";

const DAY_LABELS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

interface CalendarPickerProps {
  selectedDate: string; // "YYYY-MM-DD"
  onSelect: (date: string) => void;
}

export function CalendarPicker({ selectedDate, onSelect }: CalendarPickerProps) {
  // The restaurant's today, not the browser's.
  const today = todayStr();

  const [viewYear, setViewYear] = useState(() =>
    parseInt(selectedDate.slice(0, 4), 10)
  );
  const [viewMonth, setViewMonth] = useState(() =>
    parseInt(selectedDate.slice(5, 7), 10)
  );
  const [dots, setDots] = useState<Record<string, number>>({});
  // The month whose counts did not arrive ("2026-10"), and a counter that
  // asks for them again.
  const [failedMonth, setFailedMonth] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [asking, setAsking] = useState(false);

  // Keep view in sync when selectedDate jumps to a different month (e.g. "Heute" button)
  useEffect(() => {
    const y = parseInt(selectedDate.slice(0, 4), 10);
    const m = parseInt(selectedDate.slice(5, 7), 10);
    if (y !== viewYear || m !== viewMonth) {
      setViewYear(y);
      setViewMonth(m);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDate]);

  // Fetch reservation counts for the visible month
  useEffect(() => {
    let cancelled = false;
    const month = `${viewYear}-${String(viewMonth).padStart(2, "0")}`;
    setAsking(true);
    api.admin
      .getReservationSummary(viewYear, viewMonth)
      .then((data) => {
        if (cancelled) return;
        setDots(data ?? {});
        setFailedMonth(null);
      })
      // A month without dots would read as a month without reservations.
      .catch(() => { if (!cancelled) setFailedMonth(month); })
      .finally(() => { if (!cancelled) setAsking(false); });
    return () => { cancelled = true; };
  }, [viewYear, viewMonth, attempt]);
  const summaryFailed = failedMonth === `${viewYear}-${String(viewMonth).padStart(2, "0")}`;

  function prevMonth() {
    if (viewMonth === 1) { setViewYear((y) => y - 1); setViewMonth(12); }
    else setViewMonth((m) => m - 1);
  }
  function nextMonth() {
    if (viewMonth === 12) { setViewYear((y) => y + 1); setViewMonth(1); }
    else setViewMonth((m) => m + 1);
  }
  function goToday() {
    onSelect(today);
  }

  // Build the grid cells
  const firstOfMonth = new Date(viewYear, viewMonth - 1, 1);
  const daysInMonth = new Date(viewYear, viewMonth, 0).getDate();
  // Convert Sunday-based getDay() → Monday-based (Mon=0 … Sun=6)
  const firstDow = (firstOfMonth.getDay() + 6) % 7;
  const totalCells = Math.ceil((firstDow + daysInMonth) / 7) * 7;

  const cells: (number | null)[] = [];
  for (let i = 0; i < firstDow; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  while (cells.length < totalCells) cells.push(null);

  const monthLabel = new Intl.DateTimeFormat("de-DE", {
    month: "long",
    year: "numeric",
  }).format(firstOfMonth);

  return (
    <div
      className="w-full bg-[var(--color-surface-container-lowest)] rounded-lg p-4 [@media(pointer:coarse)]:px-1 [@media(pointer:coarse)]:py-2"
      style={{ boxShadow: "var(--shadow-ambient)" }}
    >
      {/* Month navigation */}
      <div className="flex items-center justify-between mb-3">
        <button
          type="button"
          onClick={prevMonth}
          aria-label="Vorheriger Monat"
          className="w-7 h-7 [@media(pointer:coarse)]:w-11 [@media(pointer:coarse)]:h-11 rounded flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
        <span className="text-sm font-semibold font-display text-[var(--color-on-surface)] capitalize">
          {monthLabel}
        </span>
        <button
          type="button"
          onClick={nextMonth}
          aria-label="Nächster Monat"
          className="w-7 h-7 [@media(pointer:coarse)]:w-11 [@media(pointer:coarse)]:h-11 rounded flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {/* Weekday headers */}
      <div className="grid grid-cols-7 mb-0.5">
        {DAY_LABELS.map((l) => (
          <div
            key={l}
            className="text-center text-[10px] font-bold uppercase tracking-[0.04em] text-[var(--color-on-surface-variant)] py-1"
          >
            {l}
          </div>
        ))}
      </div>

      {/* Day cells */}
      <div className="grid grid-cols-7">
        {cells.map((day, i) => {
          if (!day) return <div key={i} className="aspect-square" />;

          const dateStr = `${viewYear}-${String(viewMonth).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
          const isSelected = dateStr === selectedDate;
          const isToday = dateStr === today;
          const hasDot = (dots[dateStr] ?? 0) > 0;

          return (
            <button
              key={i}
              type="button"
              onClick={() => onSelect(dateStr)}
              aria-pressed={isSelected}
              className={[
                // Square with a mouse; 44 px high where a finger does the
                // pointing. The reservation page widens its column for touch;
                // seven days share what it leaves, about 41 px each.
                "relative flex flex-col items-center justify-center w-full aspect-square [@media(pointer:coarse)]:aspect-auto [@media(pointer:coarse)]:h-11 rounded text-xs [@media(pointer:coarse)]:text-sm font-medium transition-colors",
                isSelected
                  ? "bg-[var(--color-primary)] text-white"
                  : isToday
                  ? "text-[var(--color-primary)] font-bold hover:bg-[var(--color-surface-container-low)]"
                  : "text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-low)]",
              ].join(" ")}
            >
              {day}
              {hasDot && (
                <span
                  className={[
                    "absolute bottom-[3px] w-1 h-1 rounded-full",
                    isSelected
                      ? "bg-white/60"
                      : "bg-[var(--color-primary)]",
                  ].join(" ")}
                />
              )}
            </button>
          );
        })}
      </div>

      {summaryFailed && (
        <div role="alert" data-testid="picker-summary-error" className="mt-3 text-xs text-[var(--color-on-surface)]">
          <p>
            Welche Tage Reservierungen haben, konnte nicht geladen werden. Die Punkte fehlen deshalb in diesem Monat.
          </p>
          <button
            type="button"
            disabled={asking}
            onClick={() => setAttempt((n) => n + 1)}
            className="mt-1 min-h-8 [@media(pointer:coarse)]:min-h-11 text-sm font-medium text-[var(--color-primary)] hover:underline disabled:opacity-60"
          >
            Erneut versuchen
          </button>
        </div>
      )}

      {/* Heute shortcut */}
      <div className="mt-3 pt-3 border-t border-[var(--color-surface-container)]">
        <button
          type="button"
          onClick={goToday}
          className="w-full min-h-8 [@media(pointer:coarse)]:min-h-11 text-sm font-medium text-[var(--color-primary)] hover:underline"
        >
          Heute
        </button>
      </div>
    </div>
  );
}
