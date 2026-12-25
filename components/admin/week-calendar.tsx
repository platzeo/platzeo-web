"use client";

import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { Loader2 } from "lucide-react";
import { api } from "@/lib/api";
import { localDateStr, cn } from "@/lib/utils";
import { isoWeekStr, todayAsLocalDate, todayStr as restaurantToday } from "@/lib/dates";
import { useAccess } from "@/components/access-provider";
import { useAdminStore } from "@/lib/store";
import { useRealtimeTick } from "@/lib/realtime-client";
import { axisRange } from "@/lib/calendar-layout";
import { closureReason, shiftsOn, SPECIAL_OPENING, specialDayOn } from "@/lib/calendar-closures";
import {
  CalendarNav,
  DayColumn,
  TimeLabels,
  TIME_COLUMN,
  gridHeight,
  isDrawn,
  minutesToClock,
  openingMinute,
  placeDay,
  useClosures,
  useElementWidth,
  useGridScale,
  useOpenAtMinute,
  useRestaurantMinute,
  type CalendarReservation,
  type CalendarShift,
  CalendarLoadError,
} from "@/components/admin/calendar-parts";
import { adminErrorMessage } from "@/lib/admin-errors";

/* ── Helpers ──────────────────────────────────────────────────────── */

const DAY_LABELS_SHORT = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

/** Below this width the grid scrolls sideways instead of squeezing the days. */
const GRID_MIN_WIDTH = 800;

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

/* ── Component ────────────────────────────────────────────────────── */

interface WeekCalendarProps {
  date?: Date;
  onDateChange?: (d: Date) => void;
  /** Opens one day; the day headers and "+n" call it. */
  onDayClick?: (d: Date) => void;
}

