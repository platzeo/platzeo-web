/**
 * When a restaurant is open on a date: the weekly hours, unless an entry for
 * single days replaces them.
 *
 * `hoursOfDay` is the one answer to that. The booking routes, the activities
 * that follow the restaurant's hours, the calendars and the staff form all
 * ask it; whether a time can be booked is decided on top of it in
 * lib/availability.ts.
 *
 * Pure: no database, so client components can use it. lib/closures.ts loads
 * what it needs.
 */
import { dateStrInTz, dayOfWeekStr, zonedDateTime } from "@/lib/dates";
import { specialDayOn, type SpecialHours } from "@/lib/calendar-closures";
import type { FederalState } from "@/lib/federal-state";
import { holidayOn, type HolidayKey } from "@/lib/holidays";

/** An opening time of a weekday, as in the table `shifts`. */
export interface ShiftLike {
  /** 0 = Monday … 6 = Sunday */
  dayOfWeek: number;
  /** "HH:MM" or "HH:MM:SS" */
  startTime: string;
  /** May pass midnight: "25:30" is 01:30 on the next day. */
  endTime: string;
  isActive: boolean;
  /** Guests that may arrive online at one start time; empty for no limit. */
  guestsPerStart?: number | null;
}

/** What decides the hours of a restaurant's days. */
export interface Opening<S extends ShiftLike = ShiftLike> {
  /** The weekly hours. */
  shifts: readonly S[];
  /** Closed days and days with hours of their own. */
  specialDays: readonly {
    id?: string;
    startDate: string;
    endDate: string;
    hours?: SpecialHours[] | null;
    /** What staff wrote; never part of `DayHours`. */
    note?: string | null;
  }[];
  /** See `stateOfRestaurant` (lib/federal-state.ts). */
  state: FederalState | null | undefined;
}

export interface DayHours {
  /** YYYY-MM-DD */
  date: string;
  /** The opening times, earliest first. Empty: closed. */
  shifts: ShiftLike[];
  /**
   * Set when an entry for this date replaces the weekly hours: closed, or
   * open at other times. `holiday` names the public holiday it falls on. What
   * staff wrote next to the entry is not part of it, so guests can see all of
   * this.
   */
  exception: { kind: "closed" | "hours"; holiday: HolidayKey | null } | null;
}

function minutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** Schema day-of-week (0 = Monday … 6 = Sunday) for a YYYY-MM-DD string. */
export function shiftDayOfWeek(date: string): number {
  return (dayOfWeekStr(date) + 6) % 7;
}

/** Active shifts of the weekday of `date`, ordered by start time. */
export function getShiftsForDate<T extends ShiftLike>(all: readonly T[], date: string): T[] {
  const dow = shiftDayOfWeek(date);
  return all
    .filter((s) => s.isActive && s.dayOfWeek === dow)
    .sort((a, b) => minutes(a.startTime) - minutes(b.startTime));
}

/**
 * Has online booking for `date` ended because it is today and the
 * restaurant's set time has come? Compares moments, not what the clock
 * shows: in the night the clocks go back it shows an hour twice.
 */
export function sameDayBookingClosed(
  restaurant: { sameDayCutoff?: string | null },
  date: string,
  now: Date = new Date(),
  tz?: string,
): boolean {
  if (!restaurant.sameDayCutoff || date !== dateStrInTz(now, tz)) return false;
  return now.getTime() >= zonedDateTime(date, restaurant.sameDayCutoff, tz).getTime();
}

/** The hours of a date, and why they differ from the week's where they do. */
export function hoursOfDay(opening: Opening, date: string): DayHours {
  const entry = specialDayOn(opening.specialDays, date);
  if (!entry) return { date, shifts: getShiftsForDate(opening.shifts, date), exception: null };
  const dayOfWeek = shiftDayOfWeek(date);
  const shifts = (entry.hours ?? []).map((h) => ({ ...h, dayOfWeek, isActive: true }));
  return {
    date,
    shifts: getShiftsForDate(shifts, date),
    exception: { kind: entry.hours ? "hours" : "closed", holiday: holidayOn(date, opening.state) },
  };
}
