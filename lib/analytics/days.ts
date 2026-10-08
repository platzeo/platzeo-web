/**
 * The days of an analytics range as the page and the routes agree on them:
 * how long a range may be, what a preset means, what the two date fields of
 * a custom range may hold, and which days get a label under a chart.
 *
 * Pure date arithmetic on YYYY-MM-DD strings. Nothing here reads the clock
 * or a time zone: "today" is passed in (the restaurant's day, `todayStr()`).
 * Safe to import into client components.
 */
import { addDaysStr, daysBetweenStr, isDateStr } from "@/lib/dates";

/** Days covered when the request names no range: today and the 29 days before. */
export const DEFAULT_ANALYTICS_DAYS = 30;

/**
 * Longest range answered: a year, with room for a leap day. The page offers
 * no more, and a request for more is refused.
 */
export const MAX_ANALYTICS_DAYS = 366;

export type DayRange = { from: string; to: string };

/** The `days` days that end on `today`. */
export function presetRange(days: number, today: string): DayRange {
  return { from: addDaysStr(today, -(days - 1)), to: today };
}

/** Number of days from `from` to `to`, both included. */
export function rangeLength(range: DayRange): number {
  return daysBetweenStr(range.from, range.to) + 1;
}

/**
 * The range after one of the two date fields was changed by hand. The field
 * that was changed keeps its value; the other one follows when the pair
 * would otherwise be backwards or longer than `MAX_ANALYTICS_DAYS`. The end
 * is never after `today`. Returns null for a value that is not a day (a
 * field that was just emptied): the caller keeps the range it has.
 */
export function boundedRange(
  current: DayRange,
  changed: "from" | "to",
  value: string,
  today: string,
): DayRange | null {
  if (!isDateStr(value)) return null;
  let from = changed === "from" ? value : current.from;
  let to = changed === "to" ? value : current.to;
  if (to > today) to = today;
  if (from > today) from = today;
  const longest = MAX_ANALYTICS_DAYS - 1;
  if (changed === "from") {
    if (to < from) to = from;
    if (daysBetweenStr(from, to) > longest) to = addDaysStr(from, longest);
  } else {
    if (from > to) from = to;
    if (daysBetweenStr(from, to) > longest) from = addDaysStr(to, -longest);
  }
  return { from, to };
}

/**
 * `min` and `max` for the two date fields, so the browser's own picker
 * greys out what `boundedRange` would move anyway.
 */
export function pickerLimits(range: DayRange, today: string): {
  from: { min: string; max: string };
  to: { min: string; max: string };
} {
  const longest = MAX_ANALYTICS_DAYS - 1;
  const latestEnd = addDaysStr(range.from, longest);
  return {
    from: { min: addDaysStr(range.to, -longest), max: range.to },
    to: { min: range.from, max: latestEnd < today ? latestEnd : today },
  };
}

/**
 * Which of `count` evenly spaced points get a label when there is room for
 * `maxLabels`: always the first and the last one (the last day of a range is
 * usually today, the one people look for), the others spread between them.
 * Neighbouring labels are at least `floor((count - 1) / (labels - 1))` points
 * apart, so two labels never sit on top of each other the way "every n-th
 * plus the last" did.
 */
export function axisTickIndexes(count: number, maxLabels: number): number[] {
  if (!Number.isFinite(count) || count <= 0) return [];
  const n = Math.floor(count);
  if (n === 1) return [0];
  const labels = Math.max(2, Math.min(n, Math.floor(maxLabels) || 2));
  const indexes: number[] = [];
  for (let i = 0; i < labels; i++) {
    const index = Math.round((i * (n - 1)) / (labels - 1));
    if (indexes[indexes.length - 1] !== index) indexes.push(index);
  }
  return indexes;
}

/**
 * The values of the horizontal grid lines for a series whose largest value
 * is `max`: whole numbers in steps of 1, 2 or 5 times a power of ten, from 0
 * to the first step at or above `max`, at most `maxSteps` steps. A small
 * maximum no longer shows the same rounded value twice ("0 1 2 2 3").
 */
export function valueTicks(max: number, maxSteps = 5): number[] {
  const top = Number.isFinite(max) && max > 0 ? Math.ceil(max) : 1;
  let step = 1;
  for (let magnitude = 1; ; magnitude *= 10) {
    const found = [1, 2, 5].map((m) => m * magnitude).find((s) => Math.ceil(top / s) <= maxSteps);
    if (found) {
      step = found;
      break;
    }
  }
  const ticks: number[] = [];
  for (let v = 0; v < top + step; v += step) {
    ticks.push(v);
    if (v >= top) break;
  }
  return ticks;
}
