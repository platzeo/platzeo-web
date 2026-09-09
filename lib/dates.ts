/**
 * Timezone-aware date helpers.
 *
 * Restaurants are (for now) all in one timezone; until a per-restaurant
 * `timezone` column exists, everything that asks "what day is it for the
 * restaurant" must go through these helpers instead of
 * `new Date().toISOString().split("T")[0]` (UTC) or `localDateStr()`
 * (process TZ, which is UTC on the production box).
 */

export const DEFAULT_TIMEZONE = process.env.RESTAURANT_TIMEZONE || "Europe/Berlin";

const dtfCache = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(tz: string): Intl.DateTimeFormat {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
    dtfCache.set(tz, f);
  }
  return f;
}

/** Wall-clock components of `d` in `tz`. */
export function zonedParts(d: Date = new Date(), tz: string = DEFAULT_TIMEZONE) {
  const parts = partsFormatter(tz).formatToParts(d);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  // en-CA renders hour 24 as "24" at midnight in some engines; normalise.
  const hour = get("hour") % 24;
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour,
    minute: get("minute"),
    second: get("second"),
  };
}

/** YYYY-MM-DD for `d` as seen in `tz` (default: the restaurant timezone). */
export function dateStrInTz(d: Date = new Date(), tz: string = DEFAULT_TIMEZONE): string {
  const p = zonedParts(d, tz);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** Today's YYYY-MM-DD in the restaurant timezone. */
export function todayStr(tz: string = DEFAULT_TIMEZONE): string {
  return dateStrInTz(new Date(), tz);
}

/** Minutes since local midnight for `d` in `tz`. */
export function minuteOfDayInTz(d: Date, tz: string = DEFAULT_TIMEZONE): number {
  const p = zonedParts(d, tz);
  return p.hour * 60 + p.minute;
}

/** "HH:MM" wall-clock time for `d` in `tz`. */
export function timeStrInTz(d: Date, tz: string = DEFAULT_TIMEZONE): string {
  const p = zonedParts(d, tz);
  return `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
}

/**
 * Offset (ms) between UTC and `tz` at instant `d`. Positive east of UTC.
 */
function tzOffsetMs(d: Date, tz: string): number {
  const p = zonedParts(d, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(d.getTime() / 1000) * 1000;
}

/**
 * The absolute instant for wall-clock `YYYY-MM-DD` + `HH:MM` in `tz`.
 * Handles DST by iterating the offset once.
 */
export function zonedDateTime(dateStr: string, timeStr: string, tz: string = DEFAULT_TIMEZONE): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm] = timeStr.split(":").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d, hh, mm, 0));
  const off1 = tzOffsetMs(guess, tz);
  const candidate = new Date(guess.getTime() - off1);
  const off2 = tzOffsetMs(candidate, tz);
  return off1 === off2 ? candidate : new Date(guess.getTime() - off2);
}

/** Local midnight (as an instant) of `dateStr` in `tz`. */
export function zonedMidnight(dateStr: string, tz: string = DEFAULT_TIMEZONE): Date {
  return zonedDateTime(dateStr, "00:00", tz);
}

/** Add `days` calendar days to a YYYY-MM-DD string (pure date arithmetic, no TZ). */
export function addDaysStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

/** Day-of-week (0 = Sunday) of a YYYY-MM-DD string, independent of TZ. */
export function dayOfWeekStr(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
