import { DEFAULT_TIMEZONE, dateStrInTz, isDateStr, zonedEndOfDay } from "@/lib/dates";

/**
 * Card validity. A card is valid up to the end of a calendar day on the
 * restaurant's clock, and "6 Monate" are six calendar months: a card issued
 * on 8 October runs until the end of 8 April, not 180 days.
 */

/** "2026-10-08" plus n calendar months; the day is clamped (31 Jan + 1 month = 28/29 Feb). */
export function addMonthsStr(dateStr: string, months: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const day = Math.min(d, lastDay);
  const mm = String(first.getUTCMonth() + 1).padStart(2, "0");
  return `${first.getUTCFullYear()}-${mm}-${String(day).padStart(2, "0")}`;
}

/** When a card issued now runs out under the programme's "Gültigkeit (Monate)". */
export function defaultExpiry(
  expiryMonths: number | null | undefined,
  now: Date = new Date(),
  tz: string = DEFAULT_TIMEZONE,
): Date | null {
  if (!expiryMonths || expiryMonths <= 0) return null;
  return zonedEndOfDay(addMonthsStr(dateStrInTz(now, tz), expiryMonths), tz);
}

/** The end of a chosen day as an instant, or null when the text is no date. */
export function expiryInstant(day: string, tz: string = DEFAULT_TIMEZONE): Date | null {
  return isDateStr(day) ? zonedEndOfDay(day, tz) : null;
}
