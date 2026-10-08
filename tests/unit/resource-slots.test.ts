import { describe, expect, it } from "vitest";
import {
  HOURS_MESSAGES,
  bookingInstantProblem,
  bookingTimeProblem,
  clockToMinutes,
  displayClock,
  endForStorage,
  endsNextDay,
  isOfferedDuration,
  normaliseOpeningHours,
  offeredDurations,
  openingHoursProblems,
  openingWindows,
  storedClock,
  type OpeningWindow,
} from "@/lib/resource-slots";
import { zonedDateTime } from "@/lib/dates";

const RULES = { slotIntervalMinutes: 30, minDurationMinutes: 60, maxDurationMinutes: 120 };
const row = (dayOfWeek: number, startTime: string, endTime: string, isActive = true) => ({
  dayOfWeek,
  startTime,
  endTime,
  isActive,
});
/** 10:00–22:00 every day, the activity of the finding. */
const TEN_TO_TEN: OpeningWindow[] = [{ startMin: 600, endMin: 1320 }];
const at = (date: string, time: string) => zonedDateTime(date, time, "Europe/Berlin");
const plusMinutes = (d: Date, minutes: number) => new Date(d.getTime() + minutes * 60_000);

// AR-06: 75 minutes were accepted where the page offers 60 and 90.
describe("the durations the booking page offers", () => {
  it("run from the minimum in steps of the slot grid up to the maximum", () => {
    expect(offeredDurations(RULES)).toEqual([60, 90, 120]);
    expect(offeredDurations({ slotIntervalMinutes: 30, minDurationMinutes: 45, maxDurationMinutes: 120 })).toEqual([45, 75, 105]);
    expect(offeredDurations({ slotIntervalMinutes: 60, minDurationMinutes: 240, maxDurationMinutes: 480 })).toEqual([240, 300, 360, 420, 480]);
    expect(offeredDurations({ slotIntervalMinutes: 30, minDurationMinutes: 60, maxDurationMinutes: 60 })).toEqual([60]);
  });

  it("are the only ones accepted", () => {
    for (const d of [60, 90, 120]) expect(isOfferedDuration(RULES, d), String(d)).toBe(true);
    for (const d of [30, 59, 75, 100, 121, 150]) expect(isOfferedDuration(RULES, d), String(d)).toBe(false);
    // The steps start at the minimum, not at zero.
    const odd = { slotIntervalMinutes: 30, minDurationMinutes: 45, maxDurationMinutes: 120 };
    expect(isOfferedDuration(odd, 75)).toBe(true);
    expect(isOfferedDuration(odd, 60)).toBe(false);
    expect(isOfferedDuration(odd, 120)).toBe(false);
  });
});

describe("clock strings", () => {
  it("reads times with and without seconds and past midnight", () => {
    expect(clockToMinutes("17:00")).toBe(1020);
    expect(clockToMinutes("17:00:00")).toBe(1020);
    expect(clockToMinutes("25:30")).toBe(1530);
    expect(clockToMinutes("")).toBeNull();
    expect(clockToMinutes("48:00")).toBeNull();
    expect(clockToMinutes("12:60")).toBeNull();
    expect(clockToMinutes("abc")).toBeNull();
  });

  it("shows a stored end past midnight as the time on the clock", () => {
    expect(displayClock("25:00")).toBe("01:00");
    expect(displayClock("17:00:00")).toBe("17:00");
    expect(displayClock("24:00")).toBe("00:00");
    expect(storedClock("17:00:00")).toBe("17:00");
    expect(storedClock("25:00")).toBe("25:00");
    expect(endsNextDay("25:00")).toBe(true);
    expect(endsNextDay("24:00")).toBe(true);
    expect(endsNextDay("23:59")).toBe(false);
  });

  it("stores an end before the start as a time on the following day", () => {
    expect(endForStorage("17:00", "01:00")).toBe("25:00");
    expect(endForStorage("17:00", "00:00")).toBe("24:00");
    expect(endForStorage("10:00", "22:00")).toBe("22:00");
    // Typed again on a row that already ran past midnight.
    expect(endForStorage("17:00", "25:00")).toBe("25:00");
    // Equal times stay equal, so the check can say that the window is empty.
    expect(endForStorage("18:00", "18:00")).toBe("18:00");
  });
});

