/**
 * What staff are told when they enter a reservation the booking page would
 * not take: a day the restaurant is closed, a time outside the opening
 * hours, a moment that has passed, one of the limits for online booking.
 * Staff may enter it anyway (a private party on the closed day, an entry
 * made after the fact), so these are warnings, not refusals.
 *
 * Pure: the form and the tests use it.
 */
import { specialDayOn, type SpecialHours } from "@/lib/calendar-closures";
import { addDaysStr, dateStrInTz, minuteOfDayInTz } from "@/lib/dates";
import { hoursOfDay, sameDayBookingClosed, shiftDayOfWeek } from "@/lib/opening-hours";

export type ShiftTimes = {
  /** 0 = Monday … 6 = Sunday, as in the `shifts` table. */
  dayOfWeek: number;
  /** "HH:MM"; the end may pass midnight ("26:00"). */
  startTime: string;
  endTime: string;
  isActive: boolean;
};

/** Special days from the opening-hours settings (`restaurant_closures`). */
export type EntryClosure = {
  /** YYYY-MM-DD, first day. */
  startDate: string;
  /** YYYY-MM-DD, last day (included). */
  endDate: string;
  /** The opening times of these days; empty or missing: closed. */
  hours?: SpecialHours[] | null;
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

/** What the restaurant takes online, as far as an entry by staff can go past it. */
export type OnlineLimits = {
  partySize: number;
  minPartySize?: number | null;
  /** "17:00": from then on nothing for the same day. */
  sameDayCutoff?: string | null;
  /** `startLimit` of /api/admin/tables/availability for the date and time. */
  startLimit?: { time: string; limit: number; guests: number } | null;
};

/** More guests at one start time than the restaurant takes online. */
export function startLimitWarning(limit: OnlineLimits["startLimit"], partySize: number): string | null {
  if (!limit || limit.guests + partySize <= limit.limit) return null;
  return `Um ${limit.time} Uhr kommen damit ${limit.guests + partySize} Gäste. Online sind höchstens ${limit.limit} je Startzeit möglich.`;
}

function limitWarnings(limits: OnlineLimits, date: string, now: Date): string[] {
  const { partySize, minPartySize, sameDayCutoff, startLimit } = limits;
  const out: string[] = [];
  if (sameDayBookingClosed({ sameDayCutoff }, date, now)) {
    out.push(`Online sind für heute seit ${sameDayCutoff} Uhr keine Reservierungen mehr möglich.`);
  }
  if (minPartySize && partySize < minPartySize) {
    out.push(`Online sind Reservierungen erst ab ${minPartySize} Personen möglich.`);
  }
  const full = startLimitWarning(startLimit, partySize);
  if (full) out.push(full);
  return out;
}

export function entryWarnings(input: {
  date: string;
  time: string;
  /** null while the opening hours are not known: no statement about them. */
  shifts: ShiftTimes[] | null;
  /** Special days of the restaurant; left out when they are not known. */
  closures?: readonly EntryClosure[] | null;
  limits?: OnlineLimits | null;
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
  const specialDays = input.closures ?? [];
  const special = specialDayOn(specialDays, date);
  if (special && !special.hours) {
    const reason = (special.note ?? "").trim();
    out.push(
      reason
        ? `An diesem Tag ist das Restaurant geschlossen (${reason}).`
        : "An diesem Tag ist das Restaurant geschlossen.",
    );
    return out;
  }

  if (shifts || special) {
    const hoursOf = (day: string) => hoursOfDay({ shifts: shifts ?? [], specialDays, state: undefined }, day).shifts;
    const todays = hoursOf(date);
    // A shift of the evening before that runs past midnight still counts.
    const lateNight = hoursOf(addDaysStr(date, -1)).some((s) => at + 1440 < minutes(s.endTime));
    const inside = todays.some((s) => at >= minutes(s.startTime) && at < minutes(s.endTime));
    if (!inside && !lateNight) {
      if (todays.length === 0) {
        out.push(`Am ${WEEKDAYS[shiftDayOfWeek(date)]} ist das Restaurant laut Öffnungszeiten geschlossen.`);
      } else {
        const ranges = todays.map((s) => `${clock(minutes(s.startTime))}–${clock(minutes(s.endTime))}`).join(", ");
        out.push(`${time.slice(0, 5)} Uhr liegt außerhalb der Öffnungszeiten (${ranges} Uhr).`);
      }
    }
  }
  if (input.limits) out.push(...limitWarnings(input.limits, date, now));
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
