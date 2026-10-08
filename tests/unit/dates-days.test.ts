/**
 * The day helpers at the end of lib/dates.ts: checking, counting and listing
 * calendar days, and the instants that bound them in the restaurant's zone.
 */
import { describe, expect, it } from "vitest";
import {
  addDaysStr,
  dateStrInTz,
  daysBetweenStr,
  eachDayStr,
  isDateStr,
  zonedDayRange,
} from "@/lib/dates";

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
