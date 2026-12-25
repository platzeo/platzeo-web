/**
 * Opening hours of an activity (resource) and whether a booking fits them.
 *
 * Pure: no database, no imports from the server, so the admin form checks a
 * row with the same code that the API uses to refuse it.
 *
 * A window is stored per weekday as `startTime`–`endTime`. The end may lie
 * on the following day and is then written past 24:00, as the restaurant's
 * shifts do: "17:00"–"25:00" is open from 17:00 until 01:00.
 *
 * Minutes are wall-clock minutes of the restaurant's day (Europe/Berlin).
 * A booking is placed by the local time it starts at; its length is the
 * time that really passes, so a booking across a clock change keeps the
 * length the guest booked.
 */
import { addDaysStr, dateStrInTz, endOnClock, minuteOfDayInTz } from "@/lib/dates";

export const MINUTES_PER_DAY = 24 * 60;

/** Opening window of one day in minutes from local midnight; `endMin` may pass 1440. */
export interface OpeningWindow {
  startMin: number;
  endMin: number;
}

/** A row as the form and the API exchange it. */
export interface OpeningHoursRow {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  isActive?: boolean | null;
}

// ─── Clock strings ──────────────────────────────────────────────────

const CLOCK = /^(\d{1,2}):(\d{2})(?::\d{2})?$/;