describe("openingHoursProblems", () => {
  it("accepts ordinary hours and hours past midnight", () => {
    expect(
      openingHoursProblems([
        row(0, "10:00", "22:00"),
        row(4, "17:00", "25:00"),
        row(5, "17:00", "25:00"),
        row(6, "12:00", "14:00"),
        row(6, "17:00", "22:00"),
      ]),
    ).toEqual({});
  });

  it("refuses a window without length, a reversed one and one longer than a day", () => {
    expect(openingHoursProblems([row(2, "18:00", "18:00")])).toEqual({ 0: HOURS_MESSAGES.empty });
    expect(openingHoursProblems([row(1, "22:00", "10:00")])).toEqual({ 0: HOURS_MESSAGES.reversed });
    expect(openingHoursProblems([row(1, "08:00", "32:01")])).toEqual({ 0: HOURS_MESSAGES.tooLong });
    // Exactly 24 hours is the longest window there is.
    expect(openingHoursProblems([row(1, "08:00", "32:00")])).toEqual({});
  });

  it("refuses a time that is none", () => {
    expect(openingHoursProblems([row(0, "", "22:00")])).toEqual({ 0: HOURS_MESSAGES.invalidTime });
    expect(openingHoursProblems([row(0, "10:00", "99:00")])).toEqual({ 0: HOURS_MESSAGES.invalidTime });
    // A start is a time of the day itself.
    expect(openingHoursProblems([row(0, "25:00", "26:00")])).toEqual({ 0: HOURS_MESSAGES.invalidTime });
  });

  it("names the later one of two windows that overlap on a day", () => {
    expect(openingHoursProblems([row(0, "10:00", "22:00"), row(0, "12:00", "14:00")])).toEqual({
      1: HOURS_MESSAGES.overlap,
    });
    // Touching windows do not overlap.
    expect(openingHoursProblems([row(0, "10:00", "14:00"), row(0, "14:00", "22:00")])).toEqual({});
    // Other days do not matter.
    expect(openingHoursProblems([row(0, "10:00", "22:00"), row(1, "12:00", "14:00")])).toEqual({});
  });

  it("sees the part of a window that runs into the next day", () => {
    // Friday until 02:00, Saturday from 01:00.
    expect(openingHoursProblems([row(4, "17:00", "26:00"), row(5, "01:00", "05:00")])).toEqual({
      1: HOURS_MESSAGES.overlapPreviousDay,
    });
    // Sunday night into Monday morning.
    expect(openingHoursProblems([row(0, "00:30", "03:00"), row(6, "20:00", "25:00")])).toEqual({
      0: HOURS_MESSAGES.overlapPreviousDay,
    });
    expect(openingHoursProblems([row(4, "17:00", "25:00"), row(5, "01:00", "05:00")])).toEqual({});
  });

  it("leaves rows that are switched off out of the comparison", () => {
    expect(openingHoursProblems([row(0, "10:00", "22:00"), row(0, "12:00", "14:00", false)])).toEqual({});
    // Its own times are still checked.
    expect(openingHoursProblems([row(0, "12:00", "12:00", false)])).toEqual({ 0: HOURS_MESSAGES.empty });
  });
});

describe("normaliseOpeningHours", () => {
  it("drops seconds and sorts by day and start", () => {
    expect(
      normaliseOpeningHours([row(4, "17:00:00", "25:00"), row(0, "17:00:00", "22:00"), row(0, "10:00:00", "14:00")]),
    ).toEqual([row(0, "10:00", "14:00"), row(0, "17:00", "22:00"), row(4, "17:00", "25:00")]);
  });
});

describe("openingWindows", () => {
  it("merges windows that overlap or touch and drops broken rows", () => {
    expect(
      openingWindows([
        { startTime: "17:00:00", endTime: "25:00" },
        { startTime: "10:00:00", endTime: "14:00" },
        { startTime: "14:00:00", endTime: "15:00" },
        { startTime: "22:00:00", endTime: "10:00" },
      ]),
    ).toEqual([
      { startMin: 600, endMin: 900 },
      { startMin: 1020, endMin: 1500 },
    ]);
  });
});

