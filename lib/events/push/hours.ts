/**
 * "Is the restaurant open right now?", for the push preference "quiet
 * outside opening hours". Pure; unit tested.
 *
 * Open means: inside an active shift, or within an hour before it starts or
 * after it ends. Staff are in the house before the first guest and after the
 * last one. A restaurant without any shift has no opening hours to be quiet
 * outside of, so it counts as open.
 */
import { timeToMinutes } from "@/lib/availability";

export type ShiftHours = {
  /** 0 = Monday … 6 = Sunday, as stored in `shifts.day_of_week`. */
  dayOfWeek: number;
  startTime: string;
  /** May run past midnight: "01:00" after a start of "17:00", or "25:00". */
  endTime: string;
  isActive: boolean;
};

export const OPEN_MARGIN_MINUTES = 60;

/**
 * @param weekday   0 = Monday … 6 = Sunday, in the restaurant's time zone
 * @param minute    minutes since local midnight
 */
export function isWithinOpeningHours(shifts: readonly ShiftHours[], weekday: number, minute: number): boolean {
  const active = shifts.filter((s) => s.isActive);
  if (active.length === 0) return true;
  const yesterday = (weekday + 6) % 7;

  for (const shift of active) {
    const start = timeToMinutes(shift.startTime);
    let end = timeToMinutes(shift.endTime);
    if (end <= start) end += 24 * 60;
    const from = start - OPEN_MARGIN_MINUTES;
    const to = end + OPEN_MARGIN_MINUTES;

    if (shift.dayOfWeek === weekday && minute >= from && minute <= to) return true;
    // A shift of yesterday that is still running after midnight.
    if (shift.dayOfWeek === yesterday && minute + 24 * 60 <= to) return true;
    // A shift of tomorrow that opens shortly after midnight.
    if (shift.dayOfWeek === (weekday + 1) % 7 && minute - 24 * 60 >= from) return true;
  }
  return false;
}
