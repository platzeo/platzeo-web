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

type ClockChange = { at: number; minutes: number };
/** Two days a year have one, and the day is asked for with every table and slot. */
const changes = new Map<string, ClockChange | null>();

/**
 * Where the clocks change on `dateStr`. `at`: the minute of the day from
 * which on it differs. `minutes`: so many are skipped (60 in March), or come
 * twice when it is below zero (-60 in October; `zonedDateTime` means the
 * later one). null on every other day.
 */
function clockChange(dateStr: string, tz: string): ClockChange | null {
  const key = `${dateStr} ${tz}`;
  const known = changes.get(key);
  if (known !== undefined) return known;
  const { start, end } = zonedDayRange(dateStr, dateStr, tz);
  const minutes = 1440 - Math.round((end.getTime() - start.getTime()) / 60_000);
  let change: ClockChange | null = null;
  for (let at = 0; minutes !== 0 && !change && at < 1440; at += 15) {
    const time = `${String(Math.floor(at / 60)).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}`;
    const moment = zonedDateTime(dateStr, time, tz);
    // Forward: the first time no clock shows. Back: the first that comes later than counted.
    if (minutes > 0 ? timeStrInTz(moment, tz) !== time : moment.getTime() !== start.getTime() + at * 60_000) change = { at, minutes };
  }
  if (changes.size > 5000) changes.clear();
  changes.set(key, change);
  return change;
}

/**
 * The minutes of `dateStr` that no clock in `tz` ever shows: on the day the
 * clocks go forward 02:00 to 03:00 (120 to 180, the end not included). null
 * on every other day. `zonedDateTime` turns such a time into the one an hour
 * later, so whoever offers times leaves them out.
 */
export function skippedMinutes(
  dateStr: string,
  tz: string = DEFAULT_TIMEZONE,
): { start: number; end: number } | null {
  const change = clockChange(dateStr, tz);
  return change && change.minutes > 0 ? { start: change.at, end: change.at + change.minutes } : null;
}

/**
 * When something that starts at `start` and lasts `minutes` is over, both
 * counted from midnight of `dateStr` (above 1440: the next day). On every
 * other day the sum. A stay across the change ends an hour later on the clock
 * in March and an hour earlier in October. When it ends in the hour that then
 * comes twice, before the change, the answer is the change: every time of that
 * hour means the later one, and by then it is over.
 */
export function endOnClock(dateStr: string, start: number, minutes: number, tz: string = DEFAULT_TIMEZONE): number {
  const end = start + minutes;
  for (let day = Math.floor(start / 1440); day * 1440 < end; day++) {
    const change = clockChange(day === 0 ? dateStr : addDaysStr(dateStr, day), tz);
    if (!change) continue;
    const at = day * 1440 + change.at;
    if (start < at && end > at) return Math.max(at, end + change.minutes);
  }
  return end;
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

/**
 * True for a YYYY-MM-DD string that names a real calendar day (not
 * 2026-02-30). Years before 0100 are refused: `Date.UTC`, which the helpers
 * here calculate with, reads them as 19xx.
 */
export function isDateStr(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (y < 100) return false;
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/**
 * Whole calendar days from `from` to `to` (both YYYY-MM-DD); negative when
 * `to` is the earlier day. Pure date arithmetic, no TZ.
 */
export function daysBetweenStr(from: string, to: string): number {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
}

/** Every calendar day from `from` to `to`, both included. Empty when `to` is earlier. */
export function eachDayStr(from: string, to: string): string[] {
  const count = daysBetweenStr(from, to) + 1;
  const days: string[] = [];
  for (let i = 0; i < count; i++) days.push(addDaysStr(from, i));
  return days;
}

/**
 * The instants that bound the calendar days `from` to `to` (both included) in
 * `tz`: from local midnight of `from` up to, but not including, local midnight
 * after `to`. Compare with `>= start` and `< end`. A single day is 23 or 25
 * hours long when the clocks change.
 */
export function zonedDayRange(
  from: string,
  to: string = from,
  tz: string = DEFAULT_TIMEZONE,
): { start: Date; end: Date } {
  return { start: zonedMidnight(from, tz), end: zonedMidnight(addDaysStr(to, 1), tz) };
}

/** The last millisecond of the calendar day `dateStr` in `tz`. */
export function zonedEndOfDay(dateStr: string, tz: string = DEFAULT_TIMEZONE): Date {
  return new Date(zonedMidnight(addDaysStr(dateStr, 1), tz).getTime() - 1);
}

/**
 * The restaurant's current calendar day as a `Date` at midnight in the zone
 * of the runtime. For calendar widgets that calculate with the local fields
 * of a `Date` (`getDate`, `setDate`, `localDateStr`): seed them with this
 * instead of `new Date()`, whose local fields are the day of the browser or
 * of the server that renders the page.
 */
export function todayAsLocalDate(now: Date = new Date(), tz: string = DEFAULT_TIMEZONE): Date {
  const p = zonedParts(now, tz);
  return new Date(p.year, p.month - 1, p.day);
}

/**
 * The value for an `<input type="datetime-local">` ("YYYY-MM-DDTHH:MM") that
 * shows `instant` as wall-clock time in `tz`. Empty for a missing or invalid
 * instant.
 */
export function toDateTimeLocalValue(
  instant: Date | string | null | undefined,
  tz: string = DEFAULT_TIMEZONE,
): string {
  if (!instant) return "";
  const d = typeof instant === "string" ? new Date(instant) : instant;
  if (Number.isNaN(d.getTime())) return "";
  return `${dateStrInTz(d, tz)}T${timeStrInTz(d, tz)}`;
}

/**
 * The instant for the value of an `<input type="datetime-local">`, read as
 * wall-clock time in `tz` (not in the zone of the browser). null when the
 * value is empty or not a real date and time.
 */
export function fromDateTimeLocalValue(value: string, tz: string = DEFAULT_TIMEZONE): Date | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(value ?? "");
  if (!m || !isDateStr(m[1]) || Number(m[2]) > 23 || Number(m[3]) > 59) return null;
  return zonedDateTime(m[1], `${m[2]}:${m[3]}`, tz);
}

/**
 * ISO 8601 week ("KW") of a YYYY-MM-DD day and the year that week belongs
 * to. Weeks start on Monday and week 1 is the one with the year's first
 * Thursday, so 29 December 2025 is in week 1 of 2026 and 1 January 2027 in
 * week 53 of 2026. Pure date arithmetic, no TZ.
 */
export function isoWeekStr(dateStr: string): { week: number; year: number } {
  const [y, m, d] = dateStr.split("-").map(Number);
  // The Thursday of the week decides which year the week belongs to.
  const thursday = new Date(Date.UTC(y, m - 1, d));
  thursday.setUTCDate(thursday.getUTCDate() + 3 - ((thursday.getUTCDay() + 6) % 7));
  const year = thursday.getUTCFullYear();
  const firstThursday = new Date(Date.UTC(year, 0, 4));
  firstThursday.setUTCDate(firstThursday.getUTCDate() + 3 - ((firstThursday.getUTCDay() + 6) % 7));
  const week = 1 + Math.round((thursday.getTime() - firstThursday.getTime()) / (7 * 86_400_000));
  return { week, year };
}