describe("bookingTimeProblem", () => {
  it("answers the four requests of the finding", () => {
    // 03:00–04:00, 22:30–23:30, 15:10–16:10, 13:00–14:15 against 10:00–22:00.
    expect(bookingTimeProblem(RULES, 180, 60, TEN_TO_TEN)).toBe("outside_hours");
    expect(bookingTimeProblem(RULES, 1350, 60, TEN_TO_TEN)).toBe("outside_hours");
    expect(bookingTimeProblem(RULES, 910, 60, TEN_TO_TEN)).toBe("off_grid");
    // 75 minutes are inside the duration limits; the booking page offers the
    // lengths it likes, the grid is about the start.
    expect(bookingTimeProblem(RULES, 780, 75, TEN_TO_TEN)).toBeNull();
    expect(bookingTimeProblem(RULES, 780, 60, TEN_TO_TEN)).toBeNull();
  });

  it("keeps to the shortest and longest duration", () => {
    expect(bookingTimeProblem(RULES, 780, 45, TEN_TO_TEN)).toBe("too_short");
    expect(bookingTimeProblem(RULES, 780, 150, TEN_TO_TEN)).toBe("too_long");
    expect(bookingTimeProblem(RULES, 780, 120, TEN_TO_TEN)).toBeNull();
  });

  it("needs the whole booking inside a window", () => {
    expect(bookingTimeProblem(RULES, 1260, 60, TEN_TO_TEN)).toBeNull(); // 21:00–22:00
    expect(bookingTimeProblem(RULES, 1290, 60, TEN_TO_TEN)).toBe("outside_hours"); // 21:30–22:30
    expect(bookingTimeProblem(RULES, 570, 60, TEN_TO_TEN)).toBe("outside_hours"); // 09:30–10:30
  });

  it("says closed when nothing is open that day", () => {
    expect(bookingTimeProblem(RULES, 780, 60, [])).toBe("closed");
  });

  it("starts the grid at the opening of each window", () => {
    const windows: OpeningWindow[] = [
      { startMin: 615, endMin: 840 }, // 10:15–14:00
      { startMin: 1020, endMin: 1320 }, // 17:00–22:00
    ];
    expect(bookingTimeProblem(RULES, 645, 60, windows)).toBeNull(); // 10:45
    expect(bookingTimeProblem(RULES, 660, 60, windows)).toBe("off_grid"); // 11:00
    expect(bookingTimeProblem(RULES, 1050, 60, windows)).toBeNull(); // 17:30
    expect(bookingTimeProblem(RULES, 870, 60, windows)).toBe("outside_hours"); // 14:30, the break
  });

  it("takes a booking that ends after midnight in a window until 25:00", () => {
    const evening: OpeningWindow[] = [{ startMin: 1020, endMin: 1500 }]; // 17:00–25:00
    expect(bookingTimeProblem(RULES, 1410, 60, evening)).toBeNull(); // 23:30–00:30
    expect(bookingTimeProblem(RULES, 1380, 120, evening)).toBeNull(); // 23:00–01:00
    expect(bookingTimeProblem(RULES, 1410, 120, evening)).toBe("outside_hours"); // 23:30–01:30
  });

  it("takes a start after midnight from the window of the evening before", () => {
    const evening: OpeningWindow[] = [{ startMin: 1020, endMin: 1500 }];
    // Saturday 00:00–01:00: nothing of Saturday's own evening fits, Friday's does.
    expect(bookingTimeProblem(RULES, 0, 60, evening, evening)).toBeNull();
    expect(bookingTimeProblem(RULES, 30, 60, evening, evening)).toBe("outside_hours"); // 00:30–01:30
    const untilTwo: OpeningWindow[] = [{ startMin: 1020, endMin: 1560 }]; // 17:00–26:00
    expect(bookingTimeProblem(RULES, 10, 60, untilTwo, untilTwo)).toBe("off_grid"); // 00:10–01:10
    // Without an evening before, the early morning is closed.
    expect(bookingTimeProblem(RULES, 0, 60, evening, [])).toBe("outside_hours");
    expect(bookingTimeProblem(RULES, 0, 60, [], evening)).toBeNull();
  });
});

