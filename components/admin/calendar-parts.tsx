"use client";

/**
 * What the calendar views (day, week, month, occupancy) share: the bar with
 * the arrows and "Heute", the segmented switch, and the time grid of one day.
 * The rules for the axis and for placing entries are in lib/calendar-layout.ts.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { addDaysStr, minuteOfDayInTz, todayStr } from "@/lib/dates";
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
import { tableWords } from "@/components/admin/reservation-format";
import { AWAITS_PAYMENT_LABEL } from "@/lib/reservation-status";
import type { Guest, ReservationStatus } from "@/lib/types";
import { GuestSigns, guestSignsText, useNoShowWarnAfter } from "@/components/admin/guest-facts";

/* ── Data ─────────────────────────────────────────────────────────── */

/** A reservation as the week route returns it (the fields the calendars use). */
export interface CalendarReservation {
  id: string;
  date: string;
  time: string;
  partySize: number;
  durationMinutes: number;
  status: ReservationStatus;
  /** "payment": the guest is still paying, the table is only held. */
  waitingFor?: string | null;
  tableId?: string | null;
  /** Every table of the reservation; two or more for a combination. */
  tableIds?: string[];
  tableNames?: string[];
  guest: (Pick<Guest, "firstName" | "lastName"> & Partial<Guest>) | null;
  table: { name: string } | null;
  /** When the row last changed (ISO); stands in for `completedAt` on older visits. */
  updatedAt?: string | null;
  /** When the visit was completed (ISO); null for visits completed before it was recorded. */
  completedAt?: string | null;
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
 * The special days the restaurant entered (closed, or open at other times),
 * for marking them in the calendar: the ones ahead and those of the last two years. The
 * route asks for `settings.read`; a role without it gets an empty list and no
 * request is made. A request that fails before any list arrived is reported
 * (`failed`): unmarked days would read as "open". A failed refresh keeps
 * the list that is on screen.
 */
/**
 * Shown instead of a view whose reservations did not load. Without it the
 * week called every day "Geschlossen" (no opening hours had arrived), the
 * month was empty and the occupancy read "0 Reservierungen": a failed load
 * is not a day without guests.
 */
export function CalendarLoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center justify-center gap-4 h-64 px-6 text-center">
      <p className="text-sm text-[var(--color-on-surface)] max-w-sm">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="h-11 px-5 rounded-[6px] text-sm font-medium bg-[var(--color-surface-container-high)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-highest)] transition-colors"
      >
        Erneut versuchen
      </button>
    </div>
  );
}

export interface ClosuresState {
  closures: CalendarClosure[];
  /** No list has arrived and the last request failed. */
  failed: boolean;
  retrying: boolean;
  retry: () => void;
}

/** How far back the calendar knows the closed days. */
const CLOSURES_LOOK_BACK_DAYS = 730;

function useClosuresLoader(enabled: boolean): ClosuresState {
  const { can } = useAccess();
  const allowed = enabled && can("settings.read");
  // Somebody adding or removing a closed day arrives as a settings event.
  const tick = useRealtimeTick(["settings"]);
  const [closures, setClosures] = useState<CalendarClosure[]>([]);
  const [failed, setFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const loadedRef = useRef(false);
  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;
    // With `from` the route also lists closed days that are over: the
    // calendar goes back in time, and a closed day of last month is still a
    // closed day there (AO2-06). Two years cover every week somebody looks up.
    const from = addDaysStr(todayStr(), -CLOSURES_LOOK_BACK_DAYS);
    fetch(`/api/admin/shifts/closures?from=${from}`, { credentials: "include" })
      .then((res) => {
        if (!res.ok) throw new Error(String(res.status));
        return res.json();
      })
      .then((rows: unknown) => {
        if (cancelled) return;
        if (!Array.isArray(rows)) throw new Error("shape");
        loadedRef.current = true;
        setClosures(rows as CalendarClosure[]);
        setFailed(false);
      })
      .catch(() => {
        if (!cancelled && !loadedRef.current) setFailed(true);
      })
      .finally(() => {
        if (!cancelled) setRetrying(false);
      });
    return () => {
      cancelled = true;
    };
  }, [allowed, tick, attempt]);
  const retry = useCallback(() => {
    setRetrying(true);
    setAttempt((n) => n + 1);
  }, []);
  return { closures, failed, retrying, retry };
}

const ClosuresContext = createContext<ClosuresState | null>(null);

/**
 * Loads the closed days once for the calendar page, so that the page can say
 * when they did not load and the views below it mark the same days.
 */
