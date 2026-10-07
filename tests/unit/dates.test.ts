import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_TIMEZONE,
  addDaysStr,
  dateStrInTz,
  dayOfWeekStr,
  minuteOfDayInTz,
  timeStrInTz,
  todayStr,
  zonedDateTime,
  zonedMidnight,
  zonedParts,
} from "@/lib/dates";

// Europe/Berlin in 2026: clocks go forward on Sunday 29 March (02:00 CET ->
// 03:00 CEST, at 01:00 UTC) and back on Sunday 25 October (03:00 CEST ->
// 02:00 CET, at 01:00 UTC).
const utc = (iso: string) => new Date(`${iso}Z`);

/** Run `fn` with the process in another time zone, then restore it. */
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

afterEach(() => {
  vi.useRealTimers();
});

describe("default time zone", () => {
  it("is Europe/Berlin unless RESTAURANT_TIMEZONE overrides it", () => {
    expect(DEFAULT_TIMEZONE).toBe("Europe/Berlin");
  });
});

describe("zonedParts", () => {
  it("returns Berlin wall-clock time in winter (UTC+1)", () => {
    expect(zonedParts(utc("2026-01-15T12:34:56"))).toEqual({
      year: 2026, month: 1, day: 15, hour: 13, minute: 34, second: 56,
    });
  });

  it("returns Berlin wall-clock time in summer (UTC+2)", () => {
    expect(zonedParts(utc("2026-07-15T12:34:56"))).toEqual({
      year: 2026, month: 7, day: 15, hour: 14, minute: 34, second: 56,
    });
  });

  it("reports midnight as hour 0 of the new day, never hour 24", () => {
    expect(zonedParts(utc("2026-07-14T22:00:00"))).toEqual({
      year: 2026, month: 7, day: 15, hour: 0, minute: 0, second: 0,
    });
    expect(zonedParts(utc("2026-01-14T23:00:00"))).toMatchObject({ day: 15, hour: 0 });
  });

  it("honours an explicit time zone", () => {
    expect(zonedParts(utc("2026-07-15T12:00:00"), "America/New_York")).toMatchObject({
      day: 15, hour: 8,
    });
    expect(zonedParts(utc("2026-07-15T12:00:00"), "Pacific/Auckland")).toMatchObject({
      day: 16, hour: 0,
    });
  });
});

describe("dateStrInTz", () => {
  it("switches to the next day at Berlin midnight, not UTC midnight", () => {
    expect(dateStrInTz(utc("2026-01-14T22:59:59.999"))).toBe("2026-01-14");
    expect(dateStrInTz(utc("2026-01-14T23:00:00"))).toBe("2026-01-15");
    expect(dateStrInTz(utc("2026-07-14T21:59:59.999"))).toBe("2026-07-14");
    expect(dateStrInTz(utc("2026-07-14T22:00:00"))).toBe("2026-07-15");
  });

  it("is already the new month, year or leap day in Berlin late in the UTC evening", () => {
    expect(dateStrInTz(utc("2026-06-30T22:30:00"))).toBe("2026-07-01");
    expect(dateStrInTz(utc("2025-12-31T23:30:00"))).toBe("2026-01-01");
    expect(dateStrInTz(utc("2028-02-28T23:30:00"))).toBe("2028-02-29");
  });

  it("gives each zone its own calendar day for the same instant", () => {
    const instant = utc("2026-06-30T22:30:00");
    expect(dateStrInTz(instant, "Europe/Berlin")).toBe("2026-07-01");
    expect(dateStrInTz(instant, "UTC")).toBe("2026-06-30");
    expect(dateStrInTz(instant, "America/Los_Angeles")).toBe("2026-06-30");
    expect(dateStrInTz(instant, "Pacific/Auckland")).toBe("2026-07-01");
  });

  it("pads month and day", () => {
    expect(dateStrInTz(utc("2026-03-05T12:00:00"))).toBe("2026-03-05");
  });
});

describe("todayStr", () => {
  it("is the restaurant's day, whatever zone the process runs in", () => {
    // 00:30 on 1 July in Berlin. A server in UTC and a guest's laptop in Los
    // Angeles both still have 30 June on their own clock.
    vi.useFakeTimers();
    vi.setSystemTime(utc("2026-06-30T22:30:00"));
    for (const tz of PROCESS_ZONES) {
      expect(inProcessTz(tz, () => todayStr()), `process TZ ${tz}`).toBe("2026-07-01");
    }
    expect(inProcessTz("America/Los_Angeles", () => new Date().getDate())).toBe(30);
  });

  it("is still the old day in Berlin while Auckland is a day ahead", () => {
    vi.useFakeTimers();
    vi.setSystemTime(utc("2026-07-01T13:00:00"));
    expect(inProcessTz("Pacific/Auckland", () => new Date().getDate())).toBe(2);
    expect(inProcessTz("Pacific/Auckland", () => todayStr())).toBe("2026-07-01");
  });

  it("accepts another zone", () => {
    vi.useFakeTimers();
    vi.setSystemTime(utc("2026-06-30T22:30:00"));
    expect(todayStr("America/New_York")).toBe("2026-06-30");
  });
});

