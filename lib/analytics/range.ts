/**
 * The date range of an analytics request, in the restaurant's calendar.
 *
 * A range is a pair of calendar days (YYYY-MM-DD, both included) as the
 * restaurant sees them. Reservations carry their day in a `date` column and
 * compare with the two strings directly. Everything that is stored as an
 * instant (`created_at`, `issued_at`) has to be cut at the restaurant's
 * midnight and grouped by the restaurant's day, not by the UTC day: an event
 * at 00:30 in Berlin belongs to the day that has just begun.
 */
import { sql, type AnyColumn, type SQL } from "drizzle-orm";
import {
  DEFAULT_TIMEZONE,
  addDaysStr,
  dateStrInTz,
  daysBetweenStr,
  eachDayStr,
  isDateStr,
  zonedDayRange,
} from "@/lib/dates";

// The two limits live in a module without database imports, so the page can
// use them too.
import { DEFAULT_ANALYTICS_DAYS, MAX_ANALYTICS_DAYS } from "@/lib/analytics/days";

export { DEFAULT_ANALYTICS_DAYS, MAX_ANALYTICS_DAYS };

export type AnalyticsRange = {
  /** First day, YYYY-MM-DD. */
  from: string;
  /** Last day, YYYY-MM-DD. */
  to: string;
  /** Midnight (restaurant time) at the start of `from`. */
  start: Date;
  /** Midnight (restaurant time) after `to`; compare with `<`. */
  end: Date;
  /** Every day of the range, for series without gaps. */
  days: string[];
};

/** A real calendar day in the years the product can have data for. */
function isAnalyticsDay(value: string | null | undefined): value is string {
  return isDateStr(value) && value >= "2000-01-01" && value <= "2999-12-31";
}

/**
 * Pure: the range for `from` and `to` at `now`, whatever they hold. A
 * missing, malformed or far-off value falls back to the default (the last 30
 * days up to the restaurant's today) and a range that is too long is cut at
 * its start. The routes do not answer such input at all: they go through
 * `requestedAnalyticsRange`, which refuses it.
 */
export function analyticsRange(
  fromParam: string | null | undefined,
  toParam: string | null | undefined,
  now: Date = new Date(),
  tz: string = DEFAULT_TIMEZONE,
): AnalyticsRange {
  const today = dateStrInTz(now, tz);
  const to = isAnalyticsDay(toParam) ? toParam : today;
  let from = isAnalyticsDay(fromParam) ? fromParam : addDaysStr(today, -(DEFAULT_ANALYTICS_DAYS - 1));
  if (daysBetweenStr(from, to) >= MAX_ANALYTICS_DAYS) from = addDaysStr(to, -(MAX_ANALYTICS_DAYS - 1));
  const { start, end } = zonedDayRange(from, to, tz);
  return { from, to, start, end, days: eachDayStr(from, to) };
}

/** Why a requested range is refused. The codes are lines of `API_ERRORS`. */
export type AnalyticsRangeError =
  | "ANALYTICS_DATE_INVALID"
  | "ANALYTICS_RANGE_REVERSED"
  | "ANALYTICS_RANGE_TOO_LONG";

/**
 * Pure: the range a request asks for, or the reason it is refused.
 *
 *  - Neither parameter: the default, the last 30 days up to today.
 *  - Only `to`: the 30 days that end on it. Only `from`: up to today.
 *  - A value that is not a real day (`2026-02-30`, `gestern`, a year the
 *    product cannot have data for) is refused, not replaced: the caller
 *    would read figures for another range than the one it asked for.
 *  - `from` after `to` and more than `MAX_ANALYTICS_DAYS` days are refused.
 */
export function requestedAnalyticsRange(
  fromParam: string | null | undefined,
  toParam: string | null | undefined,
  now: Date = new Date(),
  tz: string = DEFAULT_TIMEZONE,
): AnalyticsRange | { error: AnalyticsRangeError } {
  const given = (value: string | null | undefined) => value !== null && value !== undefined && value !== "";
  if (given(fromParam) && !isAnalyticsDay(fromParam)) return { error: "ANALYTICS_DATE_INVALID" };
  if (given(toParam) && !isAnalyticsDay(toParam)) return { error: "ANALYTICS_DATE_INVALID" };

  const to = given(toParam) ? (toParam as string) : dateStrInTz(now, tz);
  const from = given(fromParam) ? (fromParam as string) : addDaysStr(to, -(DEFAULT_ANALYTICS_DAYS - 1));
  const length = daysBetweenStr(from, to) + 1;
  if (length < 1) return { error: "ANALYTICS_RANGE_REVERSED" };
  if (length > MAX_ANALYTICS_DAYS) return { error: "ANALYTICS_RANGE_TOO_LONG" };

  const { start, end } = zonedDayRange(from, to, tz);
  return { from, to, start, end, days: eachDayStr(from, to) };
}

/** A time zone name as an SQL literal. Inlined, so it must look like one. */
function timeZoneLiteral(tz: string): SQL {
  if (!/^[A-Za-z0-9_+\-/]{1,64}$/.test(tz)) throw new Error(`Not a time zone name: ${tz}`);
  return sql.raw(`'${tz}'`);
}

/**
 * SQL: the restaurant's calendar day (YYYY-MM-DD) of a `timestamptz` column.
 * The zone is written into the statement instead of bound, so the same
 * expression can be used in SELECT, GROUP BY and ORDER BY of one query.
 */
export function restaurantDaySql(column: AnyColumn, tz: string = DEFAULT_TIMEZONE): SQL<string> {
  return sql<string>`to_char(${column} at time zone ${timeZoneLiteral(tz)}, 'YYYY-MM-DD')`;
}

/**
 * SQL: the instant of a `date` and a `time` column that hold the restaurant's
 * wall-clock time. Without the zone Postgres would read them in the time zone
 * of the database session.
 */
export function restaurantInstantSql(
  date: AnyColumn,
  time: AnyColumn,
  tz: string = DEFAULT_TIMEZONE,
): SQL<Date> {
  return sql<Date>`((${date} + ${time}) at time zone ${timeZoneLiteral(tz)})`;
}
