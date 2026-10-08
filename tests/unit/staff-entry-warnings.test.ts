import { describe, expect, it } from "vitest";
import { allDayTimes, defaultEntryTime, entryWarnings, type ShiftTimes } from "@/lib/staff-entry-warnings";

// AO-10: staff are told when an entry is outside what the booking page would
// take, and may enter it anyway.

// Tuesday to Sunday lunch and dinner, Monday closed (0 = Monday).
const shifts: ShiftTimes[] = [1, 2, 3, 4, 5, 6].flatMap((dayOfWeek) => [
  { dayOfWeek, startTime: "11:30", endTime: "14:30", isActive: true },
  { dayOfWeek, startTime: "17:30", endTime: "22:30", isActive: true },
]);
// 03:00 in Berlin on Thursday 8 October 2026.
const now = new Date("2026-10-08T01:00:00Z");

describe("closed days in entryWarnings", () => {
  const closures = [
    { startDate: "2026-12-24", endDate: "2026-12-26", note: "Weihnachten" },
    { startDate: "2026-11-02", endDate: "2026-11-02", note: null },
  ];
  const later = new Date("2026-10-08T10:00:00+02:00");

  it("says that the restaurant is closed, with the reason if there is one", () => {
    expect(entryWarnings({ date: "2026-12-25", time: "19:00", shifts: null, closures, now: later })).toEqual([
      "An diesem Tag ist das Restaurant geschlossen (Weihnachten).",
    ]);
    expect(entryWarnings({ date: "2026-11-02", time: "19:00", shifts: null, closures, now: later })).toEqual([
      "An diesem Tag ist das Restaurant geschlossen.",
    ]);
  });

  it("covers the first and the last day of a range and no day outside it", () => {
    for (const date of ["2026-12-24", "2026-12-26"]) {
      expect(entryWarnings({ date, time: "19:00", shifts: null, closures, now: later })).toHaveLength(1);
    }
    for (const date of ["2026-12-23", "2026-12-27"]) {
      expect(entryWarnings({ date, time: "19:00", shifts: null, closures, now: later })).toEqual([]);
    }
  });

  it("is the only thing said about the opening on such a day", () => {
    // No shift on any weekday: without the closure this would name the weekday.
    const out = entryWarnings({ date: "2026-12-25", time: "19:00", shifts: [], closures, now: later });
    expect(out).toEqual(["An diesem Tag ist das Restaurant geschlossen (Weihnachten)."]);
  });
});

describe("entryWarnings", () => {
  it("says nothing for a time inside the opening hours", () => {
    expect(entryWarnings({ date: "2026-10-15", time: "19:00", shifts, now })).toEqual([]);
    expect(entryWarnings({ date: "2026-10-15", time: "11:30", shifts, now })).toEqual([]);
  });

  it("names the closed weekday", () => {
    expect(entryWarnings({ date: "2026-10-12", time: "19:00", shifts, now })).toEqual([
      "Am Montag ist das Restaurant laut Öffnungszeiten geschlossen.",
    ]);
  });

  it("names the opening hours when the time is outside them", () => {
    expect(entryWarnings({ date: "2026-10-15", time: "15:30", shifts, now })).toEqual([
      "15:30 Uhr liegt außerhalb der Öffnungszeiten (11:30–14:30, 17:30–22:30 Uhr).",
    ]);
    // The end of a shift is no time to start a visit.
    expect(entryWarnings({ date: "2026-10-15", time: "22:30", shifts, now })).toHaveLength(1);
  });

  it("says when the moment has passed, in the restaurant's time", () => {
    expect(entryWarnings({ date: "2026-10-01", time: "19:00", shifts, now })).toContain(
      "Dieser Termin liegt in der Vergangenheit.",
    );
    // Today 02:00 is an hour ago in Berlin, although it is "later" in UTC.
    expect(entryWarnings({ date: "2026-10-08", time: "02:00", shifts: null, now })).toEqual([
      "Dieser Termin liegt in der Vergangenheit.",
    ]);
    // The guest who is being entered right now is not "in the past".
    expect(entryWarnings({ date: "2026-10-08", time: "02:50", shifts: null, now })).toEqual([]);
  });

  it("counts a shift of the evening before that runs past midnight", () => {
    const late: ShiftTimes[] = [{ dayOfWeek: 5, startTime: "18:00", endTime: "26:00", isActive: true }];
    // Sunday 01:00 belongs to Saturday's shift; Sunday 03:00 does not.
    expect(entryWarnings({ date: "2026-10-18", time: "01:00", shifts: late, now })).toEqual([]);
    expect(entryWarnings({ date: "2026-10-18", time: "03:00", shifts: late, now })).toHaveLength(1);
  });

  it("makes no statement about hours it does not know, and ignores inactive shifts", () => {
    expect(entryWarnings({ date: "2026-10-12", time: "19:00", shifts: null, now })).toEqual([]);
    const off = shifts.map((s) => ({ ...s, isActive: false }));
    expect(entryWarnings({ date: "2026-10-15", time: "19:00", shifts: off, now })).toEqual([
      "Am Donnerstag ist das Restaurant laut Öffnungszeiten geschlossen.",
    ]);
  });
});

describe("times of the staff form", () => {
  it("offers the whole day in the restaurant's interval", () => {
    const half = allDayTimes(30);
    expect(half).toHaveLength(48);
    expect(half[0]).toBe("00:00");
    expect(half.at(-1)).toBe("23:30");
    expect(allDayTimes(15)).toContain("08:45");
    // A two-hour grid would hide most of the day from staff.
    expect(allDayTimes(120)).toHaveLength(48);
  });

  it("starts at 18:00, or at the next time when the evening has begun", () => {
    const times = allDayTimes(30);
    expect(defaultEntryTime(times, "2026-10-09", "18:00", now)).toBe("18:00");
    expect(defaultEntryTime(times, "2026-10-08", "18:00", now)).toBe("18:00");
    const evening = new Date("2026-10-08T18:10:00Z"); // 20:10 in Berlin
    expect(defaultEntryTime(times, "2026-10-08", "18:00", evening)).toBe("20:30");
  });
});
