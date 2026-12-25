"use client";

import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { Loader2 } from "lucide-react";
import { api } from "@/lib/api";
import { localDateStr, cn } from "@/lib/utils";
import { todayAsLocalDate, todayStr as restaurantToday } from "@/lib/dates";
import { useAccess } from "@/components/access-provider";
import { useAdminStore } from "@/lib/store";
import { useRealtimeTick } from "@/lib/realtime-client";
import { axisRange, laneCount } from "@/lib/calendar-layout";
import { closedLabel, shiftsOn, specialDayLabel, specialDayOn } from "@/lib/calendar-closures";
import {
  CalendarNav,
  DayColumn,
  TimeLabels,
  DAY_LANE_MIN,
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

/* ── Component ────────────────────────────────────────────────────── */

interface DayCalendarProps {
  date: Date;
  onDateChange: (d: Date) => void;
}

export function DayCalendar({ date, onDateChange }: DayCalendarProps) {
  const { openReservationDetail, openNewReservation } = useAdminStore();
  const { can } = useAccess();
  const [reservations, setReservations] = useState<CalendarReservation[]>([]);
  const [shifts, setShifts] = useState<CalendarShift[]>([]);
  const [loading, setLoading] = useState(true);
  // Why the shown range could not be loaded; null once it has arrived.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const loadedRange = useRef("");
  // The day whose answer is on screen; the grid opens at its hour once.
  const [shownDate, setShownDate] = useState("");
  // Days entered as closed (a holiday, the company holiday) or with hours of their own.
  const closures = useClosures();

  const dateStr = localDateStr(date);
  // Today and the time line follow the restaurant's clock, not the browser's.
  const todayStr = restaurantToday();
  const nowMinute = useRestaurantMinute();

  // Changes made elsewhere (another browser, the staff app, a guest) arrive
  // as realtime events; the view then reloads without the loading state.
  const realtimeTick = useRealtimeTick(["reservation"]);
  const shownRange = useRef("");
  useEffect(() => {
    let cancelled = false;
    if (shownRange.current !== `${dateStr}|${dateStr}`) {
      shownRange.current = `${dateStr}|${dateStr}`;
      // The loading state of the request this effect starts.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLoading(true);
    }
    api.admin
      .getWeekReservations(dateStr, dateStr)
      .then((data) => {
        if (cancelled) return;
        setReservations(data.reservations || []);
        setShifts(data.shifts || []);
        loadedRange.current = dateStr;
        setShownDate(dateStr);
        setLoadError(null);
      })
      .catch((err) => {
        // A refresh in the background may fail quietly: what is on screen is
        // still true enough. A range that never arrived says so.
        if (!cancelled && loadedRange.current !== dateStr) {
          setLoadError(adminErrorMessage(err, "Der Kalender konnte nicht geladen werden."));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [dateStr, realtimeTick, retry]);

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

  const dayRes = useMemo(() => {
    return reservations.filter((r) => r.date === dateStr && isDrawn(r));
  }, [reservations, dateStr]);

  // The hours on the axis: the shifts of the week, so the axis does not jump
  // from day to day, and every reservation of this day, also one that staff
  // entered outside the opening hours.
  // Closed: the weekly rest day (no shift), or a day entered as closed. On
  // either no opening hours are drawn; the reservations of the day are.
  const special = specialDayOn(closures, dateStr);
  const dayShifts = useMemo(() => shiftsOn(shifts, closures, dateStr), [shifts, closures, dateStr]);
  const axis = useMemo(() => axisRange([...shifts, ...dayShifts], dayRes), [shifts, dayShifts, dayRes]);
  const dayNote = special ? specialDayLabel(special) : dayShifts.length === 0 ? closedLabel(null) : null;

  // Every reservation is drawn. When more start at the same time than fit
  // side by side, the grid becomes wider and scrolls sideways. On a touch
  // screen the grid is taller, so that every entry can be hit with a finger.
  const scale = useGridScale();
  const [scrollerRef, scrollerWidth] = useElementWidth<HTMLDivElement>();
  const available = Math.max((scrollerWidth || 600) - TIME_COLUMN, DAY_LANE_MIN);
  const placed = useMemo(() => placeDay("day", dayRes, available, scale), [dayRes, available, scale]);
  const needed = laneCount(placed) * DAY_LANE_MIN;
  const gridMinWidth = needed > available ? TIME_COLUMN + needed : undefined;

  // Open at now on today and at the day's first opening hour otherwise.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const attachScroller = useCallback(
    (el: HTMLDivElement | null) => {
      scrollerRef(el);
      setScroller(el);
    },
    [scrollerRef],
  );
  const ready = !loading && !loadError && shownDate === dateStr;
  useOpenAtMinute(
    scroller,
    dateStr,
    ready ? openingMinute({ isToday, nowMinute, shifts: dayShifts }) : null,
    axis,
    scale,
  );

  const { dayLabel, dayLabelShort } = useMemo(() => {
    const long = new Intl.DateTimeFormat("de-DE", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
    // On a phone the year is left out while it is the current one.
    const short = new Intl.DateTimeFormat("de-DE", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: date.getFullYear() === todayAsLocalDate().getFullYear() ? undefined : "numeric",
    });
    return { dayLabel: long.format(date), dayLabelShort: short.format(date) };
  }, [date]);

  const guests = dayRes.reduce((sum, r) => sum + (r.partySize || 0), 0);

  return (
    <div className="flex flex-col h-full min-h-0">
      <CalendarNav
        label={dayLabel}
        shortLabel={dayLabelShort}
        prevLabel="Vorheriger Tag"
        nextLabel="Nächster Tag"
        onPrev={prevDay}
        onNext={nextDay}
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
          <div style={gridMinWidth ? { minWidth: `${gridMinWidth}px` } : undefined}>
            {/* ── Day header ───────────────────────────────────── */}
            <div className="grid grid-cols-[60px_minmax(0,1fr)] border-b border-[var(--color-surface-container)] sticky top-0 bg-[var(--color-surface-container-lowest)] z-30">
              <div className="sticky left-0 bg-[var(--color-surface-container-lowest)] border-r border-[var(--color-surface-container)]" />
              {/* The day's header stays in the visible part when the grid is
                  wider than the screen and scrolls sideways (S2CK-03). */}
              <div
                className="text-center py-2 sticky"
                style={{ left: TIME_COLUMN, width: gridMinWidth ? available : undefined }}
              >
                <p
                  className={cn(
                    "text-xs font-semibold",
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
                <p className="min-h-4 text-[11px] leading-4 text-[var(--color-on-surface-variant)] mt-0.5 px-2 break-words">
                  {dayNote && <span className="italic">{dayNote}</span>}
                  {dayNote && dayRes.length > 0 && " · "}
                  {dayRes.length > 0 &&
                    `${dayRes.length} ${dayRes.length === 1 ? "Reservierung" : "Reservierungen"} · ${guests} ${
                      guests === 1 ? "Person" : "Personen"
                    }`}
                </p>
              </div>
            </div>

            {/* ── Time grid ─────────────────────────────────────── */}
            <div
              className="grid grid-cols-[60px_minmax(0,1fr)] relative"
              style={{ height: `${gridHeight(axis, scale)}px` }}
            >
              <TimeLabels axis={axis} scale={scale} />
              <DayColumn
                view="day"
                placed={placed}
                shifts={dayShifts}
                axis={axis}
                width={Math.max(available, needed)}
                scale={scale}
                isToday={isToday}
                nowMinute={nowMinute}
                onOpen={openReservationDetail}
                onNew={can("reservations.create") ? (minute) => openNewReservation({ date: dateStr, time: minutesToClock(minute) }) : undefined}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
