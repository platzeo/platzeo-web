/**
 * "Today" for the activities on the floor plan (AR-09). An activity whose
 * hours run past midnight (17:00 to 25:00) is booked at 00:30 as part of the
 * evening before, so for the room the day does not end at midnight: it runs
 * on until the morning, like a visit in the calendar (lib/calendar-visits.ts
 * uses the same hour).
 *
 * Client-safe: lib/dates only.
 */
import { DEFAULT_TIMEZONE, addDaysStr, dateStrInTz, zonedDateTime, zonedMidnight } from "@/lib/dates";

/** A start after midnight still belongs to the evening before until this hour. */
export const NIGHT_ENDS_HOUR = 6;

/**
 * The stretch the floor plan calls "heute" at `now`: from the restaurant's
 * midnight (`start`) to 06:00 the next morning (`end`). `midnight` is the
 * coming midnight: a start from there on is "nach Mitternacht".
 */
export function floorDay(
  now: Date = new Date(),
  tz: string = DEFAULT_TIMEZONE,
): { start: Date; midnight: Date; end: Date } {
  const today = dateStrInTz(now, tz);
  const tomorrow = addDaysStr(today, 1);
  return {
    start: zonedMidnight(today, tz),
    midnight: zonedMidnight(tomorrow, tz),
    end: zonedDateTime(tomorrow, `${String(NIGHT_ENDS_HOUR).padStart(2, "0")}:00`, tz),
  };
}

/** Whether a booking shows in the floor plan's list for that day: it starts before the end and is not over before the start. */
export function inFloorDay(
  booking: { startsAt: string | Date; endsAt: string | Date },
  day: { start: Date; end: Date },
): boolean {
  return (
    new Date(booking.startsAt).getTime() < day.end.getTime() &&
    new Date(booking.endsAt).getTime() > day.start.getTime()
  );
}
