/**
 * Calendar rules of billing. Everything is in Europe/Berlin regardless of the
 * restaurant: the month a reservation counts in and the day a trial ends.
 */
import { addDaysStr, dateStrInTz, zonedDateTime } from "@/lib/dates";
import { TRIAL_DAYS } from "./plans";

export const BILLING_TIMEZONE = "Europe/Berlin";

const DAY_MS = 86_400_000;

/** First day (YYYY-MM-01) of the Berlin calendar month that contains `at`. */
export function billingPeriodFor(at: Date = new Date()): string {
  return `${dateStrInTz(at, BILLING_TIMEZONE).slice(0, 7)}-01`;
}

/** First day of the month after `period` (YYYY-MM-01). */
export function nextBillingPeriod(period: string): string {
  const [y, m] = period.split("-").map(Number);
  const next = new Date(Date.UTC(y, m, 1));
  return next.toISOString().slice(0, 10);
}

/** First day of the month before `period` (YYYY-MM-01). */
export function previousBillingPeriod(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);
}

/** The instant the quota of `period` resets: midnight Berlin time on the 1st of the next month. */
export function billingPeriodResetAt(period: string): Date {
  return zonedDateTime(nextBillingPeriod(period), "00:00", BILLING_TIMEZONE);
}

/** Berlin calendar date (YYYY-MM-DD) of an instant. */
export function berlinDate(at: Date): string {
  return dateStrInTz(at, BILLING_TIMEZONE);
}

/** The last millisecond of a Berlin calendar day. */
export function endOfBerlinDay(dateStr: string): Date {
  return new Date(zonedDateTime(addDaysStr(dateStr, 1), "00:00", BILLING_TIMEZONE).getTime() - 1);
}

/**
 * When a trial started at `start` ends: 23:59:59 Berlin time on day 14.
 * The day of signup is day 0, so the trial is 14 full days plus the rest of
 * the signup day.
 */
export function trialEndFor(start: Date = new Date(), days: number = TRIAL_DAYS): Date {
  return endOfBerlinDay(addDaysStr(berlinDate(start), days));
}

/** Whole Berlin calendar days from `from` to `to` (negative when `to` is earlier). */
export function berlinDaysBetween(from: Date, to: Date): number {
  const [fy, fm, fd] = berlinDate(from).split("-").map(Number);
  const [ty, tm, td] = berlinDate(to).split("-").map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / DAY_MS);
}

export function addDays(at: Date, days: number): Date {
  return new Date(at.getTime() + days * DAY_MS);
}

/** "22.10.2026" in Berlin time, for mails and messages. */
export function formatBerlinDate(at: Date): string {
  const [y, m, d] = berlinDate(at).split("-");
  return `${d}.${m}.${y}`;
}

const MONTHS_DE = [
  "Januar", "Februar", "März", "April", "Mai", "Juni",
  "Juli", "August", "September", "Oktober", "November", "Dezember",
];

/** "Oktober 2026" for a period string. */
export function formatPeriod(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return `${MONTHS_DE[m - 1]} ${y}`;
}
