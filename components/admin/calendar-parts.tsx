"use client";

/**
 * What the calendar views (day, week, month, occupancy) share: the bar with
 * the arrows and "Heute", the segmented switch, and the time grid of one day.
 * The rules for the axis and for placing entries are in lib/calendar-layout.ts.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { minuteOfDayInTz } from "@/lib/dates";
import { useAccess } from "@/components/access-provider";
import { useRealtimeTick } from "@/lib/realtime-client";
import type { CalendarClosure } from "@/lib/calendar-closures";
import {
  layoutDay,
  tableLabel,
  timeToMinutes,
  type AxisRange,
  type LayoutOptions,
  type PlacedEntry,
} from "@/lib/calendar-layout";
import type { ReservationStatus } from "@/lib/types";

/* ── Data ─────────────────────────────────────────────────────────── */

/** A reservation as the week route returns it (the fields the calendars use). */
export interface CalendarReservation {
  id: string;
  date: string;
  time: string;
  partySize: number;
  durationMinutes: number;
  status: ReservationStatus;
  tableId?: string | null;
  /** Every table of the reservation; two or more for a combination. */
  tableIds?: string[];
  tableNames?: string[];
  guest: { firstName: string; lastName: string } | null;
  table: { name: string } | null;
  /** When the row last changed (ISO); for a completed visit, when it was completed. */
  updatedAt?: string | null;
}

export interface CalendarShift {
  dayOfWeek: number; // 0 = Monday … 6 = Sunday
  name: string;
  startTime: string; // "HH:MM:SS"
  endTime: string;
  isActive: boolean;
}

export const statusColor: Record<ReservationStatus, string> = {
  pending: "var(--color-status-pending)",
  confirmed: "var(--color-status-confirmed)",
  seated: "var(--color-status-seated)",
  completed: "var(--color-status-completed)",
  cancelled: "var(--color-status-cancelled)",
  no_show: "var(--color-status-no-show)",
};

export const statusBg: Record<ReservationStatus, string> = {
  pending: "#fff8e1",
  confirmed: "#e8f5e9",
  seated: "#e3f2fd",
  completed: "var(--color-surface-container-low)",
  cancelled: "var(--color-surface-container-low)",
  no_show: "#fde8e8",
};

export function guestName(r: { guest: { firstName: string; lastName: string } | null }): string {
  return r.guest ? `${r.guest.firstName} ${r.guest.lastName}`.trim() || "Gast" : "Gast";
}

/** Cancelled and no-show reservations are not drawn in any calendar view. */
export function isDrawn(r: { status: ReservationStatus }): boolean {
  return r.status !== "cancelled" && r.status !== "no_show";
}

/**
 * The closed days the restaurant entered ("Geschlossene Tage"), for marking
 * them in the calendar. The route lists the ones that are not over yet and
 * asks for `settings.read`; a role without it gets an empty list and no
 * request is made. A failed request leaves the calendar as it is: the days
 * are then simply not marked.
 */
export function useClosures(): CalendarClosure[] {
  const { can } = useAccess();
  const allowed = can("settings.read");
  // Somebody adding or removing a closed day arrives as a settings event.
  const tick = useRealtimeTick(["settings"]);
  const [closures, setClosures] = useState<CalendarClosure[]>([]);
  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;
    fetch("/api/admin/shifts/closures", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : []))
      .then((rows: unknown) => {
        if (!cancelled && Array.isArray(rows)) setClosures(rows as CalendarClosure[]);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [allowed, tick]);
  return closures;
}

/* ── Controls ─────────────────────────────────────────────────────── */

// 36 px with a mouse, 44 px where a finger does the pointing.
const CONTROL_HEIGHT = "h-9 [@media(pointer:coarse)]:h-11";

const NAV_BUTTON = cn(
  CONTROL_HEIGHT,
  "w-9 [@media(pointer:coarse)]:w-11 flex-shrink-0 rounded-md flex items-center justify-center",
  "text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors",
);

interface CalendarNavProps {
  label: string;
  /** A shorter label for narrow screens. */
  shortLabel?: string;
  prevLabel: string;
  nextLabel: string;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
  /** Extra controls in front of "Heute". */
  children?: ReactNode;
}