export function ClosuresProvider({ children }: { children: ReactNode }) {
  const state = useClosuresLoader(true);
  return <ClosuresContext.Provider value={state}>{children}</ClosuresContext.Provider>;
}

/** The closed days and whether they loaded; inside a `ClosuresProvider` the shared ones. */
export function useClosuresState(): ClosuresState {
  const shared = useContext(ClosuresContext);
  const own = useClosuresLoader(shared === null);
  return shared ?? own;
}

export function useClosures(): CalendarClosure[] {
  return useClosuresState().closures;
}

/** One line for the calendar page while the closed days are unknown. */
export function ClosuresLoadHint() {
  const { failed, retrying, retry } = useClosuresState();
  if (!failed) return null;
  return (
    <div
      role="alert"
      data-testid="closures-error"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-[var(--color-on-surface)]"
    >
      <p className="min-w-0">
        Die besonderen Tage konnten nicht geladen werden. Der Kalender zeigt geschlossene Tage und Sonderöffnungen deshalb nicht an.
      </p>
      <button
        type="button"
        disabled={retrying}
        onClick={retry}
        className="min-h-9 [@media(pointer:coarse)]:min-h-11 font-medium text-[var(--color-primary)] hover:underline disabled:opacity-60"
      >
        Erneut versuchen
      </button>
    </div>
  );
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
                ? "bg-[var(--color-surface-container-lowest)] text-[var(--color-on-surface)]"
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

const COARSE_POINTER = "(pointer: coarse)";

function watchPointer(onChange: () => void): () => void {
  const query = window.matchMedia(COARSE_POINTER);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** True where a finger does the pointing (phone, tablet). False on the server. */
export function useCoarsePointer(): boolean {
  return useSyncExternalStore(
    watchPointer,
    () => window.matchMedia(COARSE_POINTER).matches,
    () => false,
  );
}

/* ── The time grid ────────────────────────────────────────────────── */

/**
 * How large the time grid is drawn. With a mouse an hour is 48 px and a
 * stacked entry one line of text. A finger needs about 44 px to hit an entry,
 * so on touch screens the grid is twice as tall: the same picture, the same
 * entries in the same places, and every one of them a target of 44 px.
 */
export interface GridScale {
  pxPerMinute: number;
  /** Height of one stacked line in the week (small type) and in the day. */
  rowWeek: number;
  rowDay: number;
  /** Least height of a block, however short the reservation is. */
  minBlock: number;
  /** Width of the "+n" counter, which is a tap target of its own. */
  moreWidth: number;
}

const SCALE_FINE: GridScale = { pxPerMinute: 0.8, rowWeek: 20, rowDay: 24, minBlock: 24, moreWidth: 28 };
// 46 px a line is 44 px for the entry and the hairline to the next one, and
// at 1.6 px a minute still less than half an hour: reservations on the hour
// and on the half hour stay below each other in one column, as with a mouse.
const SCALE_COARSE: GridScale = { pxPerMinute: 1.6, rowWeek: 46, rowDay: 46, minBlock: 44, moreWidth: 44 };

/** The scale of the time grid for the device in front of the user. */
export function useGridScale(): GridScale {
  return useCoarsePointer() ? SCALE_COARSE : SCALE_FINE;
}

/** 1170 → "19:30" */
export const minutesToClock = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

/** Room above the first hour line, so that its label is not cut in half. */
export const GRID_TOP = 10;
/** Width of the column with the hour labels. */
export const TIME_COLUMN = 60;

/** Day view: blocks stay side by side while each keeps this width. */
const DAY_BLOCK_MIN = 140;
/** Day view: narrowest line of a stacked entry (time and name). */
export const DAY_LANE_MIN = 110;

/** Line height of the first line of a stacked entry: time and name. */
const TITLE_WEEK = 18;
const TITLE_DAY = 22;

export function gridHeight(axis: AxisRange, scale: GridScale): number {
  return GRID_TOP + (axis.endHour - axis.startHour) * 60 * scale.pxPerMinute;
}

function yOf(minute: number, axis: AxisRange, scale: GridScale): number {
  return GRID_TOP + (minute - axis.startHour * 60) * scale.pxPerMinute;
}

/**
 * The minute the time grid opens at (AO2-08): on a range with today in it
 * the hour before now, otherwise the first opening hour of the shifts given
 * (those of the day, or of the week). Null when there is nothing to aim at.
 */
export function openingMinute(opts: {
  isToday: boolean;
  nowMinute: number;
  shifts: readonly { startTime: string; isActive?: boolean }[];
}): number | null {
  if (opts.isToday) return Math.max(0, opts.nowMinute - 60);
  const starts = opts.shifts.filter((s) => s.isActive !== false).map((s) => timeToMinutes(s.startTime));
  return starts.length > 0 ? Math.min(...starts) : null;
}

/**
 * Scrolls the time grid to `minute` once per `key` (the range shown), as soon
 * as the grid is drawn (`minute` is null until then). On a touch screen the
 * grid is twice as tall and opened at its top, hours before the service; a
 * refresh in the background or the user's own scrolling is left alone.
 */
export function useOpenAtMinute(
  scroller: HTMLElement | null,
  key: string,
  minute: number | null,
  axis: AxisRange,
  scale: GridScale,
) {
  const done = useRef("");
  useEffect(() => {
    if (!scroller || minute === null || done.current === key) return;
    done.current = key;
    const target = Math.min(Math.max(minute, axis.startHour * 60), axis.endHour * 60);
    // The sticky header sits above the grid inside the scroller, so the hour
    // line ends up right below it; GRID_TOP keeps its label whole.
    scroller.scrollTo({ top: Math.max(0, yOf(target, axis, scale) - GRID_TOP) });
  }, [scroller, key, minute, axis, scale]);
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
export function layoutOptions(view: "week" | "day", width: number, scale: GridScale): LayoutOptions {
  if (view === "week") {
    return {
      maxColumns: Math.max(1, Math.floor(width / 70)),
      stackedLanes: Math.max(1, Math.floor(width / 110)),
      titleMinutes: scale.rowWeek / scale.pxPerMinute,
    };
  }
  return {
    maxColumns: Math.max(1, Math.floor(width / DAY_BLOCK_MIN)),
    stackedLanes: Infinity,
    titleMinutes: scale.rowDay / scale.pxPerMinute,
  };
}

export function placeDay(
  view: "week" | "day",
  reservations: readonly CalendarReservation[],
  width: number,
  scale: GridScale,
): PlacedEntry<CalendarReservation>[] {
  return layoutDay(reservations, layoutOptions(view, width, scale));
}

/** The column with the hour labels. Stays in place when the grid scrolls sideways. */
export function TimeLabels({ axis, scale }: { axis: AxisRange; scale: GridScale }) {
  return (
    <div className="sticky left-0 z-[25] bg-[var(--color-surface-container-lowest)] border-r border-[var(--color-surface-container)]">
      {hoursOf(axis).map((h) => (
        <div
          key={h}
          className="absolute w-full text-right pr-2 text-[10px] font-medium text-[var(--color-on-surface-variant)] -translate-y-1/2 whitespace-nowrap"
          style={{ top: `${yOf(h * 60, axis, scale)}px` }}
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
  /** How large the grid is drawn (useGridScale). */
  scale: GridScale;
  isToday: boolean;
  /** The restaurant's minute of the day, for the red line on today's column. */
  nowMinute: number;
  onOpen: (id: string) => void;
  /** Enter a reservation at this minute of the day: a click on free time. */
  onNew?: (minute: number) => void;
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
  scale,
  isToday,
  nowMinute,
  onOpen,
  onNew,
  onMore,
  className,
}: DayColumnProps) {
  const warnAfter = useNoShowWarnAfter();
  /** The half hour under the mouse. */
  const [aimed, setAimed] = useState<number | null>(null);
  const minuteAt = (e: MouseEvent<HTMLElement>) => {
    const y = e.clientY - e.currentTarget.getBoundingClientRect().top - GRID_TOP;
    const minute = axis.startHour * 60 + Math.floor(y / scale.pxPerMinute / 30) * 30;
    return Math.min(Math.max(minute, axis.startHour * 60), axis.endHour * 60 - 30);
  };
  const dense = view === "week";
  const row = dense ? scale.rowWeek : scale.rowDay;
  const titleLine = dense ? TITLE_WEEK : TITLE_DAY;
  const axisStart = axis.startHour * 60;
  const axisEnd = axis.endHour * 60;

  return (
    <div className={cn("relative", isToday && "bg-[var(--color-primary)]/[0.03]", className)}>
      {/* Hour lines */}
      {hoursOf(axis).map((h) => (
        <div
          key={h}
          className="absolute w-full border-t border-[var(--color-surface-container-low)]"
          style={{ top: `${yOf(h * 60, axis, scale)}px` }}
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
            style={{ top: `${yOf(start, axis, scale)}px`, height: `${(end - start) * scale.pxPerMinute}px` }}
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
          style={{ top: `${yOf(nowMinute, axis, scale)}px` }}
        >
          <div className="flex items-center -translate-y-1/2">
            <div className="w-2 h-2 rounded-full bg-[var(--color-error)] -ml-1 flex-shrink-0" />
            <div className="flex-1 h-[2px] bg-[var(--color-error)]" />
          </div>
        </div>
      )}

      {/* Free time: a click enters a reservation there. The button in the
          header does the same for the keyboard. */}
      {onNew && (
        <div
          data-free-time
          className="absolute inset-0 cursor-pointer"
          onMouseMove={(e) => setAimed(minuteAt(e))}
          onMouseLeave={() => setAimed(null)}
          onClick={(e) => onNew(minuteAt(e))}
        >
          {aimed !== null && (
            <span
              className="absolute left-0.5 right-0.5 rounded-md px-1.5 text-[11px] font-medium text-[var(--color-primary)] bg-[var(--color-primary)]/10 pointer-events-none pointer-coarse:hidden"
              style={{ top: `${yOf(aimed, axis, scale)}px`, height: `${30 * scale.pxPerMinute}px`, lineHeight: `${30 * scale.pxPerMinute}px` }}
            >
              + {minutesToClock(aimed)}
            </span>
          )}
        </div>
      )}

      {/* Reservations */}
      {placed.map((p) => {
        const r = p.entry;
        const name = guestName(r);
        const tables = tableLabel(r);
        const time = (r.time || "").slice(0, 5);
        const top = yOf(p.start, axis, scale);
        const length = (Math.min(p.end, axisEnd) - p.start) * scale.pxPerMinute;
        // A stacked line leaves a hairline to the next one; a block is at least one line high.
        const height = p.stacked ? Math.max(length - 2, row - 2) : Math.max(length, scale.minBlock);
        const leftPct = (p.lane / p.lanes) * 100;
        const widthPct = (p.span / p.lanes) * 100;
        // On one line the name comes first; persons and table join it only
        // where the day view has room for all three.
        const inlineDetail = !dense && height < 40 && (width * p.span) / p.lanes >= 260;
        const persons = dense ? `${r.partySize}P` : `${r.partySize} ${r.partySize === 1 ? "Person" : "Personen"}`;
        const waits = r.waitingFor === "payment" ? AWAITS_PAYMENT_LABEL : "";
        const detail = waits || `${persons}${tables ? `, ${tableWords(tables)}` : ""}`;
        const describe = `${time} ${name}, ${r.partySize} ${r.partySize === 1 ? "Person" : "Personen"}${
          tables ? `, ${tables.includes("+") ? "Tische" : "Tisch"} ${tables}` : ", kein Tisch"
        }${[waits, guestSignsText(r.guest, warnAfter)].filter(Boolean).map((s) => `, ${s}`).join("")}`;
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
              className="block w-full h-full rounded-md overflow-hidden text-left hover:brightness-95 cursor-pointer"
              style={{
                borderLeft: `3px solid ${statusColor[r.status]}`,
                backgroundColor: statusBg[r.status],
              }}
            >
              {p.stacked ? (
                <span className={cn("flex flex-col h-full pointer-coarse:pt-1.5", dense ? "px-1.5" : "px-2")}>
                  <span
                    className={cn("flex items-baseline min-w-0", dense ? "gap-1" : "gap-1.5", p.more > 9 ? "pr-7" : p.more > 0 && "pr-5")}
                    style={{ lineHeight: `${titleLine}px` }}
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
                    <GuestSigns guest={r.guest} className="self-center" />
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
                      "flex items-center gap-1 font-medium text-[var(--color-on-surface)] leading-tight min-w-0",
                      dense ? "text-[11px]" : "text-sm",
                    )}
                  >
                    <span className="truncate">{name}</span>
                    <GuestSigns guest={r.guest} />
                  </span>
                  {height > (dense ? 50 : 60) && (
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
                // On a touch screen the counter is a target of its own, 44 px
                // each way; the number stays at the end of the first line.
                className="absolute top-0 right-0 flex items-start justify-end rounded-r-md pr-1.5 pointer-coarse:pt-1.5 text-[11px] font-bold text-[var(--color-primary)] hover:underline cursor-pointer"
                style={{ width: `${scale.moreWidth}px`, height: `${row - 2}px`, lineHeight: `${titleLine}px` }}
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
