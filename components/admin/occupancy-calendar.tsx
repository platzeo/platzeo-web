"use client";

import { useState, useEffect, useMemo, useRef, type CSSProperties } from "react";
import { Loader2 } from "lucide-react";
import { api } from "@/lib/api";
import { localDateStr, cn } from "@/lib/utils";
import { daysBetweenStr, todayAsLocalDate, todayStr as restaurantToday } from "@/lib/dates";
import { useAdminStore } from "@/lib/store";
import { useRealtimeTick } from "@/lib/realtime-client";
import type { ReservationStatus } from "@/lib/types";
import { axisRange, tableLabel, timeToMinutes } from "@/lib/calendar-layout";
import { minuteToTime, tableSpans, visitSpan, type VisitSpan } from "@/lib/calendar-visits";
import {
  closedLabel,
  closureSentence,
  closuresInRange,
  shiftsOn,
  specialDayLabel,
  specialDayOn,
} from "@/lib/calendar-closures";
import {
  CalendarNav,
  Segmented,
  guestName,
  isDrawn,
  useClosures,
  type CalendarReservation,
  type CalendarShift,
  CalendarLoadError,
  useElementWidth,
} from "@/components/admin/calendar-parts";
import { stackLanes } from "@/lib/occupancy-lanes";
import { adminErrorMessage } from "@/lib/admin-errors";

type OccReservation = CalendarReservation;

interface OccTable {
  id: string;
  name: string;
  area: { name?: string } | string | null;
  maxCapacity: number;
}

type Shift = CalendarShift;

type OccRange = "day" | "week" | "month";

const RANGES: { value: OccRange; label: string }[] = [
  { value: "day", label: "Tag" },
  { value: "week", label: "Woche" },
  { value: "month", label: "Monat" },
];

/**
 * Row for reservations that have no table yet: a request for a party larger
 * than any single table, or a staff entry without one. They used to be
 * missing from this view altogether.
 */
const NO_TABLE_ROW = "__no-table__";

/** Every table a reservation holds: one, or all of a combination. */
function tablesOf(r: OccReservation): string[] {
  if (r.tableIds && r.tableIds.length > 0) return r.tableIds;
  return r.tableId ? [r.tableId] : [];
}

/** "Do., 8.10." for the tooltip of a bar. */
function shortDate(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Intl.DateTimeFormat("de-DE", { weekday: "short", day: "numeric", month: "numeric" }).format(
    new Date(y, m - 1, d),
  );
}

