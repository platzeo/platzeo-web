"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { Loader2 } from "lucide-react";
import { api } from "@/lib/api";
import { localDateStr, cn } from "@/lib/utils";
import { todayAsLocalDate, todayStr as restaurantToday } from "@/lib/dates";
import { useAdminStore } from "@/lib/store";
import { useRealtimeTick } from "@/lib/realtime-client";
import { closureReason, SPECIAL_OPENING, specialDayOn } from "@/lib/calendar-closures";
import {
  CalendarNav,
  guestName,
  isDrawn,
  statusColor,
  useClosures,
  useCoarsePointer,
  type CalendarReservation,
  type CalendarShift,
  CalendarLoadError,
} from "@/components/admin/calendar-parts";
import { adminErrorMessage } from "@/lib/admin-errors";

/* ── Helpers ──────────────────────────────────────────────────────── */

const DAY_LABELS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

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
  const [reservations, setReservations] = useState<CalendarReservation[]>([]);
  // null until the first answer: no day is called closed before the shifts are known.
  const [shifts, setShifts] = useState<CalendarShift[] | null>(null);
  const [loading, setLoading] = useState(true);
  // Why the shown range could not be loaded; null once it has arrived.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const loadedRange = useRef("");
  // Days entered as closed (a holiday, the company holiday) or with hours of their own.
  const closures = useClosures();
  // A finger cannot hit one of three lines of 17 px. On a touch screen the
  // wide cell is one button that opens the day, and its lines are text.
  const coarse = useCoarsePointer();

  const year = date.getFullYear();
  const month = date.getMonth(); // 0-based

  const firstOfMonth = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDow = (firstOfMonth.getDay() + 6) % 7; // Mon=0

  // Compute visible range (includes padding days from prev/next month).
  // A day below 1 or past the end of the month rolls over into the next one.
  const firstVisibleDate = new Date(year, month, 1 - firstDow);

  const totalCells = Math.ceil((firstDow + daysInMonth) / 7) * 7;

  const lastVisibleDate = new Date(year, month, totalCells - firstDow);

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
      // The loading state of the request this effect starts.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLoading(true);
    }
    api.admin
      .getWeekReservations(from, to)
      .then((data) => {
        if (cancelled) return;
        setReservations(data.reservations || []);
        setShifts(data.shifts || []);
        loadedRange.current = `${from}|${to}`;
        setLoadError(null);
      })
      .catch((err) => {
        // A refresh in the background may fail quietly: what is on screen is
        // still true enough. A range that never arrived says so.
        if (!cancelled && loadedRange.current !== `${from}|${to}`) {
          setLoadError(adminErrorMessage(err, "Der Kalender konnte nicht geladen werden."));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [from, to, realtimeTick, retry]);

  // Group reservations by date
  const resByDate = useMemo(() => {
    const map = new Map<string, CalendarReservation[]>();
    for (const r of reservations) {
      if (!isDrawn(r)) continue;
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

  // Weekdays (Mon=0) with at least one active shift; the others are closed.
  const openWeekdays = useMemo(() => {
    if (!shifts) return null;
    return new Set(shifts.filter((s) => s.isActive).map((s) => s.dayOfWeek));
  }, [shifts]);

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

  const dayNameFormat = useMemo(
    () => new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long" }),
    [],
  );

  // Build grid cells
  const cells: { date: Date; dateStr: string; isCurrentMonth: boolean }[] = [];
  for (let i = 0; i < totalCells; i++) {
    const d = new Date(year, month, 1 - firstDow + i);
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
    <div className="flex flex-col h-full min-h-0">
      <CalendarNav
        label={monthLabel}
        prevLabel="Vorheriger Monat"
        nextLabel="Nächster Monat"
        onPrev={prevMonth}
        onNext={nextMonth}
        onToday={goToday}
      />

      {/* ── Month grid ──────────────────────────────────────────── */}
      {/* A cell at least about 110 px wide lists the first reservations of
          the day. A narrower one (phone, tablet upright) has no room for
          names: it shows how many there are and opens the day on a tap. */}
      <div
        className="flex-1 min-h-0 overflow-auto rounded-lg bg-[var(--color-surface-container-lowest)] @container"
        style={{ boxShadow: "var(--shadow-ambient)" }}
      >
        {loading ? (
          <div className="flex items-center justify-center h-64">
            <Loader2 className="w-5 h-5 animate-spin text-[var(--color-outline)]" />
          </div>
        ) : loadError ? (
          <CalendarLoadError message={loadError} onRetry={() => setRetry((n) => n + 1)} />
        ) : (
          <div className="flex flex-col h-full">
            {/* Weekday headers */}
            <div className="grid grid-cols-7 border-b border-[var(--color-surface-container)] sticky top-0 bg-[var(--color-surface-container-lowest)] z-10">
              {DAY_LABELS.map((l) => (
                <div
                  key={l}
                  className="text-center py-2.5 text-xs font-semibold text-[var(--color-on-surface-variant)] border-r border-[var(--color-surface-container)] last:border-r-0"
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
                  className="grid grid-cols-7 flex-1 min-h-[72px] @3xl:min-h-[100px] border-b border-[var(--color-surface-container)] last:border-b-0"
                >
                  {week.map((cell) => {
                    const isToday = cell.dateStr === todayStr;
                    const dayReservations = resByDate.get(cell.dateStr) || [];
                    const count = dayReservations.length;
                    // Closed: the weekly rest day, or a day entered as closed.
                    const special = specialDayOn(closures, cell.dateStr);
                    const reason = closureReason(special);
                    const isClosed = special
                      ? !special.hours
                      : openWeekdays !== null && !openWeekdays.has((cell.date.getDay() + 6) % 7);
                    const mark = isClosed ? "Geschlossen" : special ? SPECIAL_OPENING : null;
                    const dayNumber = cn(
                      "w-6 h-6 rounded-full flex items-center justify-center text-xs font-medium flex-shrink-0 transition-colors",
                      isToday
                        ? "bg-[var(--color-primary)] text-white font-bold"
                        : cell.isCurrentMonth
                          ? "text-[var(--color-on-surface)]"
                          : "text-[var(--color-outline)]",
                    );
                    const describe = `${dayNameFormat.format(cell.date)}: ${count} ${
                      count === 1 ? "Reservierung" : "Reservierungen"
                    }${mark ? `, ${isClosed ? "geschlossen" : mark}${reason ? ` (${reason})` : ""}` : ""}`;
                    // What the wide cell shows, for a mouse and for a finger alike.
                    const closedMark = mark && (
                      <span className="text-[9px] italic text-[var(--color-outline)] truncate">{mark}</span>
                    );
                    const reasonLine = reason && (
                      <span
                        className="block -mt-0.5 mb-1 text-[9px] leading-tight italic text-[var(--color-outline)] truncate"
                        title={reason}
                      >
                        {reason}
                      </span>
                    );
                    const previews = dayReservations.slice(0, 3);
                    const previewClass = "w-full text-left rounded px-1 py-0.5 truncate text-[10px] leading-tight";
                    const previewStyle = (r: CalendarReservation) => ({
                      borderLeft: `2px solid ${statusColor[r.status]}`,
                      backgroundColor: "var(--color-surface-container-low)",
                    });
                    const previewText = (r: CalendarReservation) => (
                      <>
                        <span className="font-semibold" style={{ color: statusColor[r.status] }}>
                          {(r.time || "").slice(0, 5)}
                        </span>{" "}
                        <span className="text-[var(--color-on-surface-variant)]">{guestName(r)}</span>
                      </>
                    );
                    const moreClass = "text-[10px] font-bold text-[var(--color-primary)] px-1 mt-0.5 text-left";

                    return (
                      <div
                        key={cell.dateStr}
                        className={cn(
                          "border-r border-[var(--color-surface-container)] last:border-r-0 min-w-0 overflow-hidden",
                          !cell.isCurrentMonth && "bg-[var(--color-surface-container-low)]/40",
                          isToday && "bg-[var(--color-primary)]/[0.04]",
                        )}
                      >
                        {/* Narrow cell: the count, the whole cell opens the day */}
                        <button
                          type="button"
                          onClick={() => onDayClick?.(cell.date)}
                          aria-current={isToday ? "date" : undefined}
                          aria-label={`${describe}. Tag öffnen`}
                          className="@3xl:hidden w-full h-full min-h-[72px] px-0.5 py-1.5 flex flex-col items-center gap-1 hover:bg-[var(--color-surface-container-low)] transition-colors cursor-pointer"
                        >
                          <span className={dayNumber}>{cell.date.getDate()}</span>
                          {count > 0 && (
                            <span className="text-[13px] leading-none font-semibold text-[var(--color-primary)] whitespace-nowrap">
                              {count}
                              <span className="text-[10px] font-medium"> Res.</span>
                            </span>
                          )}
                          {mark && (
                            <span className="text-[9px] leading-none italic text-center text-[var(--color-outline)]">
                              {/* A soft hyphen: the word is wider than the cell on a phone. */}
                              {isClosed ? "Ruhetag" : "Sonder\u00adöffnung"}
                            </span>
                          )}
                          {reason && (
                            <span className="max-w-full truncate text-[9px] leading-none italic text-[var(--color-outline)]">
                              {reason}
                            </span>
                          )}
                        </button>

                        {/* Wide cell: the first reservations by name */}
                        {coarse ? (
                          <button
                            type="button"
                            onClick={() => onDayClick?.(cell.date)}
                            aria-current={isToday ? "date" : undefined}
                            aria-label={`${describe}. Tag öffnen`}
                            className="hidden @3xl:flex flex-col w-full h-full p-1.5 text-left hover:bg-[var(--color-surface-container-low)] transition-colors cursor-pointer"
                          >
                            <span className="flex items-center justify-between gap-1 mb-1">
                              <span className={dayNumber}>{cell.date.getDate()}</span>
                              {closedMark}
                            </span>
                            {reasonLine}
                            <span className="flex-1 overflow-hidden flex flex-col gap-px">
                              {previews.map((r) => (
                                <span key={r.id} className={cn(previewClass, "block")} style={previewStyle(r)}>
                                  {previewText(r)}
                                </span>
                              ))}
                              {count > 3 && <span className={moreClass}>+{count - 3} weitere</span>}
                            </span>
                          </button>
                        ) : (
                          <div className="hidden @3xl:flex flex-col h-full p-1.5">
                            <div className="flex items-center justify-between gap-1 mb-1">
                              <button
                                type="button"
                                onClick={() => onDayClick?.(cell.date)}
                                aria-current={isToday ? "date" : undefined}
                                aria-label={`${describe}. Tag öffnen`}
                                className={cn(dayNumber, !isToday && "hover:bg-[var(--color-surface-container)]", "cursor-pointer")}
                              >
                                {cell.date.getDate()}
                              </button>
                              {closedMark}
                            </div>
                            {reasonLine}

                            {/* Reservation previews */}
                            <div className="flex-1 overflow-hidden flex flex-col gap-px">
                              {previews.map((r) => (
                                <button
                                  key={r.id}
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openReservationDetail(r.id);
                                  }}
                                  className={cn(previewClass, "transition-opacity hover:opacity-80 cursor-pointer")}
                                  style={previewStyle(r)}
                                >
                                  {previewText(r)}
                                </button>
                              ))}
                              {count > 3 && (
                                <button
                                  type="button"
                                  onClick={() => onDayClick?.(cell.date)}
                                  className={cn(moreClass, "hover:underline cursor-pointer")}
                                >
                                  +{count - 3} weitere
                                </button>
                              )}
                            </div>
                          </div>
                        )}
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