/** Arrows, the name of the shown range and "Heute". Wraps instead of overflowing. */
export function CalendarNav({
  label,
  shortLabel,
  prevLabel,
  nextLabel,
  onPrev,
  onNext,
  onToday,
  children,
}: CalendarNavProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2 flex-shrink-0">
      <div className="flex items-center gap-1 min-w-0">
        <button type="button" onClick={onPrev} aria-label={prevLabel} className={NAV_BUTTON}>
          <ChevronLeft className="w-4 h-4" />
        </button>
        <button type="button" onClick={onNext} aria-label={nextLabel} className={NAV_BUTTON}>
          <ChevronRight className="w-4 h-4" />
        </button>
        <span
          aria-live="polite"
          className="font-display text-sm font-semibold text-[var(--color-on-surface)] ml-2 min-w-0"
        >
          {shortLabel ? (
            <>
              <span className="sm:hidden">{shortLabel}</span>
              <span className="hidden sm:inline">{label}</span>
            </>
          ) : (
            label
          )}
        </span>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 ml-auto">
        {children}
        <button
          type="button"
          onClick={onToday}
          className={cn(
            CONTROL_HEIGHT,
            "px-3 rounded-md text-sm font-medium bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)] transition-colors",
          )}
        >
          Heute
        </button>
      </div>
    </div>
  );
}

interface SegmentedProps<T extends string> {
  /** What the switch chooses, for screen readers. */
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  /** "tabs" switches the view below it, "toggle" changes an option of the view. */
  kind?: "tabs" | "toggle";
  /** Fill the row on narrow screens, every option the same width. */
  stretch?: boolean;
  className?: string;
}

/** One choice out of a few, as a row of plain buttons. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  kind = "toggle",
  stretch = false,
  className,
}: SegmentedProps<T>) {
  return (
    <div
      role={kind === "tabs" ? "tablist" : "group"}
      aria-label={label}
      className={cn(
        "rounded-lg bg-[var(--color-surface-container)] p-0.5",
        stretch ? "flex sm:inline-flex" : "inline-flex",
        className,
      )}
    >
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            {...(kind === "tabs" ? { role: "tab", "aria-selected": selected } : { "aria-pressed": selected })}
            onClick={() => onChange(o.value)}
            className={cn(
              "min-h-8 [@media(pointer:coarse)]:min-h-11 px-3 rounded-md text-sm font-medium whitespace-nowrap transition-colors",
              stretch && "flex-1 sm:flex-none max-sm:px-1",
              selected
                ? "bg-[var(--color-surface-container-lowest)] text-[var(--color-on-surface)] shadow-sm"
                : "text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/* ── Measuring and the clock ──────────────────────────────────────── */

/** The width of an element, kept up to date. Attach the returned ref. */
export function useElementWidth<T extends HTMLElement>(): [(el: T | null) => void, number] {
  const [width, setWidth] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: T | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el) return;
    setWidth(el.clientWidth);
    observer.current = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.current.observe(el);
  }, []);
  return [ref, width];
}

/** The restaurant's minute of the day, updated while the view is open. */
export function useRestaurantMinute(): number {
  const [minute, setMinute] = useState(() => minuteOfDayInTz(new Date()));
  useEffect(() => {
    const timer = setInterval(() => setMinute(minuteOfDayInTz(new Date())), 30_000);
    return () => clearInterval(timer);
  }, []);
  return minute;
}

/* ── The time grid ────────────────────────────────────────────────── */

export const PX_PER_MINUTE = 0.8;
/** Room above the first hour line, so that its label is not cut in half. */
export const GRID_TOP = 10;
/** Width of the column with the hour labels. */
export const TIME_COLUMN = 60;

/** Day view: blocks stay side by side while each keeps this width. */
const DAY_BLOCK_MIN = 140;
/** Day view: narrowest line of a stacked entry (time and name). */
export const DAY_LANE_MIN = 110;

/** Height of one stacked line: small type in the week, normal type in the day. */
const ROW_WEEK = 20;
const ROW_DAY = 24;

export function gridHeight(axis: AxisRange): number {
  return GRID_TOP + (axis.endHour - axis.startHour) * 60 * PX_PER_MINUTE;
}

function yOf(minute: number, axis: AxisRange): number {
  return GRID_TOP + (minute - axis.startHour * 60) * PX_PER_MINUTE;
}

function hoursOf(axis: AxisRange): number[] {
  return Array.from({ length: axis.endHour - axis.startHour }, (_, i) => axis.startHour + i);
}

/**
 * How the entries of a day are placed in a column `width` px wide.
 * Week: blocks side by side while each keeps about 70 px, otherwise one line
 * per entry and "+n" for what starts at the same moment. Day: every entry is
 * drawn; the view widens the grid when the lines need more room.
 */