export function WeekCalendar({ date, onDateChange, onDayClick }: WeekCalendarProps = {}) {
  const { openReservationDetail, openNewReservation } = useAdminStore();
  const { can } = useAccess();
  const [internalWeekStart, setInternalWeekStart] = useState(() => getMonday(todayAsLocalDate()));

  const weekStart = date ? getMonday(date) : internalWeekStart;
  const setWeekStart = onDateChange
    ? (fn: (d: Date) => Date) => onDateChange(fn(weekStart))
    : (fn: (d: Date) => Date) => setInternalWeekStart(fn);
  const [reservations, setReservations] = useState<CalendarReservation[]>([]);
  const [shifts, setShifts] = useState<CalendarShift[]>([]);
  const [loading, setLoading] = useState(true);
  // Why the shown range could not be loaded; null once it has arrived.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const loadedRange = useRef("");
  // The range whose answer is on screen; the grid opens at its hour once.
  const [shownFrom, setShownFrom] = useState("");
  // Days entered as closed (a holiday, the company holiday) or with hours of their own.
  const closures = useClosures();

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
        setShownFrom(from);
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

  // The reservations that are drawn, by date
  const resByDate = useMemo(() => {
    const map = new Map<string, CalendarReservation[]>();
    for (const r of reservations) {
      if (!isDrawn(r) || r.date < from || r.date > to) continue;
      const arr = map.get(r.date) || [];
      arr.push(r);
      map.set(r.date, arr);
    }
    return map;
  }, [reservations, from, to]);

  // The opening hours of each day of this week, special days included.
  const shiftsByDate = useMemo(
    () => new Map(weekDates.map((d) => [localDateStr(d), shiftsOn(shifts, closures, localDateStr(d))])),
    [weekDates, shifts, closures],
  );

  // The hours on the axis: the shifts, and every reservation of the week,
  // also the ones staff entered outside the opening hours.
  const axis = useMemo(
    () => axisRange([...shifts, ...[...shiftsByDate.values()].flat()], [...resByDate.values()].flat()),
    [shifts, shiftsByDate, resByDate],
  );

  // Today and the time line follow the restaurant's clock, not the browser's.
  const todayStr = restaurantToday();
  const nowMinute = useRestaurantMinute();

  // How wide one day is decides how its reservations are placed; on a touch
  // screen the grid is taller, so that every entry can be hit with a finger.
  const scale = useGridScale();
  const [scrollerRef, scrollerWidth] = useElementWidth<HTMLDivElement>();
  const columnWidth = (Math.max(scrollerWidth, GRID_MIN_WIDTH) - TIME_COLUMN) / 7;

  // Open at now in the current week, at the week's first opening hour otherwise.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const attachScroller = useCallback(
    (el: HTMLDivElement | null) => {
      scrollerRef(el);
      setScroller(el);
    },
    [scrollerRef],
  );
  const ready = !loading && !loadError && shownFrom === from;
  useOpenAtMinute(
    scroller,
    from,
    ready ? openingMinute({ isToday: todayStr >= from && todayStr <= to, nowMinute, shifts }) : null,
    axis,
    scale,
  );

  // Week/month label
  const { weekLabel, weekLabelShort } = useMemo(() => {
    const d = weekDates[0];
    const year = d.getFullYear();
    // ISO week number of the Monday shown. The old formula was one week low
    // in every year whose 4 January is a Sunday (2026) and wrong around New Year.
    const weekNum = isoWeekStr(localDateStr(d)).week;
    const month = (style: "long" | "short") => new Intl.DateTimeFormat("de-DE", { month: style }).format(d);
    return {
      weekLabel: `${month("long")} ${year} - KW ${weekNum}`,
      // On a phone the year is left out while it is the current one.
      weekLabelShort:
        year === todayAsLocalDate().getFullYear()
          ? `KW ${weekNum} · ${month("short")}`
          : `KW ${weekNum} · ${month("short")} ${year}`,
    };
  }, [weekDates]);

  const dayNameFormat = useMemo(
    () => new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long" }),
    [],
  );

  return (
    <div className="flex flex-col h-full min-h-0">
      <CalendarNav
        label={weekLabel}
        shortLabel={weekLabelShort}
        prevLabel="Vorherige Woche"
        nextLabel="Nächste Woche"
        onPrev={prevWeek}
        onNext={nextWeek}
        onToday={goToday}
      />

      {/* ── Calendar grid ───────────────────────────────────────── */}
      <div
        ref={attachScroller}
        className="flex-1 min-h-0 overflow-auto rounded-lg bg-[var(--color-surface-container-lowest)]"
        style={{ boxShadow: "var(--shadow-ambient)" }}
      >
        {loading ? (
          <div className="flex items-center justify-center h-64">
            <Loader2 className="w-5 h-5 animate-spin text-[var(--color-outline)]" />
          </div>
        ) : loadError ? (
          <CalendarLoadError message={loadError} onRetry={() => setRetry((n) => n + 1)} />
        ) : (
          <div style={{ minWidth: `${GRID_MIN_WIDTH}px` }}>
            {/* ── Day headers ───────────────────────────────────── */}
            <div className="grid grid-cols-[60px_repeat(7,minmax(0,1fr))] border-b border-[var(--color-surface-container)] sticky top-0 bg-[var(--color-surface-container-lowest)] z-30">
              <div className="sticky left-0 bg-[var(--color-surface-container-lowest)] border-r border-[var(--color-surface-container)]" />
              {weekDates.map((d, i) => {
                const dateStr = localDateStr(d);
                const isToday = dateStr === todayStr;
                // Closed: the weekly rest day, or a day entered as closed.
                const special = specialDayOn(closures, dateStr);
                const reason = closureReason(special);
                const isClosed = !shiftsByDate.get(dateStr)?.length;
                const mark = isClosed ? "Geschlossen" : special ? SPECIAL_OPENING : null;
                const count = resByDate.get(dateStr)?.length ?? 0;
                return (
                  <button
                    key={i}
                    type="button"
                    onClick={() => onDayClick?.(d)}
                    aria-current={isToday ? "date" : undefined}
                    aria-label={`${dayNameFormat.format(d)}: ${count} ${count === 1 ? "Reservierung" : "Reservierungen"}${
                      mark ? `, ${isClosed ? "geschlossen" : mark}${reason ? ` (${reason})` : ""}` : ""
                    }. Tag öffnen`}
                    // Top-aligned: a closed day has more lines than its neighbours.
                    className="flex flex-col justify-start text-center py-2 border-r border-[var(--color-surface-container)] last:border-r-0 hover:bg-[var(--color-surface-container-low)] transition-colors cursor-pointer"
                  >
                    <span
                      className={cn(
                        "block text-xs font-semibold",
                        isToday
                          ? "text-[var(--color-primary)]"
                          : "text-[var(--color-on-surface-variant)]",
                        isClosed && !isToday && "opacity-50",
                      )}
                    >
                      {DAY_LABELS_SHORT[i]}
                    </span>
                    <span
                      className={cn(
                        "block font-display text-lg font-semibold leading-tight mt-0.5",
                        isToday
                          ? "text-[var(--color-primary)]"
                          : "text-[var(--color-on-surface)]",
                        isClosed && !isToday && "opacity-50",
                      )}
                    >
                      {d.getDate()}
                    </span>
                    {/* A closed day keeps its count: staff may have entered
                        parties, and they are drawn below like any other. */}
                    <span className="block min-h-4 text-[11px] leading-4 text-[var(--color-on-surface-variant)] px-1">
                      {count > 0 && <span className="block truncate">{count} Res.</span>}
                      {mark && <span className="block truncate italic" title={mark}>{mark}</span>}
                      {reason && (
                        <span className="block truncate italic" title={reason}>
                          {reason}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* ── Time grid ─────────────────────────────────────── */}
            <div
              className="grid grid-cols-[60px_repeat(7,minmax(0,1fr))] relative"
              style={{ height: `${gridHeight(axis, scale)}px` }}
            >
              <TimeLabels axis={axis} scale={scale} />

              {weekDates.map((d, dayIdx) => {
                const dateStr = localDateStr(d);
                const dayShifts = shiftsByDate.get(dateStr) ?? [];
                return (
                  <DayColumn
                    key={dayIdx}
                    view="week"
                    placed={placeDay("week", resByDate.get(dateStr) || [], columnWidth, scale)}
                    shifts={dayShifts}
                    axis={axis}
                    width={columnWidth}
                    scale={scale}
                    isToday={dateStr === todayStr}
                    nowMinute={nowMinute}
                    onOpen={openReservationDetail}
                    onNew={can("reservations.create") ? (minute) => openNewReservation({ date: dateStr, time: minutesToClock(minute) }) : undefined}
                    onMore={() => onDayClick?.(d)}
                    className="border-r border-[var(--color-surface-container)] last:border-r-0"
                  />
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