function addDays(d: Date, n: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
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
  // Why the shown range could not be loaded; null once it has arrived.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const loadedRange = useRef("");
  // Days entered as closed (a holiday, the company holiday) or with hours of their own.
  const closures = useClosures();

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
      // The loading state of the request this effect starts.
      // eslint-disable-next-line react-hooks/set-state-in-effect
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
        loadedRange.current = `${fromStr}|${toStr}`;
        setLoadError(null);
      })
      .catch((err) => {
        // A refresh in the background may fail quietly: what is on screen is
        // still true enough. A range that never arrived says so.
        if (!cancelled && loadedRange.current !== `${fromStr}|${toStr}`) {
          setLoadError(adminErrorMessage(err, "Der Kalender konnte nicht geladen werden."));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fromStr, toStr, realtimeTick, retry]);

  const dayOfWeek = (date.getDay() + 6) % 7;

  // Active reservations within range
  const rangeRes = useMemo(() => {
    return reservations.filter((r) => r.date >= fromStr && r.date <= toStr && isDrawn(r));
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
      // A party at combined tables takes every one of them; one without a
      // table goes into a row of its own.
      const held = tablesOf(r);
      for (const tableId of held.length > 0 ? held : [NO_TABLE_ROW]) {
        const list = map.get(tableId) || [];
        list.push(r);
        map.set(tableId, list);
      }
    }
    return map;
  }, [rangeRes]);

  // From when to when each party holds each of its tables. A visit that is
  // over is drawn as long as it lasted, not as long as it was planned: a
  // table that was seated again would otherwise show two bars on top of each
  // other (lib/calendar-visits.ts). The row without a table is no table,
  // so nothing there is cut to fit its neighbour.
  const spansByTable = useMemo(() => {
    const map = new Map<string, Map<string, VisitSpan>>();
    for (const [tableId, list] of resByTable) {
      map.set(tableId, tableId === NO_TABLE_ROW ? new Map(list.map((r) => [r.id, visitSpan(r)])) : tableSpans(list));
    }
    return map;
  }, [resByTable]);

  // The hours of the day view: the shifts of that weekday and every
  // reservation of the day as it is drawn, also one outside the opening
  // hours and one that stayed longer than planned.
  const { startHour, endHour } = useMemo(() => {
    const dayShifts = shiftsOn(shifts, closures, fromStr);
    const drawn =
      range === "day"
        ? [...spansByTable.values()].flatMap((spans) =>
            [...spans].map(([id, span]) => ({
              id,
              time: minuteToTime(span.start),
              durationMinutes: Math.max(1, span.end - span.start),
            })),
          )
        : [];
    return axisRange(dayShifts, drawn, {
      padHours: 0,
      fallback: { startHour: 17, endHour: 24 },
    });
  }, [shifts, closures, fromStr, range, spansByTable]);

  const totalMinutes = (endHour - startHour) * 60;

  // For day-range: x axis = minutes in hour window
  // For week/month: x axis = days (full day)
  const totalUnits =
    range === "day" ? totalMinutes : rangeDays * 24 * 60;

  function reservationBar(r: OccReservation, span: VisitSpan): { leftPct: number; widthPct: number } | null {
    if (range === "day") {
      const start = Math.max(span.start, startHour * 60);
      const end = Math.min(span.end, endHour * 60);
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
    const startMin = dayIndex * 24 * 60 + span.start;
    const endMin = dayIndex * 24 * 60 + span.end;
    if (endMin <= startMin) return null;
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
      const spans = spansByTable.get(t.id);
      for (const r of list) {
        const span = spans?.get(r.id);
        if (!span) continue;
        if (range === "day") {
          const start = Math.max(span.start, startHour * 60);
          const end = Math.min(span.end, endHour * 60);
          if (end > start) occupied += end - start;
        } else {
          const dayIndex = daysBetweenStr(fromStr, r.date);
          if (dayIndex < 0 || dayIndex >= rangeDays) continue;
          occupied += Math.max(0, span.end - span.start);
        }
      }
    }
    const total = sortedTables.length * totalUnits;
    return Math.round((occupied / total) * 100);
  }, [
    sortedTables,
    resByTable,
    spansByTable,
    range,
    rangeDays,
    fromStr,
    startHour,
    endHour,
    totalUnits,
  ]);

  const rangeLabelShort = useMemo(() => {
    if (range !== "day") return undefined;
    // On a phone the year is left out while it is the current one.
    return new Intl.DateTimeFormat("de-DE", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: date.getFullYear() === todayAsLocalDate().getFullYear() ? undefined : "numeric",
    }).format(date);
  }, [date, range]);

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

  // The timeline scrolls sideways before an hour gets narrower than this,
  // so a bar keeps room for its time and party size.
  const HOUR_MIN_WIDTH = 40;
  const trackMinWidth =
    range === "month" ? 900 : range === "day" ? Math.max(640, 88 + (endHour - startHour) * HOUR_MIN_WIDTH) : 640;
  // The width the bars are drawn in, for telling which marks would cover
  // each other (stackLanes). Before the first measurement: the least it gets.
  const [timelineRef, timelineWidth] = useElementWidth<HTMLDivElement>();
  const trackPx = Math.max(timelineWidth, trackMinWidth) - 88;
  // In the week and the month a visit is a mark of at least 8 px (min-w-2).
  const MARK_MIN_PX = range === "day" ? 0 : 8;

  const isToday = range === "day" && fromStr === todayStr;
  const summary =
    (isToday ? "Heute · " : "") +
    `${rangeRes.length} Reservierungen · ${utilization}% ausgelastet`;

  // What is closed or open at other times in the shown range, as the other
  // views say it. One day:
  // the weekly rest day (no shift on that weekday, while the restaurant has
  // shifts at all) or a day entered as closed, with its reason. Week and
  // month: the entered closed days that fall into the range.
  const closedNotes = useMemo(() => {
    // The same day entered twice is said once.
    if (range !== "day") return [...new Set(closuresInRange(closures, fromStr, toStr).map(closureSentence))];
    const special = specialDayOn(closures, fromStr);
    if (special) return [specialDayLabel(special)];
    const active = shifts.filter((s) => s.isActive);
    return active.length > 0 && !active.some((s) => s.dayOfWeek === dayOfWeek) ? [closedLabel(null)] : [];
  }, [range, closures, fromStr, toStr, shifts, dayOfWeek]);

  // x-axis tick labels
  const ticks = useMemo<{ label: string; leftPct: number; align?: "start" | "end" | "center" }[]>(() => {
    if (range === "day") {
      const hours = Array.from(
        { length: endHour - startHour + 1 },
        (_, i) => startHour + i,
      );
      return hours.map((h, i) => ({
        label: String(h),
        leftPct: ((h - startHour) * 60) / totalMinutes * 100,
        // The first and the last hour sit on the edge of the track.
        align: i === 0 ? ("start" as const) : i === hours.length - 1 ? ("end" as const) : ("center" as const),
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
    <div className="flex flex-col h-full min-h-0 min-w-0">
      {/* ── Navigation bar ──────────────────────────────────────── */}
      <CalendarNav
        label={rangeLabel}
        shortLabel={rangeLabelShort}
        prevLabel={range === "day" ? "Vorheriger Tag" : range === "week" ? "Vorherige Woche" : "Vorheriger Monat"}
        nextLabel={range === "day" ? "Nächster Tag" : range === "week" ? "Nächste Woche" : "Nächster Monat"}
        onPrev={prev}
        onNext={next}
        onToday={() => onDateChange(todayAsLocalDate())}
      >
        <Segmented label="Zeitraum der Belegung" options={RANGES} value={range} onChange={setRange} />
      </CalendarNav>

      {/* Scrolls up and down only. Sideways only the timeline below moves,
          so the heading and the table names stay where they are. */}
      <div
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden rounded-lg bg-[var(--color-surface-container-lowest)]"
        style={{ boxShadow: "var(--shadow-ambient)" }}
      >
        {loading ? (
          <div className="flex items-center justify-center h-64">
            <Loader2 className="w-5 h-5 animate-spin text-[var(--color-outline)]" />
          </div>
        ) : loadError ? (
          <CalendarLoadError message={loadError} onRetry={() => setRetry((n) => n + 1)} />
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
                {closedNotes.map((note) => (
                  <p key={note} className="text-xs italic text-[var(--color-on-surface-variant)] mt-0.5 break-words">
                    {note}
                  </p>
                ))}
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
                <div ref={timelineRef} style={{ minWidth: trackMinWidth }}>
                  {/* X-axis header */}
                  <div className="grid grid-cols-[88px_minmax(0,1fr)] mb-2">
                    <div className="sticky left-0 z-10 bg-[var(--color-surface-container-low)]" />
                    <div className="relative h-5">
                      {ticks.map((t, i) => (
                        <span
                          key={i}
                          className={cn(
                            "absolute text-[11px] font-medium text-[var(--color-on-surface-variant)]",
                            t.align === "start" ? "" : t.align === "end" ? "-translate-x-full" : "-translate-x-1/2",
                          )}
                          style={{ left: `${t.leftPct}%`, top: 0 }}
                        >
                          {t.label}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Rows */}
                  <div className="space-y-1.5">
                    {[
                      ...(resByTable.has(NO_TABLE_ROW) ? [{ id: NO_TABLE_ROW, name: "Ohne Tisch" }] : []),
                      ...sortedTables,
                    ].map((t) => {
                      const list = resByTable.get(t.id) || [];
                      const spans = spansByTable.get(t.id);
                      const bars = new Map<string, { leftPct: number; widthPct: number }>();
                      for (const r of list) {
                        const span = spans?.get(r.id);
                        const bar = span ? reservationBar(r, span) : null;
                        if (bar) bars.set(r.id, bar);
                      }
                      // Marks that would cover each other are stacked in lanes:
                      // parties without a table at the same time, and visits
                      // close together in the week and the month (AO2-08).
                      const lanes = stackLanes(
                        [...bars].map(([id, bar]) => ({
                          id,
                          start: (bar.leftPct / 100) * trackPx,
                          end: ((bar.leftPct + bar.widthPct) / 100) * trackPx,
                        })),
                        MARK_MIN_PX,
                      );
                      return (
                        <div
                          key={t.id}
                          className="grid grid-cols-[88px_minmax(0,1fr)] items-center"
                        >
                          <div
                            className="sticky left-0 z-10 self-stretch flex items-center bg-[var(--color-surface-container-low)] text-xs font-medium text-[var(--color-on-surface)] pr-2"
                            title={t.name}
                          >
                            <span className="truncate">{t.name}</span>
                          </div>
                          {/* 24 px a lane with a mouse, 44 px where a finger does the pointing. */}
                          <div
                            className="relative isolate overflow-hidden h-[calc(var(--lanes)*1.5rem)] pointer-coarse:h-[calc(var(--lanes)*2.75rem)] rounded-sm bg-[var(--color-surface-container)]/60"
                            style={{ "--lanes": lanes.count } as CSSProperties}
                          >
                            {/* Grid lines */}
                            {gridLines.map((leftPct, i) => (
                              <span
                                key={i}
                                className="absolute top-0 bottom-0 w-px bg-[var(--color-surface-container-high)]/70 pointer-events-none"
                                style={{ left: `${leftPct}%` }}
                              />
                            ))}
                            {/* Reservations */}
                            {list.map((r) => {
                              const span = spans?.get(r.id);
                              const bar = bars.get(r.id);
                              if (!span || !bar) return null;
                              const lane = lanes.laneOf.get(r.id) ?? 0;
                              const tables = tableLabel(r);
                              const combined = tablesOf(r).length > 1;
                              const time = (r.time || "").slice(0, 5);
                              // A visit that is over says when it ended; one that was
                              // over before its planned time says so in words.
                              const ended = span.actual ? minuteToTime(span.end) : null;
                              const endedEarly = span.actual && span.end <= timeToMinutes(r.time);
                              const title = `${shortDate(r.date)} ${time}${ended && !endedEarly ? ` bis ${ended}` : ""} · ${guestName(
                                r,
                              )} · ${r.partySize} ${r.partySize === 1 ? "Person" : "Personen"}${
                                combined ? ` · Tische ${tables}` : ""
                              }${endedEarly ? ` · beendet um ${ended}` : ""}`;
                              // Wide enough for "19:30 · 2P" at the narrowest the track gets.
                              const showLabel =
                                range === "day" &&
                                (bar.widthPct / 100) * (endHour - startHour) * HOUR_MIN_WIDTH >= 56;
                              return (
                                <button
                                  key={r.id}
                                  type="button"
                                  onClick={() => {
                                    setSelectedDate(r.date);
                                    openReservationDetail(r.id);
                                  }}
                                  title={title}
                                  aria-label={title}
                                  // In the day a bar is exactly as wide as its time. It
                                  // has no padding of its own, which kept a short visit
                                  // 8 px wide and pushed it into the next one. In the
                                  // week and the month a day is a few dozen pixels, and
                                  // a bar is a mark of at least 8 px, or nobody saw it.
                                  // A bar cannot be wider than that, so on a touch
                                  // screen a narrow one also takes taps 18 px to its left
                                  // and right, underneath every other bar of the row.
                                  className={cn(
                                    "absolute rounded-sm transition-opacity hover:opacity-80 cursor-pointer flex items-center",
                                    lanes.count === 1 && "top-0 bottom-0",
                                    "pointer-coarse:before:absolute pointer-coarse:before:inset-y-0 pointer-coarse:before:-inset-x-[18px] pointer-coarse:before:-z-10 pointer-coarse:before:content-['']",
                                    range !== "day" && "min-w-2",
                                  )}
                                  style={{
                                    left: `${bar.leftPct}%`,
                                    width: `${bar.widthPct}%`,
                                    ...(lanes.count > 1
                                      ? {
                                          top: `calc(${lane} * 100% / ${lanes.count} + 1px)`,
                                          height: `calc(100% / ${lanes.count} - 2px)`,
                                        }
                                      : {}),
                                    backgroundColor: statusColor[r.status],
                                  }}
                                >
                                  {showLabel && (
                                    <span className="min-w-0 px-1 text-[10px] font-semibold text-white whitespace-nowrap truncate">
                                      {time} ·{" "}
                                      {r.partySize}P
                                      {combined ? ` · ${tables}` : ""}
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
