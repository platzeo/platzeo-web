/**
 * What staff are told when they enter a reservation the booking page would
 * not take: a day the restaurant is closed, a time outside the opening
 * hours, a moment that has passed. Staff may enter it anyway (a private
 * party on the closed day, an entry made after the fact), so these are
 * warnings, not refusals.
 *
 * Pure, no imports besides the date helpers: the form and the tests use it.
 */
import { addDaysStr, dateStrInTz, dayOfWeekStr, minuteOfDayInTz } from "@/lib/dates";

export type ShiftTimes = {
  /** 0 = Monday … 6 = Sunday, as in the `shifts` table. */
  dayOfWeek: number;
  /** "HH:MM"; the end may pass midnight ("26:00"). */
  startTime: string;
  endTime: string;
  isActive: boolean;
};

/** A closed day or range from the opening-hours settings (`restaurant_closures`). */
export type EntryClosure = {
  /** YYYY-MM-DD, first closed day. */
  startDate: string;
  /** YYYY-MM-DD, last closed day (included). */
  endDate: string;
  /** Why, as the restaurant entered it ("Betriebsferien"). */
  note?: string | null;
};

const WEEKDAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];

function minutes(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

function clock(total: number): string {
  const m = ((total % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** Monday-based weekday of a YYYY-MM-DD string. */
function weekday(date: string): number {
  const js = dayOfWeekStr(date); // 0 = Sunday
  return js === 0 ? 6 : js - 1;
}

export function entryWarnings(input: {
  date: string;
  time: string;
  /** null while the opening hours are not known: no statement about them. */
  shifts: ShiftTimes[] | null;
  /** Closed days of the restaurant; left out when they are not known. */
  closures?: readonly EntryClosure[] | null;
  now?: Date;
}): string[] {
  const { date, time, shifts } = input;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}/.test(time)) return [];
  const now = input.now ?? new Date();
  const out: string[] = [];
  const at = minutes(time);

  const today = dateStrInTz(now);
  // A quarter of an hour of grace: the guest who is just being entered.
  if (date < today || (date === today && at < minuteOfDayInTz(now) - 15)) {
    out.push("Dieser Termin liegt in der Vergangenheit.");
  }

  // A closed day says more than the weekly hours of its weekday: it is the
  // only thing said about the opening.
  const closure = (input.closures ?? []).find((c) => c.startDate <= date && date <= c.endDate);
  if (closure) {
    const reason = (closure.note ?? "").trim();
    out.push(
      reason
        ? `An diesem Tag ist das Restaurant geschlossen (${reason}).`
        : "An diesem Tag ist das Restaurant geschlossen.",
    );
    return out;
  }

  if (shifts) {
    const active = shifts.filter((s) => s.isActive);
    const dow = weekday(date);
    const todays = active.filter((s) => s.dayOfWeek === dow);
    // A shift of the evening before that runs past midnight still counts.
    const before = weekday(addDaysStr(date, -1));
    const lateNight = active.some(
      (s) => s.dayOfWeek === before && minutes(s.endTime) > 1440 && at + 1440 < minutes(s.endTime),
    );
    const inside = todays.some((s) => at >= minutes(s.startTime) && at < minutes(s.endTime));
    if (!inside && !lateNight) {
      if (todays.length === 0) {
        out.push(`Am ${WEEKDAYS[dow]} ist das Restaurant laut Öffnungszeiten geschlossen.`);
      } else {
        const ranges = todays
          .slice()
          .sort((a, b) => minutes(a.startTime) - minutes(b.startTime))
          .map((s) => `${clock(minutes(s.startTime))}–${clock(minutes(s.endTime))}`)
          .join(", ");
        out.push(`${time.slice(0, 5)} Uhr liegt außerhalb der Öffnungszeiten (${ranges} Uhr).`);
      }
    }
  }
  return out;
}

/** Every time of the day in steps of `interval` minutes, for the staff form. */
export function allDayTimes(interval: number): string[] {
  const step = Math.min(30, Math.max(5, interval || 30));
  const out: string[] = [];
  for (let m = 0; m < 1440; m += step) out.push(clock(m));
  return out;
}

/** The first time in `times` that is not before "now" on `date`; `fallback` on other days. */
export function defaultEntryTime(times: string[], date: string, fallback: string, now: Date = new Date()): string {
  if (date !== dateStrInTz(now)) return times.includes(fallback) ? fallback : (times[0] ?? fallback);
  const nowMin = minuteOfDayInTz(now);
  const wanted = Math.max(nowMin, minutes(fallback));
  return times.find((t) => minutes(t) >= wanted) ?? times[times.length - 1] ?? fallback;
}
