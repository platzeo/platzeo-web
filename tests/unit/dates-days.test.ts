/**
 * The day helpers at the end of lib/dates.ts: checking, counting and listing
 * calendar days, and the instants that bound them in the restaurant's zone.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  addDaysStr,
  dateStrInTz,
  daysBetweenStr,
  eachDayStr,
  fromDateTimeLocalValue,
  isDateStr,
  isoWeekStr,
  timeStrInTz,
  toDateTimeLocalValue,
  todayAsLocalDate,
  zonedDayRange,
  zonedEndOfDay,
} from "@/lib/dates";
import { localDateStr } from "@/lib/utils";

afterEach(() => {
  vi.useRealTimers();
});

function inProcessTz<T>(tz: string, fn: () => T): T {
  const before = process.env.TZ;
  process.env.TZ = tz;
  try {
    return fn();
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
}

const PROCESS_ZONES = ["UTC", "Europe/Berlin", "America/Los_Angeles", "Pacific/Auckland"];

describe("isDateStr", () => {
  it("accepts real calendar days", () => {
    for (const day of ["2026-10-08", "2028-02-29", "2026-12-31", "9999-12-31", "0100-01-01"]) {
      expect(isDateStr(day), day).toBe(true);
    }
  });

  it("refuses days that do not exist and anything that is not YYYY-MM-DD", () => {
    for (const bad of ["2026-02-29", "2026-02-30", "2026-04-31", "2026-13-01", "2026-00-10", "2026-10-00",
      "2026-1-5", "26-10-08", "2026-10-08T00:00:00Z", " 2026-10-08", "", "heute", "0000-01-01", "0099-12-31",
      null, undefined, 20261008, new Date()]) {
      expect(isDateStr(bad), String(bad)).toBe(false);
    }
  });
});

describe("daysBetweenStr", () => {
  it("counts calendar days in both directions", () => {
    expect(daysBetweenStr("2026-10-08", "2026-10-08")).toBe(0);
    expect(daysBetweenStr("2026-10-08", "2026-10-09")).toBe(1);
    expect(daysBetweenStr("2026-10-09", "2026-10-08")).toBe(-1);
    expect(daysBetweenStr("2025-12-31", "2026-01-01")).toBe(1);
    expect(daysBetweenStr("2026-01-01", "2027-01-01")).toBe(365);
    expect(daysBetweenStr("2028-01-01", "2029-01-01")).toBe(366);
  });

  it("counts whole days across both clock changes in every process zone", () => {
    for (const tz of PROCESS_ZONES) {
      inProcessTz(tz, () => {
        expect(daysBetweenStr("2026-03-28", "2026-03-30"), tz).toBe(2);
        expect(daysBetweenStr("2026-10-24", "2026-10-26"), tz).toBe(2);
      });
    }
  });
});

describe("eachDayStr", () => {
  it("lists both ends", () => {
    expect(eachDayStr("2026-10-08", "2026-10-08")).toEqual(["2026-10-08"]);
    expect(eachDayStr("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  });

  it("is empty when the range is backwards", () => {
    expect(eachDayStr("2026-10-09", "2026-10-08")).toEqual([]);
  });

  it("neither skips nor repeats a day at the clock changes, in every process zone", () => {
    for (const tz of PROCESS_ZONES) {
      inProcessTz(tz, () => {
        expect(eachDayStr("2026-03-28", "2026-03-30"), tz).toEqual(["2026-03-28", "2026-03-29", "2026-03-30"]);
        expect(eachDayStr("2026-10-24", "2026-10-26"), tz).toEqual(["2026-10-24", "2026-10-25", "2026-10-26"]);
      });
    }
  });

  it("ends at the last day even at the edge of four-digit years", () => {
    expect(eachDayStr("9999-12-30", "9999-12-31")).toEqual(["9999-12-30", "9999-12-31"]);
  });

  it("lists every day of 2026 once", () => {
    const days = eachDayStr("2026-01-01", "2026-12-31");
    expect(days).toHaveLength(365);
    expect(new Set(days).size).toBe(365);
  });
});

describe("zonedDayRange", () => {
  it("runs from Berlin midnight to the next Berlin midnight", () => {
    const summer = zonedDayRange("2026-10-08");
    expect(summer.start.toISOString()).toBe("2026-10-07T22:00:00.000Z");
    expect(summer.end.toISOString()).toBe("2026-10-08T22:00:00.000Z");

    const winter = zonedDayRange("2026-01-16");
    expect(winter.start.toISOString()).toBe("2026-01-15T23:00:00.000Z");
    expect(winter.end.toISOString()).toBe("2026-01-16T23:00:00.000Z");
  });

  it("contains 00:30 Berlin time of its day and not 23:30 of the evening before", () => {
    const { start, end } = zonedDayRange("2026-10-08");
    const inside = (iso: string) => {
      const t = new Date(`${iso}Z`);
      return t >= start && t < end;
    };
    expect(inside("2026-10-07T22:30:00")).toBe(true); // 8 October 00:30
    expect(inside("2026-10-07T21:30:00")).toBe(false); // 7 October 23:30
    expect(inside("2026-10-08T21:59:59")).toBe(true); // 8 October 23:59:59
    expect(inside("2026-10-08T22:00:00")).toBe(false); // 9 October 00:00
  });

  it("is 23 hours on 29 March and 25 hours on 25 October", () => {
    const hours = (day: string) => {
      const { start, end } = zonedDayRange(day);
      return (end.getTime() - start.getTime()) / 3_600_000;
    };
    expect(hours("2026-03-29")).toBe(23);
    expect(hours("2026-10-25")).toBe(25);
    expect(hours("2026-07-01")).toBe(24);
  });

  it("covers several days up to the midnight after the last one", () => {
    const { start, end } = zonedDayRange("2026-03-28", "2026-03-30");
    expect(start.toISOString()).toBe("2026-03-27T23:00:00.000Z");
    expect(end.toISOString()).toBe("2026-03-30T22:00:00.000Z");
  });

  it("gives every instant of a day that day's date, all year", () => {
    const failures: string[] = [];
    for (let day = "2026-01-01"; day <= "2026-12-31"; day = addDaysStr(day, 1)) {
      const { start, end } = zonedDayRange(day);
      if (dateStrInTz(start) !== day || dateStrInTz(new Date(end.getTime() - 1)) !== day) failures.push(day);
      if (dateStrInTz(new Date(start.getTime() - 1)) === day || dateStrInTz(end) === day) failures.push(`${day} edge`);
    }
    expect(failures).toEqual([]);
  });

  it("honours another zone and does not depend on the process zone", () => {
    expect(zonedDayRange("2026-07-15", "2026-07-15", "America/New_York").start.toISOString()).toBe(
      "2026-07-15T04:00:00.000Z",
    );
    for (const tz of PROCESS_ZONES) {
      expect(inProcessTz(tz, () => zonedDayRange("2026-10-25").end.toISOString()), tz).toBe(
        "2026-10-25T23:00:00.000Z",
      );
    }
  });
});

describe("isoWeekStr", () => {
  it("gives the calendar week of ordinary days", () => {
    expect(isoWeekStr("2026-10-05")).toEqual({ week: 41, year: 2026 }); // Monday
    expect(isoWeekStr("2026-10-08")).toEqual({ week: 41, year: 2026 }); // Thursday
    expect(isoWeekStr("2026-10-11")).toEqual({ week: 41, year: 2026 }); // Sunday
    expect(isoWeekStr("2026-10-12")).toEqual({ week: 42, year: 2026 });
    expect(isoWeekStr("2025-10-06")).toEqual({ week: 41, year: 2025 });
  });

  it("is right in 2026, whose 4 January is a Sunday", () => {
    // The week calendar's old formula was one week low all through such a year.
    expect(isoWeekStr("2026-01-01")).toEqual({ week: 1, year: 2026 });
    expect(isoWeekStr("2026-01-04")).toEqual({ week: 1, year: 2026 });
    expect(isoWeekStr("2026-01-05")).toEqual({ week: 2, year: 2026 });
    expect(isoWeekStr("2026-03-30")).toEqual({ week: 14, year: 2026 });
  });

  it("assigns the days around New Year to the week's own year", () => {
    expect(isoWeekStr("2024-12-30")).toEqual({ week: 1, year: 2025 });
    expect(isoWeekStr("2025-12-28")).toEqual({ week: 52, year: 2025 });
    expect(isoWeekStr("2025-12-29")).toEqual({ week: 1, year: 2026 });
    expect(isoWeekStr("2026-12-28")).toEqual({ week: 53, year: 2026 });
    expect(isoWeekStr("2027-01-03")).toEqual({ week: 53, year: 2026 });
    expect(isoWeekStr("2027-01-04")).toEqual({ week: 1, year: 2027 });
    expect(isoWeekStr("2021-01-03")).toEqual({ week: 53, year: 2020 });
  });

  it("counts every Monday of 2026 and 2027 one up from the week before", () => {
    let previous = isoWeekStr("2025-12-29");
    for (let monday = "2026-01-05"; monday <= "2027-12-27"; monday = addDaysStr(monday, 7)) {
      const current = isoWeekStr(monday);
      const expected =
        current.year === previous.year ? { week: previous.week + 1, year: previous.year } : { week: 1, year: previous.year + 1 };
      expect(current, monday).toEqual(expected);
      previous = current;
    }
    expect(previous).toEqual({ week: 52, year: 2027 });
  });

  it("does not move at the clock changes or with the process zone", () => {
    for (const tz of PROCESS_ZONES) {
      inProcessTz(tz, () => {
        expect(isoWeekStr("2026-03-29"), tz).toEqual({ week: 13, year: 2026 }); // Sunday
        expect(isoWeekStr("2026-03-30"), tz).toEqual({ week: 14, year: 2026 }); // Monday
        expect(isoWeekStr("2026-10-25"), tz).toEqual({ week: 43, year: 2026 }); // Sunday
        expect(isoWeekStr("2026-10-26"), tz).toEqual({ week: 44, year: 2026 }); // Monday
      });
    }
  });
});

describe("zonedEndOfDay", () => {
  it("is the last millisecond of the Berlin day", () => {
    expect(zonedEndOfDay("2026-10-31").toISOString()).toBe("2026-10-31T22:59:59.999Z");
    expect(zonedEndOfDay("2026-07-31").toISOString()).toBe("2026-07-31T21:59:59.999Z");
  });

  it("is still that day in Berlin, where 23:59:59 UTC is already the next one", () => {
    // What the loyalty page used to store for "expires on 31 October".
    expect(dateStrInTz(new Date("2026-10-31T23:59:59Z"))).toBe("2026-11-01");
    expect(dateStrInTz(zonedEndOfDay("2026-10-31"))).toBe("2026-10-31");
    expect(dateStrInTz(zonedEndOfDay("2026-12-31"))).toBe("2026-12-31");
  });

  it("ends the clock-change days at the right instant", () => {
    expect(zonedEndOfDay("2026-03-29").toISOString()).toBe("2026-03-29T21:59:59.999Z");
    expect(zonedEndOfDay("2026-10-25").toISOString()).toBe("2026-10-25T22:59:59.999Z");
  });
});

describe("todayAsLocalDate", () => {
  it("carries the restaurant's day in its local fields, whatever zone the runtime is in", () => {
    // 00:30 on 8 October in Berlin: 15:30 on the 7th in Los Angeles, 11:30
    // on the 8th in Auckland, 22:30 on the 7th in UTC.
    const now = new Date("2026-10-07T22:30:00Z");
    for (const tz of PROCESS_ZONES) {
      inProcessTz(tz, () => {
        const today = todayAsLocalDate(now);
        expect([today.getFullYear(), today.getMonth() + 1, today.getDate()], tz).toEqual([2026, 10, 8]);
        expect([today.getHours(), today.getMinutes()], tz).toEqual([0, 0]);
        // What the admin calendars derive their day string from.
        expect(localDateStr(today), tz).toBe("2026-10-08");
      });
    }
    // A plain `new Date()` would be the 7th for the browser in Los Angeles.
    expect(inProcessTz("America/Los_Angeles", () => localDateStr(now))).toBe("2026-10-07");
  });

  it("is the old day until Berlin midnight, in winter and in summer", () => {
    for (const tz of PROCESS_ZONES) {
      inProcessTz(tz, () => {
        expect(localDateStr(todayAsLocalDate(new Date("2026-01-15T22:59:59Z"))), tz).toBe("2026-01-15");
        expect(localDateStr(todayAsLocalDate(new Date("2026-01-15T23:00:00Z"))), tz).toBe("2026-01-16");
        expect(localDateStr(todayAsLocalDate(new Date("2026-07-14T21:59:59Z"))), tz).toBe("2026-07-14");
        expect(localDateStr(todayAsLocalDate(new Date("2026-07-14T22:00:00Z"))), tz).toBe("2026-07-15");
      });
    }
  });

  it("is right on both clock-change days", () => {
    for (const tz of PROCESS_ZONES) {
      inProcessTz(tz, () => {
        expect(localDateStr(todayAsLocalDate(new Date("2026-03-28T23:30:00Z"))), tz).toBe("2026-03-29");
        expect(localDateStr(todayAsLocalDate(new Date("2026-03-29T21:59:59Z"))), tz).toBe("2026-03-29");
        expect(localDateStr(todayAsLocalDate(new Date("2026-10-24T22:30:00Z"))), tz).toBe("2026-10-25");
        expect(localDateStr(todayAsLocalDate(new Date("2026-10-25T22:59:59Z"))), tz).toBe("2026-10-25");
      });
    }
  });

  it("reads the clock when no instant is given", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-07T22:30:00Z"));
    expect(inProcessTz("America/Los_Angeles", () => localDateStr(todayAsLocalDate()))).toBe("2026-10-08");
  });
});

describe("datetime-local values", () => {
  it("shows an instant on the restaurant's clock", () => {
    expect(toDateTimeLocalValue("2026-10-08T16:00:00.000Z")).toBe("2026-10-08T18:00");
    expect(toDateTimeLocalValue("2026-01-16T17:00:00.000Z")).toBe("2026-01-16T18:00");
    expect(toDateTimeLocalValue(new Date("2026-10-07T22:30:00Z"))).toBe("2026-10-08T00:30");
  });

  it("is empty for a missing or broken instant", () => {
    expect(toDateTimeLocalValue(null)).toBe("");
    expect(toDateTimeLocalValue(undefined)).toBe("");
    expect(toDateTimeLocalValue("")).toBe("");
    expect(toDateTimeLocalValue("kein Datum")).toBe("");
  });

  it("reads a value as restaurant time", () => {
    expect(fromDateTimeLocalValue("2026-10-08T18:00")?.toISOString()).toBe("2026-10-08T16:00:00.000Z");
    expect(fromDateTimeLocalValue("2026-01-16T18:00")?.toISOString()).toBe("2026-01-16T17:00:00.000Z");
    expect(fromDateTimeLocalValue("2026-10-08T00:30")?.toISOString()).toBe("2026-10-07T22:30:00.000Z");
    // Some browsers add seconds.
    expect(fromDateTimeLocalValue("2026-10-08T18:00:00")?.toISOString()).toBe("2026-10-08T16:00:00.000Z");
  });

  it("returns null for values that are not a date and time", () => {
    for (const bad of ["", "2026-10-08", "18:00", "2026-02-30T18:00", "2026-10-08T24:00", "2026-10-08T18:60", "morgen"]) {
      expect(fromDateTimeLocalValue(bad), bad).toBeNull();
    }
  });

  it("gives back what was entered, in every browser zone", () => {
    // The loyalty page showed the UTC time of what it had read as browser
    // time, so 18:00 came back as 16:00 while it was being typed.
    const values = ["2026-10-08T18:00", "2026-10-08T00:30", "2026-01-16T23:45", "2026-03-29T03:00", "2026-10-25T03:30"];
    for (const tz of PROCESS_ZONES) {
      inProcessTz(tz, () => {
        for (const value of values) {
          const instant = fromDateTimeLocalValue(value);
          expect(toDateTimeLocalValue(instant), `${value} in ${tz}`).toBe(value);
          expect(toDateTimeLocalValue(instant?.toISOString()), `${value} in ${tz}`).toBe(value);
        }
        expect(fromDateTimeLocalValue("2026-10-08T18:00")?.toISOString(), tz).toBe("2026-10-08T16:00:00.000Z");
      });
    }
  });

  it("moves a time in the spring gap to the hour that exists", () => {
    const instant = fromDateTimeLocalValue("2026-03-29T02:30");
    expect(instant?.toISOString()).toBe("2026-03-29T01:30:00.000Z");
    expect(toDateTimeLocalValue(instant)).toBe("2026-03-29T03:30");
    expect(timeStrInTz(instant!)).toBe("03:30");
  });
});
