"use client";

/**
 * The parts of the booking form that the change of a reservation uses as
 * well: number of guests, calendar, times.
 */
import { useRef } from "react";
import { ChevronLeft, ChevronRight, Minus, Plus } from "lucide-react";
import { formatBookingDate, getBookingStrings, type BookingLang } from "@/lib/booking-i18n";
import { todayStr } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { guestTexts } from "./guest-texts";

/* ── Calendar ────────────────────────────────────────────────────────────── */

export function getDaysInMonth(year: number, month: number) {
  return new Date(year, month + 1, 0).getDate();
}

/** Column of the 1st in a week that starts on Monday (0 = Monday … 6 = Sunday). */
function getFirstDayOfMonth(year: number, month: number) {
  return (new Date(year, month, 1).getDay() + 6) % 7;
}

const PAGE_BUTTON =
  "w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors disabled:opacity-30 disabled:pointer-events-none";

/**
 * One month. A day is free, fully booked (with a line through it, and to be
 * chosen where the guest can wait for a table) or not on offer.
 */
export function MonthCalendar({
  year,
  month,
  onPage,
  canPageBack,
  canPageForward,
  available,
  full,
  fullSelectable,
  value,
  onSelect,
  lang,
}: {
  year: number;
  /** 0 = January */
  month: number;
  onPage: (delta: number) => void;
  canPageBack: boolean;
  canPageForward: boolean;
  available: ReadonlySet<string>;
  full: ReadonlySet<string>;
  fullSelectable: boolean;
  value: string;
  onSelect: (date: string) => void;
  lang: BookingLang;
}) {
  const t = getBookingStrings(lang);
  const today = todayStr();
  const days = useRef<HTMLDivElement>(null);
  const dates = Array.from(
    { length: getDaysInMonth(year, month) },
    (_, i) => `${year}-${String(month + 1).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`,
  );
  const isOffered = (date: string) => date >= today && (available.has(date) || (fullSelectable && full.has(date)));
  // Tab reaches the month once, on the chosen day or the first that can be
  // chosen; the arrow keys go on from there.
  const entry = isOffered(value) && dates.includes(value) ? value : dates.find(isOffered);
  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    const from = dates.indexOf((e.target as HTMLElement).dataset.date ?? "");
    if (!step || from < 0) return;
    e.preventDefault();
    for (let i = from + step; i >= 0 && i < dates.length; i += step) {
      if (!isOffered(dates[i])) continue;
      days.current?.querySelector<HTMLElement>(`[data-date="${dates[i]}"]`)?.focus();
      return;
    }
  }
  return (
    <>
      <div className="flex items-center justify-between mb-2">
        <button type="button" aria-label={t.prevMonth} disabled={!canPageBack} onClick={() => onPage(-1)} className={PAGE_BUTTON}>
          <ChevronLeft className="w-4 h-4" />
        </button>
        <span aria-live="polite" className="font-display text-sm font-semibold text-[var(--color-on-surface)] whitespace-nowrap">
          {t.months[month]} {year}
        </span>
        <button type="button" aria-label={t.nextMonth} disabled={!canPageForward} onClick={() => onPage(1)} className={PAGE_BUTTON}>
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
      <div aria-hidden="true" className="grid grid-cols-7 mb-1">
        {t.daysShort.map((d) => (
          <div key={d} className="text-center text-xs font-semibold text-[var(--color-on-surface-variant)] py-1">
            {d}
          </div>
        ))}
      </div>
      <div ref={days} role="group" aria-label={`${t.months[month]} ${year}`} onKeyDown={onKeyDown} className="grid grid-cols-7 gap-0.5">
        {Array.from({ length: getFirstDayOfMonth(year, month) }).map((_, i) => (
          <div key={`empty-${i}`} />
        ))}
        {dates.map((dateStr, i) => {
          const d = i + 1;
          const isSelected = value === dateStr;
          const isFree = dateStr >= today && available.has(dateStr);
          const isFull = dateStr >= today && !isFree && full.has(dateStr);
          return (
            <button
              key={d}
              type="button"
              aria-label={`${formatBookingDate(dateStr, lang)}${isFull ? `, ${guestTexts(lang).soldOut}` : ""}`}
              aria-pressed={isSelected}
              data-date={dateStr}
              tabIndex={dateStr === entry ? 0 : -1}
              disabled={!isOffered(dateStr)}
              onClick={() => onSelect(dateStr)}
              className={cn(
                "h-11 w-full min-w-0 flex items-center justify-center text-sm rounded-md transition-colors",
                isFull && "line-through",
                isSelected
                  ? "gradient-primary text-[var(--color-on-primary)] font-semibold"
                  : isFree
                    ? "bg-[var(--color-primary-text)]/10 text-[var(--color-primary-text)] font-medium hover:bg-[var(--color-primary-text)]/20"
                    : isFull
                      ? "text-[var(--color-on-surface-variant)] enabled:hover:bg-[var(--color-surface-container)]"
                      : "text-[var(--color-outline)] opacity-40 cursor-not-allowed",
              )}
            >
              {d}
            </button>
          );
        })}
      </div>
    </>
  );
}

/* ── Party size variants (admin "guestCountStyle") ───────────────────────── */