/** "17:00", "17:00:00" or "25:30" → minutes; null when it is no time. */
export function clockToMinutes(value: string | null | undefined): number | null {
  const m = CLOCK.exec((value ?? "").trim());
  if (!m) return null;
  const hours = Number(m[1]);
  const minutes = Number(m[2]);
  if (hours > 47 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/** Minutes → "HH:MM"; hours above 23 stay as they are ("25:00"). */
export function minutesToClock(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** The stored form without seconds: "17:00:00" → "17:00". */
export function storedClock(value: string): string {
  const minutes = clockToMinutes(value);
  return minutes === null ? value : minutesToClock(minutes);
}

/** The time a clock shows: "25:00" → "01:00", "17:00:00" → "17:00". */
export function displayClock(value: string): string {
  const minutes = clockToMinutes(value);
  return minutes === null ? value : minutesToClock(minutes % MINUTES_PER_DAY);
}

/** Does this end lie on the day after the window starts? */
export function endsNextDay(endTime: string): boolean {
  const minutes = clockToMinutes(endTime);
  return minutes !== null && minutes >= MINUTES_PER_DAY;
}

/**
 * What the form sends for an end typed on a 24-hour clock: an end before
 * the start means the following day ("17:00" to "01:00" becomes "25:00").
 * An end equal to the start stays as it is; the check below refuses it.
 */
export function endForStorage(startTime: string, endClock: string): string {
  const start = clockToMinutes(startTime);
  const end = clockToMinutes(endClock);
  if (start === null || end === null) return endClock;
  const sameDay = end % MINUTES_PER_DAY;
  return minutesToClock(sameDay < start % MINUTES_PER_DAY ? sameDay + MINUTES_PER_DAY : sameDay);
}

/**
 * A window of exactly 24 hours: on a clock it starts and ends at the same
 * time, which `endForStorage` leaves as a window without length. The form
 * asks ("rund um die Uhr") and stores this end when the answer is yes.
 */
export function fullDayEnd(startTime: string): string | null {
  const start = clockToMinutes(startTime);
  return start === null ? null : minutesToClock((start % MINUTES_PER_DAY) + MINUTES_PER_DAY);
}

/** Is this stored window exactly 24 hours long? */
export function isFullDay(startTime: string, endTime: string): boolean {
  const start = clockToMinutes(startTime);
  const end = clockToMinutes(endTime);
  return start !== null && end !== null && end - start === MINUTES_PER_DAY;
}

// ─── Checking a set of hours ────────────────────────────────────────

export const HOURS_MESSAGES = {
  invalidTime: "Bitte eine Uhrzeit im Format HH:MM eingeben.",
  empty: "Beginn und Ende sind gleich. Das Zeitfenster hätte keine Dauer.",
  reversed: "Das Ende muss nach dem Beginn liegen.",
  tooLong: "Ein Zeitfenster darf höchstens 24 Stunden dauern.",
  overlap: "Dieses Zeitfenster überschneidet sich mit einem anderen am selben Tag.",
  overlapPreviousDay: "Dieses Zeitfenster überschneidet sich mit dem des Vortags, das über Mitternacht läuft.",
} as const;

/**
 * One German message per row that cannot be saved, keyed by the row's index.
 * Refused: a window without length, an end before the start, more than 24
 * hours, and two windows of one day that overlap (also the part of a window
 * that runs into the next day against that day's windows). Rows switched
 * off (`isActive: false`) are not compared with others.
 */
export function openingHoursProblems(rows: readonly OpeningHoursRow[]): Record<number, string> {
  const problems: Record<number, string> = {};
  const windows: ({ day: number; startMin: number; endMin: number } | null)[] = rows.map((row, i) => {
    const startMin = clockToMinutes(row.startTime);
    const endMin = clockToMinutes(row.endTime);
    if (startMin === null || endMin === null || startMin >= MINUTES_PER_DAY) {
      problems[i] = HOURS_MESSAGES.invalidTime;
      return null;
    }
    if (endMin === startMin) problems[i] = HOURS_MESSAGES.empty;
    else if (endMin < startMin) problems[i] = HOURS_MESSAGES.reversed;
    else if (endMin - startMin > MINUTES_PER_DAY) problems[i] = HOURS_MESSAGES.tooLong;
    if (problems[i] || row.isActive === false) return null;
    return { day: row.dayOfWeek, startMin, endMin };
  });

  for (let i = 0; i < windows.length; i++) {
    const a = windows[i];
    if (!a) continue;
    for (let j = 0; j < windows.length; j++) {
      const b = windows[j];
      if (!b || i === j) continue;
      // The later row of a pair carries the message, so the first one a
      // person entered stays untouched.
      if (b.day === a.day && j < i && a.startMin < b.endMin && b.startMin < a.endMin) {
        problems[i] ??= HOURS_MESSAGES.overlap;
      }
      // b runs past midnight into a's day.
      if ((b.day + 1) % 7 === a.day && b.endMin > MINUTES_PER_DAY && a.startMin < b.endMin - MINUTES_PER_DAY) {
        problems[i] ??= HOURS_MESSAGES.overlapPreviousDay;
      }
    }
  }
  return problems;
}

/** Rows as they are stored: times without seconds, in the order of the week. */
export function normaliseOpeningHours<T extends OpeningHoursRow>(rows: readonly T[]): T[] {
  return rows
    .map((row) => ({ ...row, startTime: storedClock(row.startTime), endTime: storedClock(row.endTime) }))
    .sort(
      (a, b) =>
        a.dayOfWeek - b.dayOfWeek || (clockToMinutes(a.startTime) ?? 0) - (clockToMinutes(b.startTime) ?? 0),
    );
}

// ─── Does a booking fit? ────────────────────────────────────────────

/** Windows of a day from stored rows; overlapping or touching ones become one. */
export function openingWindows(rows: readonly Pick<OpeningHoursRow, "startTime" | "endTime">[]): OpeningWindow[] {
  const sorted = rows
    .map((row) => ({ startMin: clockToMinutes(row.startTime), endMin: clockToMinutes(row.endTime) }))
    .filter((w): w is OpeningWindow => w.startMin !== null && w.endMin !== null && w.endMin > w.startMin)
    .sort((a, b) => a.startMin - b.startMin);
  const out: OpeningWindow[] = [];
  for (const w of sorted) {
    const last = out[out.length - 1];
    if (last && w.startMin <= last.endMin) last.endMin = Math.max(last.endMin, w.endMin);
    else out.push({ ...w });
  }
  return out;
}

/**
 * The durations the booking page offers: from the minimum in steps of the
 * slot grid up to the maximum. The public routes accept exactly these, so a
 * booking of 75 minutes cannot slip in where the page offers 60 and 90.
 */
export function offeredDurations(rules: BookingTimeRules): number[] {
  const interval = Math.max(5, rules.slotIntervalMinutes || 30);
  const out: number[] = [];
  for (let d = rules.minDurationMinutes; d <= rules.maxDurationMinutes; d += interval) out.push(d);
  return out;
}

/** Is this one of the durations the booking page offers? */
export function isOfferedDuration(rules: BookingTimeRules, durationMinutes: number): boolean {
  if (durationMinutes < rules.minDurationMinutes || durationMinutes > rules.maxDurationMinutes) return false;
  const interval = Math.max(5, rules.slotIntervalMinutes || 30);
  return (durationMinutes - rules.minDurationMinutes) % interval === 0;
}

export type BookingTimeProblem =
  /** Nothing is open on that day. */
  | "closed"
  /** The day is open, but not from this minute or not for this long. */
  | "outside_hours"
  /** Inside a window, but not on a start time the slot grid offers. */
  | "off_grid"
  | "too_short"
  | "too_long";

export interface BookingTimeRules {
  slotIntervalMinutes: number;
  minDurationMinutes: number;
  maxDurationMinutes: number;
}

/**
 * Whether a booking from local minute `startMin` for `durationMinutes` fits
 * the windows of its day. `earlierWindows` are the windows of the day
 * before: a start after midnight can belong to a window that opened the
 * evening before (00:30 inside Friday's 17:00–25:00).
 *
 * The grid starts at the opening of each window, as on the booking page:
 * with a window from 10:00 and a 30-minute grid, 15:00 and 15:30 are
 * offered, 15:10 is not.
 */
export function bookingTimeProblem(
  rules: BookingTimeRules,
  startMin: number,
  durationMinutes: number,
  windows: readonly OpeningWindow[],
  earlierWindows: readonly OpeningWindow[] = [],
  /** Differs from the sum in the nights the clocks change (`endOnClock`). */
  endMin: number = startMin + durationMinutes,
): BookingTimeProblem | null {
  if (durationMinutes < rules.minDurationMinutes) return "too_short";
  if (durationMinutes > rules.maxDurationMinutes) return "too_long";

  const candidates: OpeningWindow[] = [
    ...windows,
    // Yesterday's windows that reach into today, in today's minutes.
    ...earlierWindows
      .filter((w) => w.endMin > MINUTES_PER_DAY)
      .map((w) => ({ startMin: w.startMin - MINUTES_PER_DAY, endMin: w.endMin - MINUTES_PER_DAY })),
  ];
  if (candidates.length === 0) return "closed";

  const interval = Math.max(5, rules.slotIntervalMinutes || 30);
  let insideAWindow = false;
  for (const w of candidates) {
    if (startMin < w.startMin || endMin > w.endMin) continue;
    insideAWindow = true;
    if ((startMin - w.startMin) % interval === 0) return null;
  }
  return insideAWindow ? "off_grid" : "outside_hours";
}

/**
 * The same question for two instants. `windowsFor` gives the windows of a
 * restaurant day (YYYY-MM-DD); the caller loads them beforehand for
 * `bookingDays(startsAt)`.
 */
export function bookingInstantProblem(
  rules: BookingTimeRules,
  startsAt: Date,
  endsAt: Date,
  windowsFor: (date: string) => readonly OpeningWindow[],
  tz?: string,
): BookingTimeProblem | null {
  // To the minute: a start with seconds is on no grid.
  if (startsAt.getTime() % 60_000 !== 0) return "off_grid";
  const durationMinutes = Math.round((endsAt.getTime() - startsAt.getTime()) / 60_000);
  const [day, dayBefore] = bookingDays(startsAt, tz);
  const startMin = minuteOfDayInTz(startsAt, tz);
  return bookingTimeProblem(
    rules,
    startMin,
    durationMinutes,
    windowsFor(day),
    windowsFor(dayBefore),
    endOnClock(day, startMin, durationMinutes, tz),
  );
}

/** The restaurant day a booking starts on, and the day before. */
export function bookingDays(startsAt: Date, tz?: string): [string, string] {
  const day = dateStrInTz(startsAt, tz);
  return [day, addDaysStr(day, -1)];
}