describe("bookingInstantProblem", () => {
  // Restaurant shifts as a restaurant that follows its own hours has them:
  // lunch and dinner on weekdays, the evening until 01:00 on Friday.
  const shiftsByDay: Record<string, OpeningWindow[]> = {
    "2026-10-09": [
      { startMin: 690, endMin: 870 }, // 11:30–14:30
      { startMin: 1020, endMin: 1500 }, // 17:00–25:00
    ],
    "2026-10-10": [{ startMin: 1020, endMin: 1500 }],
  };
  const windowsFor = (date: string) => shiftsByDay[date] ?? TEN_TO_TEN;

  it("reads the start in restaurant time, whatever the server's zone", () => {
    // The suite runs in UTC; 19:00 in Berlin is 17:00 UTC in October.
    const start = at("2026-10-12", "19:00");
    expect(start.toISOString()).toBe("2026-10-12T17:00:00.000Z");
    expect(bookingInstantProblem(RULES, start, plusMinutes(start, 60), windowsFor)).toBeNull();
    const night = at("2026-10-12", "03:00");
    expect(bookingInstantProblem(RULES, night, plusMinutes(night, 60), windowsFor)).toBe("outside_hours");
  });

  it("follows the restaurant's shifts of that day", () => {
    const lunch = at("2026-10-09", "12:00");
    expect(bookingInstantProblem(RULES, lunch, plusMinutes(lunch, 60), windowsFor)).toBeNull();
    const pause = at("2026-10-09", "15:00");
    expect(bookingInstantProblem(RULES, pause, plusMinutes(pause, 60), windowsFor)).toBe("outside_hours");
    const late = at("2026-10-09", "23:30");
    expect(bookingInstantProblem(RULES, late, plusMinutes(late, 90), windowsFor)).toBeNull();
    // Saturday 00:00 belongs to Friday's shift.
    const afterMidnight = at("2026-10-10", "00:00");
    expect(bookingInstantProblem(RULES, afterMidnight, plusMinutes(afterMidnight, 60), windowsFor)).toBeNull();
    // Sunday 00:30 belongs to Saturday's; 01:30 is after closing.
    const sunday = at("2026-10-11", "00:00");
    expect(bookingInstantProblem(RULES, sunday, plusMinutes(sunday, 60), windowsFor)).toBeNull();
    const sundayLate = at("2026-10-11", "01:00");
    expect(bookingInstantProblem(RULES, sundayLate, plusMinutes(sundayLate, 60), windowsFor)).toBe("outside_hours");
  });

  it("refuses a start with seconds", () => {
    const start = new Date(at("2026-10-12", "19:00").getTime() + 30_000);
    expect(bookingInstantProblem(RULES, start, plusMinutes(start, 60), windowsFor)).toBe("off_grid");
  });

  it("stays on the clock on the days the clocks change", () => {
    // 25 October 2026: 03:00 becomes 02:00 (CEST → CET).
    const before = at("2026-10-24", "19:00");
    const onTheDay = at("2026-10-25", "19:00");
    expect(before.toISOString()).toBe("2026-10-24T17:00:00.000Z");
    expect(onTheDay.toISOString()).toBe("2026-10-25T18:00:00.000Z");
    expect(bookingInstantProblem(RULES, onTheDay, plusMinutes(onTheDay, 60), windowsFor)).toBeNull();
    // 22:00 local is closing time on both days, although 25 hours lie between.
    for (const day of ["2026-10-24", "2026-10-25"]) {
      const last = at(day, "21:00");
      expect(bookingInstantProblem(RULES, last, plusMinutes(last, 60), windowsFor)).toBeNull();
      const tooLate = at(day, "21:30");
      expect(bookingInstantProblem(RULES, tooLate, plusMinutes(tooLate, 60), windowsFor)).toBe("outside_hours");
    }
    // 29 March 2026: 02:00 becomes 03:00 (CET → CEST).
    const spring = at("2026-03-29", "10:00");
    expect(spring.toISOString()).toBe("2026-03-29T08:00:00.000Z");
    expect(bookingInstantProblem(RULES, spring, plusMinutes(spring, 60), windowsFor)).toBeNull();
    const springEarly = at("2026-03-29", "09:30");
    expect(bookingInstantProblem(RULES, springEarly, plusMinutes(springEarly, 60), windowsFor)).toBe("outside_hours");
  });

  it("counts the length that really passes across a clock change", () => {
    // Open through the night of the change; the hour from 02:00 exists twice.
    const night = () => [{ startMin: 1320, endMin: 1740 }] as OpeningWindow[]; // 22:00–05:00
    const start = at("2026-10-24", "23:00");
    expect(bookingInstantProblem(RULES, start, plusMinutes(start, 120), night)).toBeNull();
    expect(bookingInstantProblem(RULES, start, plusMinutes(start, 150), night)).toBe("too_long");
  });
});

// AR-09: a window of exactly 24 hours starts and ends at the same clock time.
describe("a window around the clock", () => {
  it("ends 24 hours after its start and is told from a window without length", async () => {
    const { fullDayEnd, isFullDay } = await import("@/lib/resource-slots");
    expect(fullDayEnd("08:00")).toBe("32:00");
    expect(fullDayEnd("00:00")).toBe("24:00");
    expect(fullDayEnd("ab")).toBeNull();
    expect(isFullDay("08:00:00", "32:00:00")).toBe(true);
    expect(isFullDay("08:00", "08:00")).toBe(false);
    expect(isFullDay("17:00", "25:00")).toBe(false);
    // The stored form passes the check, the same time twice does not.
    expect(openingHoursProblems([row(1, "08:00", "32:00")])).toEqual({});
    expect(Object.keys(openingHoursProblems([row(1, "08:00", "08:00")]))).toEqual(["0"]);
  });
});
