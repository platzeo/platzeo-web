/**
 * Who is in the house right now.
 *
 * A party that is seated stays "here now" until its visit is completed,
 * whatever date its reservation carries. A restaurant that serves past
 * midnight has guests at the tables whose reservation is dated yesterday:
 * at 00:14 they are not part of the new day's list, and they are still
 * sitting there. Every screen that names the party at a table, counts the
 * guests in the house or asks before a table is set free therefore reads
 * the day's list together with the parties still seated from an earlier day
 * (`GET /api/admin/reservations?date=<today>&include=seated`).
 *
 * "Today" itself stays the restaurant's calendar day (lib/dates.ts); only a
 * seated party outlives it. There is no hour at which it is dropped: a table
 * somebody forgot to complete stays visible until somebody completes it.
 *
 * Client-safe: lib/dates only.
 */
import { DEFAULT_TIMEZONE, addDaysStr, dateStrInTz, timeStrInTz, zonedDateTime } from "@/lib/dates";

type Dated = { date: string; status: string };

/**
 * When the party sat down (`seatedAt`, recorded since migration 0067), as
 * the restaurant's day and "HH:MM". Without it (a party seated before the
 * column, or a row that does not carry it) the reserved date and time.
 */
export function seatedMoment(
  r: { date: string; time: string; seatedAt?: Date | string | null },
  tz: string = DEFAULT_TIMEZONE,
): { date: string; time: string } {
  if (r.seatedAt) {
    const at = r.seatedAt instanceof Date ? r.seatedAt : new Date(r.seatedAt);
    if (!Number.isNaN(at.getTime())) return { date: dateStrInTz(at, tz), time: timeStrInTz(at, tz) };
  }
  return { date: r.date, time: (r.time || "00:00").slice(0, 5) };
}

/**
 * Split the answer of `?date=<day>&include=seated` into the day's own rows
 * and the parties still seated from an earlier day.
 */
export function splitDayList<R extends Dated>(rows: R[], day: string): { ofDay: R[]; stillSeated: R[] } {
  const ofDay: R[] = [];
  const stillSeated: R[] = [];
  for (const row of rows) {
    if (row.date === day) ofDay.push(row);
    else if (row.status === "seated" && row.date < day) stillSeated.push(row);
  }
  return { ofDay, stillSeated };
}

/**
 * Every party that sits in the house at `now`: the seated ones of today and
 * the ones still seated from an earlier day, the longest-sitting first.
 */
export function seatedNow<R extends Dated & { time: string }>(
  rows: R[],
  now: Date = new Date(),
  tz: string = DEFAULT_TIMEZONE,
): R[] {
  const today = dateStrInTz(now, tz);
  return rows
    .filter((r) => r.status === "seated" && r.date <= today)
    .sort((a, b) => (a.date === b.date ? a.time.localeCompare(b.time) : a.date.localeCompare(b.date)));
}

/** Whole minutes since the reserved time of `r`, across midnight and clock changes. */
export function minutesSince(
  r: { date: string; time: string },
  now: Date = new Date(),
  tz: string = DEFAULT_TIMEZONE,
): number {
  const start = zonedDateTime(r.date, (r.time || "00:00").slice(0, 5), tz);
  return Math.floor((now.getTime() - start.getTime()) / 60_000);
}

/**
 * Minutes a seated party has stayed beyond its planned duration, or 0,
 * counted from when it sat down (`seatedMoment`). Also right for a party of
 * yesterday evening that is still there after midnight.
 */
export function overtimeMinutes(
  r: { date: string; time: string; status: string; durationMinutes?: number | null; seatedAt?: Date | string | null },
  now: Date = new Date(),
  tz: string = DEFAULT_TIMEZONE,
): number {
  if (r.status !== "seated") return 0;
  return Math.max(0, minutesSince(seatedMoment(r, tz), now, tz) - (r.durationMinutes || 90));
}

/**
 * Since when a party sits, for staff: "19:30 Uhr" for today, "gestern 22:30
 * Uhr" for the evening before, "07.10. 22:30 Uhr" for anything older.
 */
export function seatedSinceLabel(
  r: { date: string; time: string; seatedAt?: Date | string | null },
  now: Date = new Date(),
  tz: string = DEFAULT_TIMEZONE,
): string {
  const today = dateStrInTz(now, tz);
  const since = seatedMoment(r, tz);
  const time = `${since.time} Uhr`;
  if (since.date === today) return time;
  if (since.date === addDaysStr(today, -1)) return `gestern ${time}`;
  const [, month, day] = since.date.split("-");
  return `${day}.${month}. ${time}`;
}
