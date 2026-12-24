/**
 * The days a restaurant entered under "Besondere Tage": closed (a public
 * holiday, the company holiday) or open at other times than usual, with the
 * note staff wrote next to them. The calendars mark both kinds; a closed day
 * looks like the weekly rest day, and its reservations stay on the screen.
 *
 * Pure: no React, no DOM, no clock, and no database (lib/closures.ts reads
 * the table for the booking routes and cannot be loaded in the browser).
 */
import { addDaysStr, dayOfWeekStr, daysBetweenStr, eachDayStr } from "@/lib/dates";

/** An opening time of a day with hours of its own. */
export interface SpecialHours {
  name?: string;
  /** "HH:MM" */
  startTime: string;
  /** "HH:MM", past midnight with 24 hours added: "25:30". */
  endTime: string;
  /** Guests that may arrive online at one start time; empty for no limit. */
  guestsPerStart?: number | null;
}

export interface CalendarClosure {
  id?: string;
  /** YYYY-MM-DD, first closed day. */
  startDate: string;
  /** YYYY-MM-DD, last closed day (included). */
  endDate: string;
  /** What staff wrote as the reason; empty or missing when they wrote none. */
  note?: string | null;
  /** The opening times of these days. Empty or missing: closed. */
  hours?: SpecialHours[] | null;
}

type Entry = Pick<CalendarClosure, "id" | "startDate" | "endDate" | "hours">;

/**
 * Which of two entries counts on a day both cover, as a sort order: the
 * shorter one (New Year's Eve inside the company holiday), of two equally
 * long ones the closed one, then the one that starts first, then the lower
 * id. It uses only what every caller has, so guests and staff get the same
 * answer; `loadOpening` (lib/closures.ts) sorts by the same rule.
 */
export function compareSpecialDays(a: Entry, b: Entry): number {
  return (
    daysBetweenStr(a.startDate, a.endDate) - daysBetweenStr(b.startDate, b.endDate) ||
    Number(!!a.hours) - Number(!!b.hours) ||
    compareText(a.startDate, b.startDate) ||
    compareText(a.id ?? "", b.id ?? "")
  );
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The entry that decides about `date` (YYYY-MM-DD), or null on an ordinary day. */
export function specialDayOn<T extends Entry>(entries: readonly T[], date: string): T | null {
  let found: T | null = null;
  for (const e of entries) {
    if (e.startDate > date || date > e.endDate) continue;
    if (!found || compareSpecialDays(e, found) < 0) found = e;
  }
  return found;
}

/** The days of `entry` on which another entry counts instead, as stretches with that entry. */
export function overruledDays<T extends Entry>(
  entries: readonly T[],
  entry: T,
): { startDate: string; endDate: string; by: T }[] {
  const near = entries.filter((e) => e.startDate <= entry.endDate && e.endDate >= entry.startDate);
  const out: { startDate: string; endDate: string; by: T }[] = [];
  if (near.length < 2) return out;
  for (const date of eachDayStr(entry.startDate, entry.endDate)) {
    const by = specialDayOn(near, date);
    if (!by || by === entry) continue;
    const last = out[out.length - 1];
    if (last?.by === by && addDaysStr(last.endDate, 1) === date) last.endDate = date;
    else out.push({ startDate: date, endDate: date, by });
  }
  return out;
}

/** The reason of a closure as text, "" without one. */
export function closureReason(closure: Pick<CalendarClosure, "note"> | null | undefined): string {
  return (closure?.note ?? "").trim();
}

/** The entry that closes `date` (YYYY-MM-DD), or null when the restaurant opens. */
export function closureOn<T extends CalendarClosure>(entries: readonly T[], date: string): T | null {
  const entry = specialDayOn(entries, date);
  return entry && !entry.hours ? entry : null;
}

/**
 * The weekly shifts with the hours of `date` in place of its weekday's, for
 * the calendars: they draw shifts by weekday and carry on doing so. An
 * ordinary day gets the shifts of its weekday, a closed one none.
 */
export function shiftsOn<S extends { dayOfWeek: number; isActive: boolean; name: string; startTime: string; endTime: string }>(
  shifts: readonly S[],
  entries: readonly CalendarClosure[],
  date: string,
): Pick<S, "dayOfWeek" | "isActive" | "name" | "startTime" | "endTime">[] {
  const dayOfWeek = (dayOfWeekStr(date) + 6) % 7; // 0 = Monday
  const entry = specialDayOn(entries, date);
  if (!entry) return shifts.filter((s) => s.isActive && s.dayOfWeek === dayOfWeek);
  return (entry.hours ?? []).map((h) => ({
    dayOfWeek,
    isActive: true,
    name: h.name ?? "",
    startTime: h.startTime,
    endTime: h.endTime,
  }));
}

/** Closures that touch [from, to] (both included), earliest first. */
export function closuresInRange<T extends CalendarClosure>(closures: readonly T[], from: string, to: string): T[] {
  return closures
    .filter((c) => c.startDate <= to && c.endDate >= from)
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate));
}

/** What the calendars call a day with hours of its own. */
export const SPECIAL_OPENING = "Sonderöffnung";

const labelled = (word: string, reason: string) => (reason ? `${word}: ${reason}` : word);

/** "Geschlossen" or, with a reason, "Geschlossen: Betriebsferien". */
export function closedLabel(reason: string | null | undefined): string {
  return labelled("Geschlossen", (reason ?? "").trim());
}

/** "Sonderöffnung: Heiligabend" or "Geschlossen: Betriebsferien". */
export function specialDayLabel(entry: CalendarClosure): string {
  return labelled(entry.hours ? SPECIAL_OPENING : "Geschlossen", closureReason(entry));
}

function shortDay(date: string): string {
  const [, m, d] = date.split("-").map(Number);
  return `${d}.${m}.`;
}

/**
 * One closure as a sentence for a view that shows several days:
 * "Geschlossen am 20.10.: Betriebsausflug", "Geschlossen vom 22.10. bis 23.10."
 */
export function closureSentence(closure: CalendarClosure): string {
  const days =
    closure.startDate === closure.endDate
      ? `am ${shortDay(closure.startDate)}`
      : `vom ${shortDay(closure.startDate)} bis ${shortDay(closure.endDate)}`;
  return labelled(`${closure.hours ? SPECIAL_OPENING : "Geschlossen"} ${days}`, closureReason(closure));
}
