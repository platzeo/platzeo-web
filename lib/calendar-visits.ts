/**
 * How long a party really held its table, for the occupancy view.
 *
 * A reservation is planned with a start and a length. Once the party has
 * left, the plan is no longer what happened: a walk-in that stayed twenty
 * minutes freed its table after twenty minutes, and the next party sat down
 * there. Drawn at their planned lengths the two lie over each other.
 *
 * A visit completed since migration 0067 carries the moment in `completedAt`.
 * For older ones `updatedAt` stands in: it is set when the status changes,
 * so for a completed visit it is that moment unless somebody edited the
 * reservation afterwards. The rules here are careful with both: the moment
 * only counts on the day of the visit (or in the first hours of the next
 * one), and whatever it says, a visit ends before the next party at the same
 * table starts.
 *
 * A party that is still seated is drawn as planned, also when it stays
 * longer: stretching it to the current time would lay it over the next
 * reservation of the table, and the live floor plan is the place that shows
 * who is overdue.
 *
 * Pure: no React, no DOM, no clock, so the unit tests can run it.
 */
import { addDaysStr, dateStrInTz, minuteOfDayInTz } from "@/lib/dates";
import { entryEnd, entryStart, type TimedEntry } from "@/lib/calendar-layout";

const DAY_MINUTES = 24 * 60;

/** A moment after midnight still belongs to the evening before until this hour. */
const NIGHT_ENDS_MINUTE = 6 * 60;

/**
 * Length of the bar of a visit that was completed before its planned start
 * (the party came early and left early). When it began is not known.
 */
const EARLY_VISIT_MINUTES = 15;

export interface Visit extends TimedEntry {
  /** YYYY-MM-DD */
  date: string;
  status: string;
  /** When the row last changed: ISO text as the admin API sends it, or a Date. */
  updatedAt?: string | Date | null;
  /** When the visit was completed (0067); null for visits completed before it was recorded. */
  completedAt?: string | Date | null;
}

export interface VisitSpan {
  /** Minutes since midnight of the visit's date. */
  start: number;
  /** Minutes since midnight of the visit's date; past 1440 after midnight. */
  end: number;
  /** True when `end` is when the party really left, not the planned end. */
  actual: boolean;
}

/** The restaurant's day and minute of the day. */
export interface RestaurantClock {
  date: string;
  minute: number;
}

/** The restaurant's clock at `at`. */
export function clockAt(at: Date): RestaurantClock {
  return { date: dateStrInTz(at), minute: minuteOfDayInTz(at) };
}

/**
 * `clock` in minutes since midnight of `date`: on that day, or in the night
 * after it. Null for any other moment.
 */
function minuteOnDay(date: string, clock: RestaurantClock): number | null {
  if (clock.date === date) return clock.minute;
  if (clock.date === addDaysStr(date, 1) && clock.minute <= NIGHT_ENDS_MINUTE) return DAY_MINUTES + clock.minute;
  return null;
}

function completedMinute(v: Visit): number | null {
  const moment = v.completedAt ?? v.updatedAt;
  if (!moment) return null;
  const at = moment instanceof Date ? moment : new Date(moment);
  if (Number.isNaN(at.getTime())) return null;
  return minuteOnDay(v.date, clockAt(at));
}

/**
 * From when to when a visit holds its table.
 *
 *  - Completed: until it was completed, shorter or longer than planned.
 *  - Everything else, and a completed visit whose end is not known: as planned.
 */
export function visitSpan(v: Visit): VisitSpan {
  const start = entryStart(v);
  const planned = entryEnd(v);
  if (v.status !== "completed") return { start, end: planned, actual: false };

  const done = completedMinute(v);
  if (done === null) return { start, end: planned, actual: false };
  if (done >= start) return { start, end: done, actual: true };
  // Over before its planned time: the table has been free since then.
  return { start: Math.max(0, done - EARLY_VISIT_MINUTES), end: done, actual: true };
}

/** A party that sits or sat at the table, as opposed to one that is expected. */
function tookPlace(v: Visit): boolean {
  return v.status === "seated" || v.status === "completed";
}

/**
 * The spans of the visits of one table, by reservation id. Two parties cannot
 * sit at one table at the same time, so a completed visit ends at the latest
 * when the next party that sat down there starts. Expected reservations are
 * left as planned.
 */
export function tableSpans(visits: readonly Visit[]): Map<string, VisitSpan> {
  const spans = new Map<string, VisitSpan>();
  for (const v of visits) spans.set(v.id, visitSpan(v));

  const byDate = new Map<string, Visit[]>();
  for (const v of visits) {
    if (!tookPlace(v)) continue;
    const list = byDate.get(v.date) ?? [];
    list.push(v);
    byDate.set(v.date, list);
  }
  for (const list of byDate.values()) {
    const order = (v: Visit) => spans.get(v.id)!;
    list.sort((a, b) => order(a).start - order(b).start || order(a).end - order(b).end || (a.id < b.id ? -1 : 1));
    for (let i = 0; i < list.length - 1; i++) {
      if (list[i].status !== "completed") continue;
      const span = order(list[i]);
      const next = order(list[i + 1]);
      if (span.end > next.start) spans.set(list[i].id, { ...span, end: Math.max(span.start, next.start) });
    }
  }
  return spans;
}

/** "HH:MM" of a minute of the day; a minute past midnight wraps ("00:40"). */
export function minuteToTime(minute: number): string {
  const m = ((Math.round(minute) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}
