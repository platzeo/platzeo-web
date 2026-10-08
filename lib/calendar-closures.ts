/**
 * Closed days in the admin calendars: the days a restaurant entered under
 * "Geschlossene Tage" (a public holiday, the company holiday), with the note
 * staff wrote next to them. The calendars mark such a day like the weekly
 * rest day; its reservations stay on the screen.
 *
 * Pure: no React, no DOM, no clock, and no database (lib/closures.ts reads
 * the table for the booking routes and cannot be loaded in the browser).
 */

export interface CalendarClosure {
  id?: string;
  /** YYYY-MM-DD, first closed day. */
  startDate: string;
  /** YYYY-MM-DD, last closed day (included). */
  endDate: string;
  /** What staff wrote as the reason; empty or missing when they wrote none. */
  note?: string | null;
}

/** The reason of a closure as text, "" without one. */
export function closureReason(closure: Pick<CalendarClosure, "note"> | null | undefined): string {
  return (closure?.note ?? "").trim();
}

/**
 * The closure that covers `date` (YYYY-MM-DD), or null on an ordinary day.
 * Where two entries cover the same day, one with a reason is preferred.
 */
export function closureOn<T extends CalendarClosure>(closures: readonly T[], date: string): T | null {
  let found: T | null = null;
  for (const c of closures) {
    if (c.startDate > date || date > c.endDate) continue;
    if (!found || (!closureReason(found) && closureReason(c))) found = c;
  }
  return found;
}

/** Closures that touch [from, to] (both included), earliest first. */
export function closuresInRange<T extends CalendarClosure>(closures: readonly T[], from: string, to: string): T[] {
  return closures
    .filter((c) => c.startDate <= to && c.endDate >= from)
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate));
}

/** "Geschlossen" or, with a reason, "Geschlossen: Betriebsferien". */
export function closedLabel(reason: string | null | undefined): string {
  const text = (reason ?? "").trim();
  return text ? `Geschlossen: ${text}` : "Geschlossen";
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
  const reason = closureReason(closure);
  return reason ? `Geschlossen ${days}: ${reason}` : `Geschlossen ${days}`;
}