export function layoutOptions(view: "week" | "day", width: number): LayoutOptions {
  if (view === "week") {
    return {
      maxColumns: Math.max(1, Math.floor(width / 70)),
      stackedLanes: Math.max(1, Math.floor(width / 110)),
      titleMinutes: ROW_WEEK / PX_PER_MINUTE,
    };
  }
  return {
    maxColumns: Math.max(1, Math.floor(width / DAY_BLOCK_MIN)),
    stackedLanes: Infinity,
    titleMinutes: ROW_DAY / PX_PER_MINUTE,
  };
}

export function placeDay(
  view: "week" | "day",
  reservations: readonly CalendarReservation[],
  width: number,
): PlacedEntry<CalendarReservation>[] {
  return layoutDay(reservations, layoutOptions(view, width));
}

/** The column with the hour labels. Stays in place when the grid scrolls sideways. */
export function TimeLabels({ axis }: { axis: AxisRange }) {
  return (
    <div className="sticky left-0 z-[25] bg-[var(--color-surface-container-lowest)] border-r border-[var(--color-surface-container)]">
      {hoursOf(axis).map((h) => (
        <div
          key={h}
          className="absolute w-full text-right pr-2 text-[10px] font-medium text-[var(--color-on-surface-variant)] -translate-y-1/2 whitespace-nowrap"
          style={{ top: `${yOf(h * 60, axis)}px` }}
        >
          {h} Uhr
        </div>
      ))}
    </div>
  );
}

interface DayColumnProps {
  view: "week" | "day";
  placed: readonly PlacedEntry<CalendarReservation>[];
  /** The active shifts of this weekday. */
  shifts: readonly CalendarShift[];
  axis: AxisRange;
  /** Width of the column in px; decides how much of an entry fits on its line. */
  width: number;
  isToday: boolean;
  /** The restaurant's minute of the day, for the red line on today's column. */
  nowMinute: number;
  onOpen: (id: string) => void;
  /** Opens the whole day; "+n" calls it. */
  onMore?: () => void;
  className?: string;
}