export function PartySizePicker({
  variant,
  value,
  min,
  max,
  onChange,
  t,
  labelledBy,
}: {
  /** The heading above the picker: it names the select and the groups. */
  labelledBy: string;
  variant: "buttons" | "dropdown" | "stepper";
  value: number;
  min: number;
  max: number;
  onChange: (n: number) => void;
  t: ReturnType<typeof getBookingStrings>;
}) {
  const sizes = Array.from({ length: Math.max(0, max - min + 1) }, (_, i) => min + i);
  if (variant === "dropdown") {
    return (
      <select
        aria-labelledby={labelledBy}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] bg-transparent cursor-pointer"
      >
        {sizes.map((n) => (
          <option key={n} value={n}>
            {n} {n === 1 ? t.person : t.persons}
          </option>
        ))}
      </select>
    );
  }

  if (variant === "stepper") {
    return (
      <div role="group" aria-labelledby={labelledBy} className="inline-flex items-center gap-3 bg-[var(--color-surface-container)] rounded-md px-3 py-1.5">
        <button
          type="button"
          aria-label={t.fewerPersons}
          onClick={() => onChange(value - 1)}
          disabled={value <= min}
          className="w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md flex items-center justify-center text-[var(--color-primary-text)] disabled:opacity-30 hover:bg-[var(--color-surface-container-high)] transition-colors"
        >
          <Minus className="w-4 h-4" />
        </button>
        <span className="min-w-8 text-center text-sm font-semibold text-[var(--color-on-surface)]">
          {value}
        </span>
        <button
          type="button"
          aria-label={t.morePersons}
          onClick={() => onChange(value + 1)}
          disabled={value >= max}
          className="w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md flex items-center justify-center text-[var(--color-primary-text)] disabled:opacity-30 hover:bg-[var(--color-surface-container-high)] transition-colors"
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>
    );
  }

  // default: buttons
  return (
    <div role="group" aria-labelledby={labelledBy} className="flex items-center gap-2 flex-wrap">
      {sizes.map((n) => (
        <button
          key={n}
          type="button"
          aria-pressed={value === n}
          onClick={() => onChange(n)}
          className={cn(
            "w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md text-sm font-medium transition-colors",
            value === n
              ? "gradient-primary text-[var(--color-on-primary)]"
              : "bg-[var(--color-surface-container)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)]"
          )}
        >
          {n}
        </button>
      ))}
    </div>
  );
}

/* ── Time-slot variants (admin "timeSlotStyle") ──────────────────────────── */

export interface PickableTime {
  time: string;
  /** false: fully booked. Shown with a line through it; the form says what is free around it. */
  available: boolean;
}

export function TimeSlotPicker({
  variant,
  slots,
  value,
  onChange,
  t,
  lang,
  marked,
  labelledBy,
}: {
  labelledBy: string;
  /** The time the guest has now, outlined while they choose another. */
  marked?: string;
  variant: "buttons" | "dropdown" | "list";
  slots: PickableTime[];
  value: string;
  onChange: (time: string) => void;
  t: ReturnType<typeof getBookingStrings>;
  lang: BookingLang;
}) {
  const suffix = t.timesUhr ? ` ${t.timesUhr}` : "";
  const { soldOut, current } = guestTexts(lang);

  if (variant === "dropdown") {
    return (
      <select
        aria-labelledby={labelledBy}
        value={value}
        onChange={(e) => { if (e.target.value) onChange(e.target.value); }}
        className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] bg-transparent cursor-pointer"
      >
        <option value="">{t.pleaseSelect}</option>
        {slots.map(({ time, available }) => (
          <option key={time} value={time}>
            {time}{suffix}{available ? "" : `, ${soldOut}`}
          </option>
        ))}
      </select>
    );
  }

  const list = variant === "list";
  return (
    <div role="group" aria-labelledby={labelledBy} className={list ? "flex flex-col gap-2" : "grid grid-cols-[repeat(auto-fill,minmax(3.75rem,1fr))] gap-2"}>
      {slots.map(({ time, available }) => (
        <button
          key={time}
          type="button"
          aria-pressed={value === time}
          aria-label={
            available && time !== marked
              ? undefined
              : [`${time}${suffix}`, available ? null : soldOut, time === marked ? current : null].filter(Boolean).join(", ")
          }
          onClick={() => onChange(time)}
          className={cn(
            "rounded-md text-sm font-medium transition-colors",
            list ? "w-full px-4 h-11 flex items-center" : "px-1 h-10 pointer-coarse:h-11 tabular-nums",
            !available && "line-through",
            time === marked && "outline-1 outline-dashed outline-offset-2 outline-[var(--color-primary-text)]",
            value === time && available
              ? "gradient-primary text-[var(--color-on-primary)]"
              : available
                ? "bg-[var(--color-surface-container)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)]"
                : cn(
                    "text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)]",
                    value === time && "bg-[var(--color-surface-container-low)]",
                  ),
          )}
        >
          {time}{list ? suffix : ""}
        </button>
      ))}
    </div>
  );
}

/** The free times closest to a full one, in the order of the day. */
export function nearestFree(slots: readonly PickableTime[], time: string, count = 2): string[] {
  const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
  return slots
    .filter((s) => s.available)
    .map((s) => s.time)
    .sort((a, b) => Math.abs(minutes(a) - minutes(time)) - Math.abs(minutes(b) - minutes(time)))
    .slice(0, count)
    .sort();
}