describe("minuteOfDayInTz and timeStrInTz", () => {
  it("count from Berlin midnight", () => {
    expect(minuteOfDayInTz(utc("2026-01-15T17:30:00"))).toBe(18 * 60 + 30);
    expect(timeStrInTz(utc("2026-01-15T17:30:00"))).toBe("18:30");
    expect(minuteOfDayInTz(utc("2026-07-14T22:00:00"))).toBe(0);
    expect(timeStrInTz(utc("2026-07-14T22:00:00"))).toBe("00:00");
    expect(timeStrInTz(utc("2026-07-14T21:59:00"))).toBe("23:59");
  });

  it("skip 02:00-02:59 on the night clocks go forward", () => {
    expect(timeStrInTz(utc("2026-03-29T00:59:00"))).toBe("01:59");
    expect(timeStrInTz(utc("2026-03-29T01:00:00"))).toBe("03:00");
    expect(minuteOfDayInTz(utc("2026-03-29T01:00:00"))).toBe(180);
  });

  it("show 02:30 twice on the night clocks go back", () => {
    expect(timeStrInTz(utc("2026-10-25T00:30:00"))).toBe("02:30");
    expect(timeStrInTz(utc("2026-10-25T01:30:00"))).toBe("02:30");
  });
});

describe("zonedDateTime", () => {
  it("converts Berlin wall-clock time to the instant in winter and summer", () => {
    expect(zonedDateTime("2026-01-15", "18:00").toISOString()).toBe("2026-01-15T17:00:00.000Z");
    expect(zonedDateTime("2026-07-15", "18:00").toISOString()).toBe("2026-07-15T16:00:00.000Z");
  });

  it("handles times shortly after midnight, which are the previous day in UTC", () => {
    expect(zonedDateTime("2026-07-15", "00:30").toISOString()).toBe("2026-07-14T22:30:00.000Z");
    expect(zonedDateTime("2026-01-01", "00:00").toISOString()).toBe("2025-12-31T23:00:00.000Z");
  });

  it("is correct on both sides of the spring change", () => {
    expect(zonedDateTime("2026-03-29", "01:30").toISOString()).toBe("2026-03-29T00:30:00.000Z");
    expect(zonedDateTime("2026-03-29", "03:00").toISOString()).toBe("2026-03-29T01:00:00.000Z");
    expect(zonedDateTime("2026-03-29", "12:00").toISOString()).toBe("2026-03-29T10:00:00.000Z");
    expect(zonedDateTime("2026-03-28", "23:30").toISOString()).toBe("2026-03-28T22:30:00.000Z");
  });

  it("moves a time inside the spring gap forward by the missing hour", () => {
    // 02:30 does not exist on 29 March; the usual reading is 03:30 CEST.
    const instant = zonedDateTime("2026-03-29", "02:30");
    expect(instant.toISOString()).toBe("2026-03-29T01:30:00.000Z");
    expect(timeStrInTz(instant)).toBe("03:30");
  });

  it("is correct on both sides of the autumn change", () => {
    expect(zonedDateTime("2026-10-25", "01:30").toISOString()).toBe("2026-10-24T23:30:00.000Z");
    expect(zonedDateTime("2026-10-25", "03:30").toISOString()).toBe("2026-10-25T02:30:00.000Z");
    expect(zonedDateTime("2026-10-25", "12:00").toISOString()).toBe("2026-10-25T11:00:00.000Z");
  });

  it("maps the repeated autumn hour to one of its two instants", () => {
    const instant = zonedDateTime("2026-10-25", "02:30");
    expect(["2026-10-25T00:30:00.000Z", "2026-10-25T01:30:00.000Z"]).toContain(
      instant.toISOString(),
    );
    expect(timeStrInTz(instant)).toBe("02:30");
    expect(dateStrInTz(instant)).toBe("2026-10-25");
  });

  it("round-trips every day of 2026 at awkward times", () => {
    const times = ["00:00", "00:30", "01:59", "03:00", "12:00", "18:30", "23:59"];
    const failures: string[] = [];
    for (let day = "2026-01-01"; day <= "2026-12-31"; day = addDaysStr(day, 1)) {
      for (const time of times) {
        const instant = zonedDateTime(day, time);
        if (dateStrInTz(instant) !== day || timeStrInTz(instant) !== time) {
          failures.push(`${day} ${time} -> ${dateStrInTz(instant)} ${timeStrInTz(instant)}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("gives the same instant whatever zone the process runs in", () => {
    for (const tz of PROCESS_ZONES) {
      inProcessTz(tz, () => {
        expect(zonedDateTime("2026-03-29", "12:00").toISOString(), tz).toBe("2026-03-29T10:00:00.000Z");
        expect(zonedDateTime("2026-10-25", "12:00").toISOString(), tz).toBe("2026-10-25T11:00:00.000Z");
        expect(zonedDateTime("2026-07-15", "00:30").toISOString(), tz).toBe("2026-07-14T22:30:00.000Z");
      });
    }
  });

  it("honours an explicit time zone", () => {
    expect(zonedDateTime("2026-07-15", "18:00", "America/New_York").toISOString()).toBe(
      "2026-07-15T22:00:00.000Z",
    );
    expect(zonedDateTime("2026-07-15", "18:00", "UTC").toISOString()).toBe(
      "2026-07-15T18:00:00.000Z",
    );
  });
});

describe("zonedMidnight", () => {
  it("is 23:00 UTC of the previous day in winter and 22:00 UTC in summer", () => {
    expect(zonedMidnight("2026-01-15").toISOString()).toBe("2026-01-14T23:00:00.000Z");
    expect(zonedMidnight("2026-07-15").toISOString()).toBe("2026-07-14T22:00:00.000Z");
  });

  it("makes the spring-change day 23 hours and the autumn-change day 25 hours long", () => {
    const hours = (day: string) =>
      (zonedMidnight(addDaysStr(day, 1)).getTime() - zonedMidnight(day).getTime()) / 3_600_000;
    expect(hours("2026-03-28")).toBe(24);
    expect(hours("2026-03-29")).toBe(23);
    expect(hours("2026-10-25")).toBe(25);
    expect(hours("2026-10-26")).toBe(24);
  });
});

describe("addDaysStr", () => {
  it("rolls over months, years and leap days", () => {
    expect(addDaysStr("2026-01-31", 1)).toBe("2026-02-01");
    expect(addDaysStr("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysStr("2026-02-28", 1)).toBe("2026-03-01");
    expect(addDaysStr("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDaysStr("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDaysStr("2026-01-01", -1)).toBe("2025-12-31");
  });

  it("is plain calendar arithmetic across both clock changes", () => {
    expect(addDaysStr("2026-03-28", 1)).toBe("2026-03-29");
    expect(addDaysStr("2026-03-29", 1)).toBe("2026-03-30");
    expect(addDaysStr("2026-10-24", 1)).toBe("2026-10-25");
    expect(addDaysStr("2026-10-25", 1)).toBe("2026-10-26");
  });

  it("handles zero and long spans", () => {
    expect(addDaysStr("2026-10-08", 0)).toBe("2026-10-08");
    expect(addDaysStr("2026-10-08", 60)).toBe("2026-12-07");
    expect(addDaysStr("2026-01-01", 365)).toBe("2027-01-01");
  });

  it("does not depend on the zone the process runs in", () => {
    for (const tz of PROCESS_ZONES) {
      expect(inProcessTz(tz, () => addDaysStr("2026-03-28", 1)), tz).toBe("2026-03-29");
      expect(inProcessTz(tz, () => addDaysStr("2026-10-25", 1)), tz).toBe("2026-10-26");
    }
  });
});

describe("dayOfWeekStr", () => {
  it("returns 0 for Sunday through 6 for Saturday", () => {
    expect(dayOfWeekStr("2026-10-04")).toBe(0); // Sunday
    expect(dayOfWeekStr("2026-10-05")).toBe(1); // Monday
    expect(dayOfWeekStr("2026-10-08")).toBe(4); // Thursday
    expect(dayOfWeekStr("2026-10-10")).toBe(6); // Saturday
  });

  it("is right on the clock-change Sundays and in a leap year", () => {
    expect(dayOfWeekStr("2026-03-29")).toBe(0);
    expect(dayOfWeekStr("2026-10-25")).toBe(0);
    expect(dayOfWeekStr("2028-02-29")).toBe(2); // Tuesday
  });

  it("does not depend on the zone the process runs in", () => {
    for (const tz of PROCESS_ZONES) {
      expect(inProcessTz(tz, () => dayOfWeekStr("2026-10-08")), tz).toBe(4);
    }
  });
});