/** One day on the time grid: hour lines, opening hours, the time line, the entries. */
export function DayColumn({
  view,
  placed,
  shifts,
  axis,
  width,
  isToday,
  nowMinute,
  onOpen,
  onMore,
  className,
}: DayColumnProps) {
  const dense = view === "week";
  const row = dense ? ROW_WEEK : ROW_DAY;
  const axisStart = axis.startHour * 60;
  const axisEnd = axis.endHour * 60;

  return (
    <div className={cn("relative", isToday && "bg-[var(--color-primary)]/[0.03]", className)}>
      {/* Hour lines */}
      {hoursOf(axis).map((h) => (
        <div
          key={h}
          className="absolute w-full border-t border-[var(--color-surface-container-low)]"
          style={{ top: `${yOf(h * 60, axis)}px` }}
        />
      ))}

      {/* Opening hours */}
      {shifts.map((shift, i) => {
        const start = Math.max(timeToMinutes(shift.startTime), axisStart);
        let end = timeToMinutes(shift.endTime);
        if (end <= timeToMinutes(shift.startTime)) end = 24 * 60;
        end = Math.min(end, axisEnd);
        if (end <= start) return null;
        return (
          <div
            key={i}
            className="absolute left-0 right-0 rounded-sm bg-[var(--color-primary)]/[0.04]"
            style={{ top: `${yOf(start, axis)}px`, height: `${(end - start) * PX_PER_MINUTE}px` }}
          >
            <span className="absolute top-1 left-1.5 right-1 truncate text-[10px] font-medium text-[var(--color-primary)]/60">
              {shift.name}
            </span>
          </div>
        );
      })}

      {/* Current time */}
      {isToday && nowMinute >= axisStart && nowMinute <= axisEnd && (
        <div
          data-now-line
          className="absolute left-0 right-0 z-20 pointer-events-none"
          style={{ top: `${yOf(nowMinute, axis)}px` }}
        >
          <div className="flex items-center -translate-y-1/2">
            <div className="w-2 h-2 rounded-full bg-[var(--color-error)] -ml-1 flex-shrink-0" />
            <div className="flex-1 h-[2px] bg-[var(--color-error)]" />
          </div>
        </div>
      )}

      {/* Reservations */}
      {placed.map((p) => {
        const r = p.entry;
        const name = guestName(r);
        const tables = tableLabel(r);
        const time = (r.time || "").slice(0, 5);
        const top = yOf(p.start, axis);
        const length = (Math.min(p.end, axisEnd) - p.start) * PX_PER_MINUTE;
        // A stacked line leaves a hairline to the next one; a block is at least one line high.
        const height = p.stacked ? Math.max(length - 2, row - 2) : Math.max(length, 24);
        const leftPct = (p.lane / p.lanes) * 100;
        const widthPct = (p.span / p.lanes) * 100;
        // On one line the name comes first; persons and table join it only
        // where the day view has room for all three.
        const inlineDetail = !dense && height < 40 && (width * p.span) / p.lanes >= 260;
        const persons = dense ? `${r.partySize}P` : `${r.partySize} ${r.partySize === 1 ? "Person" : "Personen"}`;
        const detail = `${persons}${tables ? ` · ${tables}` : ""}`;
        const describe = `${time} ${name}, ${r.partySize} ${r.partySize === 1 ? "Person" : "Personen"}${
          tables ? `, ${tables.includes("+") ? "Tische" : "Tisch"} ${tables}` : ", kein Tisch"
        }`;
        const box = {
          top: `${top}px`,
          left: `calc(${leftPct}% + 2px)`,
          width: `calc(${widthPct}% - 4px)`,
        };

        return (
          <div key={r.id} className="absolute z-10" style={{ ...box, height: `${height}px` }}>
            <button
              type="button"
              onClick={() => onOpen(r.id)}
              title={describe}
              aria-label={describe}
              className="block w-full h-full rounded-md overflow-hidden text-left transition-shadow hover:shadow-md cursor-pointer"
              style={{
                borderLeft: `3px solid ${statusColor[r.status]}`,
                backgroundColor: statusBg[r.status],
              }}
            >
              {p.stacked ? (
                <span className={cn("flex flex-col h-full", dense ? "px-1.5" : "px-2")}>
                  <span
                    className={cn("flex items-baseline min-w-0", dense ? "gap-1" : "gap-1.5", p.more > 9 ? "pr-7" : p.more > 0 && "pr-5")}
                    style={{ lineHeight: `${row - 2}px` }}
                  >
                    <span
                      className={cn("font-bold flex-shrink-0", dense ? "text-[10px]" : "text-xs")}
                      style={{ color: statusColor[r.status] }}
                    >
                      {time}
                    </span>
                    <span
                      className={cn(
                        "font-medium text-[var(--color-on-surface)] truncate",
                        dense ? "text-[11px]" : "text-sm",
                      )}
                    >
                      {name}
                    </span>
                    {inlineDetail && (
                      <span className="text-xs text-[var(--color-on-surface-variant)] whitespace-nowrap flex-shrink-0 max-w-[45%] truncate">
                        {detail}
                      </span>
                    )}
                  </span>
                  {height >= 40 && (
                    <span
                      className={cn(
                        "text-[var(--color-on-surface-variant)] truncate",
                        dense ? "text-[10px]" : "text-xs",
                      )}
                    >
                      {detail}
                    </span>
                  )}
                </span>
              ) : (
                <span className={cn("flex flex-col h-full", dense ? "px-1.5 py-1" : "px-2 py-1.5")}>
                  <span
                    className={cn("font-bold", dense ? "text-[10px]" : "text-xs")}
                    style={{ color: statusColor[r.status] }}
                  >
                    {time}
                  </span>
                  <span
                    className={cn(
                      "font-medium text-[var(--color-on-surface)] truncate leading-tight",
                      dense ? "text-[11px]" : "text-sm",
                    )}
                  >
                    {name}
                  </span>
                  {height > 40 && (
                    <span
                      className={cn(
                        "text-[var(--color-on-surface-variant)] truncate",
                        dense ? "text-[10px]" : "text-xs mt-0.5",
                      )}
                    >
                      {detail}
                    </span>
                  )}
                </span>
              )}
            </button>
            {p.more > 0 && (
              <button
                type="button"
                onClick={onMore}
                title={`${p.more} weitere ${p.more === 1 ? "Reservierung" : "Reservierungen"} um diese Zeit`}
                aria-label={`${p.more} weitere ${p.more === 1 ? "Reservierung" : "Reservierungen"} um diese Zeit, Tag öffnen`}
                className="absolute top-0 right-0 w-7 rounded-r-md text-right pr-1.5 text-[11px] font-bold text-[var(--color-primary)] hover:underline cursor-pointer"
                style={{ height: `${row - 2}px`, lineHeight: `${row - 2}px` }}
              >
                +{p.more}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
