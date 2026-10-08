/**
 * The figures of the analytics page in German notation (AC-304) and its day
 * labels, which must not move with the zone of the browser (AC-301).
 */
import { describe, expect, it } from "vitest";
import {
  formatAverage,
  formatDayLong,
  formatDayNumeric,
  formatDayShort,
  formatDuration,
  formatHours,
  formatNumber,
  formatPercent,
  formatSigned,
} from "@/lib/analytics/format";

const NBSP = " ";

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

describe("formatNumber", () => {
  it("separates thousands with a dot, from four digits on", () => {
    expect(formatNumber(0)).toBe("0");
    expect(formatNumber(999)).toBe("999");
    expect(formatNumber(1000)).toBe("1.000");
    expect(formatNumber(36526)).toBe("36.526");
    expect(formatNumber(1000603)).toBe("1.000.603");
  });

  it("writes decimals with a comma and drops the ones that are zero", () => {
    expect(formatNumber(3.3, 1)).toBe("3,3");
    expect(formatNumber(3, 1)).toBe("3");
    expect(formatNumber(1234.56, 1)).toBe("1.234,6");
    expect(formatNumber(3.3)).toBe("3");
  });

  it("uses a real minus sign and never writes minus zero", () => {
    expect(formatNumber(-444)).toBe("−444");
    expect(formatNumber(-0.04, 1)).toBe("0");
    expect(formatNumber(-0)).toBe("0");
  });

  it("shows a dash for what is not a number", () => {
    for (const bad of [null, undefined, NaN, Infinity, "12" as unknown as number]) {
      expect(formatNumber(bad)).toBe("–");
    }
  });
});

describe("units", () => {
  it("puts a space between the figure and the unit", () => {
    expect(formatPercent(10.2)).toBe(`10,2${NBSP}%`);
    expect(formatPercent(3.8)).toBe(`3,8${NBSP}%`);
    expect(formatPercent(100)).toBe(`100${NBSP}%`);
    expect(formatPercent(12.6, 0)).toBe(`13${NBSP}%`);
    expect(formatPercent(-12, 0)).toBe(`−12${NBSP}%`);
    expect(formatHours(72.9)).toBe(`72,9${NBSP}h`);
    expect(formatHours(1250.5)).toBe(`1.250,5${NBSP}h`);
    expect(formatAverage(3.3)).toBe(`Ø${NBSP}3,3`);
    expect(formatAverage(31.7, 0)).toBe(`Ø${NBSP}32`);
  });

  it("signs a change in points", () => {
    expect(formatSigned(254)).toBe("+254");
    expect(formatSigned(-444)).toBe("−444");
    expect(formatSigned(0)).toBe("0");
    expect(formatSigned(1100)).toBe("+1.100");
  });

  it("writes a length of time in seconds, minutes and hours", () => {
    expect(formatDuration(0)).toBe(`0${NBSP}s`);
    expect(formatDuration(-5)).toBe(`0${NBSP}s`);
    expect(formatDuration(45)).toBe(`45${NBSP}s`);
    expect(formatDuration(60)).toBe(`1${NBSP}min`);
    expect(formatDuration(192)).toBe(`3${NBSP}min 12${NBSP}s`);
    expect(formatDuration(3900)).toBe(`1${NBSP}h 5${NBSP}min`);
    expect(formatDuration(7200)).toBe(`2${NBSP}h`);
    expect(formatDuration(undefined)).toBe(`0${NBSP}s`);
  });
});

describe("days", () => {
  it("writes a day from the string itself", () => {
    expect(formatDayShort("2026-10-08")).toBe("08.10.");
    expect(formatDayNumeric("2026-10-08")).toBe("08.10.2026");
    expect(formatDayLong("2026-10-08")).toBe("Do., 08. Oktober 2026");
    expect(formatDayLong("2026-01-01")).toBe("Do., 01. Januar 2026");
  });

  it("names the same day in every zone the browser or the server can be in", () => {
    // `new Date("2026-10-08T00:00:00")` is local midnight; printed in another
    // zone it was the day before.
    for (const tz of ["UTC", "Europe/Berlin", "America/Los_Angeles", "Pacific/Auckland", "Pacific/Kiritimati"]) {
      inProcessTz(tz, () => {
        expect(formatDayShort("2026-10-08"), tz).toBe("08.10.");
        expect(formatDayLong("2026-10-08"), tz).toBe("Do., 08. Oktober 2026");
        expect(formatDayLong("2026-03-29"), tz).toBe("So., 29. März 2026");
      });
    }
  });

  it("hands back what is not a day", () => {
    expect(formatDayShort("heute")).toBe("heute");
    expect(formatDayLong("")).toBe("");
  });
});
