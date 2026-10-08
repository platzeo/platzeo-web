/**
 * How the analytics page writes its figures: German notation everywhere
 * (decimal comma, a dot between thousands, a space before the unit), and
 * days written from the YYYY-MM-DD string itself.
 *
 * Pure and free of the runtime's time zone: a day is never turned into a
 * `Date` at local midnight, so a browser in another zone labels the axis
 * with the same days as one in Berlin.
 */

const NBSP = " ";
const MINUS = "−";

const numberFormats = new Map<number, Intl.NumberFormat>();

function numberFormat(maxDecimals: number): Intl.NumberFormat {
  let format = numberFormats.get(maxDecimals);
  if (!format) {
    format = new Intl.NumberFormat("de-DE", {
      maximumFractionDigits: maxDecimals,
      useGrouping: "always",
    });
    numberFormats.set(maxDecimals, format);
  }
  return format;
}

/**
 * "1.000.603", "3,3". At most `maxDecimals` places, none that are zero.
 * A value that is not a number is shown as a dash, never as "NaN".
 */
export function formatNumber(value: number | null | undefined, maxDecimals = 0): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "–";
  const rounded = numberFormat(maxDecimals).format(Math.abs(value));
  // No "−0" for a small negative value that rounds to nothing.
  const isZero = /^[0.,]*$/.test(rounded);
  return value < 0 && !isZero ? `${MINUS}${rounded}` : rounded;
}

/** "10,2 %" for a value that is already a percentage (10.2). */
export function formatPercent(value: number | null | undefined, maxDecimals = 1): string {
  return `${formatNumber(value, maxDecimals)}${NBSP}%`;
}

/** "72,9 h". */
export function formatHours(value: number | null | undefined, maxDecimals = 1): string {
  return `${formatNumber(value, maxDecimals)}${NBSP}h`;
}

/** "Ø 3,3". */
export function formatAverage(value: number | null | undefined, maxDecimals = 1): string {
  return `Ø${NBSP}${formatNumber(value, maxDecimals)}`;
}

/** "+254", "−444", "0": a change in points or stamps. */
export function formatSigned(value: number | null | undefined): string {
  const text = formatNumber(value);
  return typeof value === "number" && value > 0 ? `+${text}` : text;
}

/** "45 s", "3 min 12 s", "1 h 5 min": a length of time given in seconds. */
export function formatDuration(seconds: number | null | undefined): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return `0${NBSP}s`;
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return m > 0 ? `${formatNumber(h)}${NBSP}h ${m}${NBSP}min` : `${formatNumber(h)}${NBSP}h`;
  if (m > 0) return s > 0 ? `${m}${NBSP}min ${s}${NBSP}s` : `${m}${NBSP}min`;
  return `${s}${NBSP}s`;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "08.10." for "2026-10-08". Anything else is returned as it is. */
export function formatDayShort(date: string): string {
  const m = DAY.exec(date);
  return m ? `${m[3]}.${m[2]}.` : date;
}

/** "08.10.2026" for "2026-10-08". */
export function formatDayNumeric(date: string): string {
  const m = DAY.exec(date);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : date;
}

const longDay = new Intl.DateTimeFormat("de-DE", {
  weekday: "short",
  day: "2-digit",
  month: "long",
  year: "numeric",
  // The day is built as a UTC date below and read back in UTC: the zone of
  // the browser or of the server never moves it.
  timeZone: "UTC",
});

/** "Do., 08. Oktober 2026" for "2026-10-08". */
export function formatDayLong(date: string): string {
  const m = DAY.exec(date);
  if (!m) return date;
  return longDay.format(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))));
}
