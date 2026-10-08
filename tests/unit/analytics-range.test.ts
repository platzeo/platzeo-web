/**
 * The analytics routes count by the restaurant's day (Europe/Berlin). They
 * used to take the default range from the UTC date, cut instants at UTC
 * midnight and group them by UTC day, so everything that happened between
 * 00:00 and 02:00 Berlin time landed on the day before.
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_ANALYTICS_DAYS,
  MAX_ANALYTICS_DAYS,
  analyticsRange,
  requestedAnalyticsRange,
  restaurantDaySql,
  restaurantInstantSql,
} from "@/lib/analytics/range";
import { bookingEvents, reservations } from "@/lib/db/schema";
import { dateStrInTz } from "@/lib/dates";
import { renderSql } from "../helpers/fake-db";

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

describe("analyticsRange: the default range", () => {
  it("ends on the restaurant's today shortly after midnight in summer", () => {
    // 00:30 on 8 October in Berlin; the UTC date is still the 7th.
    const range = analyticsRange(null, null, utc("2026-10-07T22:30:00"));
    expect(range.to).toBe("2026-10-08");
    expect(range.from).toBe("2026-09-09");
    expect(range.days).toHaveLength(DEFAULT_ANALYTICS_DAYS);
    expect(range.days[0]).toBe("2026-09-09");
    expect(range.days.at(-1)).toBe("2026-10-08");
  });

  it("ends on the restaurant's today shortly after midnight in winter", () => {
    const range = analyticsRange(null, null, utc("2026-01-15T23:30:00"));
    expect(range.to).toBe("2026-01-16");
    expect(range.from).toBe("2025-12-18");
  });

  it("is still the old day one second before Berlin midnight", () => {
    expect(analyticsRange(null, null, utc("2026-10-07T21:59:59")).to).toBe("2026-10-07");
    expect(analyticsRange(null, null, utc("2026-01-15T22:59:59")).to).toBe("2026-01-15");
  });

  it("spans both clock changes without losing or repeating a day", () => {
    // 00:30 on 30 March, the night after the 23-hour day.
    const spring = analyticsRange(null, null, utc("2026-03-29T22:30:00"));
    expect(spring.to).toBe("2026-03-30");
    expect(spring.days).toHaveLength(30);
    expect(new Set(spring.days).size).toBe(30);
    expect(spring.days).toContain("2026-03-29");

    // 00:30 on 26 October, the night after the 25-hour day.
    const autumn = analyticsRange(null, null, utc("2026-10-25T23:30:00"));
    expect(autumn.to).toBe("2026-10-26");
    expect(autumn.from).toBe("2026-09-27");
    expect(autumn.days).toHaveLength(30);
    expect(new Set(autumn.days).size).toBe(30);
    expect(autumn.days).toContain("2026-10-25");
  });

  it("does not depend on the zone the server runs in", () => {
    for (const tz of PROCESS_ZONES) {
      const range = inProcessTz(tz, () => analyticsRange(null, null, utc("2026-10-07T22:30:00")));
      expect([range.from, range.to], tz).toEqual(["2026-09-09", "2026-10-08"]);
      expect(range.start.toISOString(), tz).toBe("2026-09-08T22:00:00.000Z");
      expect(range.end.toISOString(), tz).toBe("2026-10-08T22:00:00.000Z");
    }
  });
});

describe("analyticsRange: instants", () => {
  it("cuts at Berlin midnight, not at UTC midnight", () => {
    const summer = analyticsRange("2026-07-01", "2026-07-31", utc("2026-10-08T10:00:00"));
    expect(summer.start.toISOString()).toBe("2026-06-30T22:00:00.000Z");
    expect(summer.end.toISOString()).toBe("2026-07-31T22:00:00.000Z");

    const winter = analyticsRange("2026-01-01", "2026-01-31", utc("2026-10-08T10:00:00"));
    expect(winter.start.toISOString()).toBe("2025-12-31T23:00:00.000Z");
    expect(winter.end.toISOString()).toBe("2026-01-31T23:00:00.000Z");
  });

  it("puts an event at 00:30 Berlin time into the day that has begun", () => {
    const event = utc("2026-10-07T22:30:00"); // 8 October, 00:30 in Berlin
    const eighth = analyticsRange("2026-10-08", "2026-10-08", event);
    expect(event >= eighth.start && event < eighth.end).toBe(true);
    const seventh = analyticsRange("2026-10-07", "2026-10-07", event);
    expect(event >= seventh.start && event < seventh.end).toBe(false);
  });

  it("makes a single day 23 hours long in spring and 25 in autumn", () => {
    const hours = (day: string) => {
      const { start, end } = analyticsRange(day, day, utc("2026-11-01T10:00:00"));
      return (end.getTime() - start.getTime()) / 3_600_000;
    };
    expect(hours("2026-03-28")).toBe(24);
    expect(hours("2026-03-29")).toBe(23);
    expect(hours("2026-10-25")).toBe(25);
    expect(hours("2026-10-26")).toBe(24);
  });

  it("covers every instant of a range exactly once across the clock changes", () => {
    // Each day's interval ends where the next one starts, and every instant
    // inside it has that day as its Berlin date.
    const now = utc("2026-11-01T10:00:00");
    for (const [from, to] of [["2026-03-27", "2026-03-31"], ["2026-10-23", "2026-10-27"]]) {
      const { days } = analyticsRange(from, to, now);
      for (let i = 0; i < days.length; i++) {
        const day = analyticsRange(days[i], days[i], now);
        if (i + 1 < days.length) {
          expect(day.end.getTime()).toBe(analyticsRange(days[i + 1], days[i + 1], now).start.getTime());
        }
        expect(dateStrInTz(day.start)).toBe(days[i]);
        expect(dateStrInTz(new Date(day.end.getTime() - 1))).toBe(days[i]);
      }
    }
  });
});

describe("analyticsRange: parameters", () => {
  const now = utc("2026-10-08T10:00:00");

  it("uses the days it is given", () => {
    const range = analyticsRange("2026-09-28", "2026-10-02", now);
    expect(range.days).toEqual(["2026-09-28", "2026-09-29", "2026-09-30", "2026-10-01", "2026-10-02"]);
  });

  it("falls back to the default for malformed or impossible days", () => {
    for (const bad of ["", "gestern", "2026-13-01", "2026-02-30", "2026-1-5", "0000-01-01", "2026-10-08T00:00:00"]) {
      const range = analyticsRange(bad, bad, now);
      expect([range.from, range.to], JSON.stringify(bad)).toEqual(["2026-09-09", "2026-10-08"]);
    }
  });

  it("falls back to the default for days far outside the product's lifetime", () => {
    // 9999-12-31 has no following day that fits YYYY-MM-DD; it used to be
    // passed on to the database and the day loop as it was.
    for (const bad of ["1999-12-31", "0100-01-01", "3000-01-01", "9999-12-31"]) {
      const range = analyticsRange(bad, bad, now);
      expect([range.from, range.to], bad).toEqual(["2026-09-09", "2026-10-08"]);
    }
  });

  it("returns no days when the range is backwards", () => {
    const range = analyticsRange("2026-10-05", "2026-10-01", now);
    expect(range.days).toEqual([]);
  });

  it("cuts an absurdly long range at the start instead of listing every day", () => {
    const range = analyticsRange("2000-01-01", "2999-12-31", now);
    expect(range.to).toBe("2999-12-31");
    expect(range.days).toHaveLength(MAX_ANALYTICS_DAYS);
    expect(range.days.at(-1)).toBe("2999-12-31");
    expect(range.from).toBe(range.days[0]);
    expect(range.end.toISOString()).toBe("2999-12-31T23:00:00.000Z");

    // Just under the limit nothing is cut.
    const year = analyticsRange("2025-10-08", "2026-10-08", now);
    expect(year.from).toBe("2025-10-08");
    expect(year.days).toHaveLength(MAX_ANALYTICS_DAYS);
    expect(analyticsRange("2025-10-07", "2026-10-08", now).from).toBe("2025-10-08");
  });
});

describe("requestedAnalyticsRange: what a request may ask for", () => {
  const now = utc("2026-10-08T10:00:00");
  const ask = (from: string | null, to: string | null) => requestedAnalyticsRange(from, to, now);

  it("answers the default without parameters, also when they are empty", () => {
    for (const [from, to] of [[null, null], ["", ""], [null, ""]] as const) {
      const range = ask(from, to);
      expect("error" in range).toBe(false);
      expect(range).toMatchObject({ from: "2026-09-09", to: "2026-10-08" });
    }
  });

  it("is the same range as analyticsRange for valid days", () => {
    expect(ask("2026-09-28", "2026-10-02")).toEqual(analyticsRange("2026-09-28", "2026-10-02", now));
    expect(ask("2026-10-08", "2026-10-08")).toMatchObject({ days: ["2026-10-08"] });
  });

  it("completes a range that names one end only", () => {
    expect(ask("2026-10-01", null)).toMatchObject({ from: "2026-10-01", to: "2026-10-08" });
    expect(ask(null, "2026-08-31")).toMatchObject({ from: "2026-08-02", to: "2026-08-31" });
  });

  it("refuses a day that is none instead of answering another range", () => {
    for (const bad of ["gestern", "2026-13-01", "2026-02-30", "2026-1-5", "0000-01-01", "2026-10-08T00:00:00", "1999-12-31", "3000-01-01", "9999-12-31"]) {
      expect(ask(bad, "2026-10-08"), bad).toEqual({ error: "ANALYTICS_DATE_INVALID" });
      expect(ask("2026-10-01", bad), bad).toEqual({ error: "ANALYTICS_DATE_INVALID" });
    }
  });

  it("refuses a range that runs backwards", () => {
    expect(ask("2026-10-05", "2026-10-01")).toEqual({ error: "ANALYTICS_RANGE_REVERSED" });
    // A start in the future with no end named ends "today", before it starts.
    expect(ask("2026-11-01", null)).toEqual({ error: "ANALYTICS_RANGE_REVERSED" });
  });

  it("answers 366 days and refuses 367", () => {
    const full = ask("2025-10-08", "2026-10-08");
    expect("error" in full ? 0 : full.days.length).toBe(MAX_ANALYTICS_DAYS);
    expect(ask("2025-10-07", "2026-10-08")).toEqual({ error: "ANALYTICS_RANGE_TOO_LONG" });
    expect(ask("2000-01-01", "2100-01-01")).toEqual({ error: "ANALYTICS_RANGE_TOO_LONG" });
    // A whole leap year fits.
    const leap = ask("2028-01-01", "2028-12-31");
    expect("error" in leap ? 0 : leap.days.length).toBe(366);
  });

  it("does not depend on the zone the server runs in", () => {
    for (const tz of PROCESS_ZONES) {
      // 00:30 on 8 October in Berlin; the UTC date is still the 7th.
      const range = inProcessTz(tz, () => requestedAnalyticsRange(null, null, utc("2026-10-07T22:30:00")));
      expect(range, tz).toMatchObject({ from: "2026-09-09", to: "2026-10-08" });
      const one = inProcessTz(tz, () => requestedAnalyticsRange("2026-10-08", "2026-10-08", utc("2026-10-07T22:30:00")));
      expect(one, tz).toMatchObject({ days: ["2026-10-08"] });
    }
  });
});

describe("day and instant expressions for SQL", () => {
  it("groups a timestamp by the restaurant's day, with the zone written into the statement", () => {
    const { sql, params } = renderSql(restaurantDaySql(bookingEvents.createdAt));
    expect(sql).toBe(`to_char("booking_events"."created_at" at time zone 'Europe/Berlin', 'YYYY-MM-DD')`);
    // No bound value: the same text can stand in SELECT, GROUP BY and ORDER BY.
    expect(params).toEqual([]);
  });

  it("reads a reservation's date and time as restaurant time", () => {
    const { sql, params } = renderSql(restaurantInstantSql(reservations.date, reservations.time));
    expect(sql).toBe(`(("reservations"."date" + "reservations"."time") at time zone 'Europe/Berlin')`);
    expect(params).toEqual([]);
  });

  it("refuses anything that is not a time zone name", () => {
    expect(() => restaurantDaySql(bookingEvents.createdAt, "UTC'; drop table users; --")).toThrow();
    expect(() => restaurantDaySql(bookingEvents.createdAt, "")).toThrow();
    expect(renderSql(restaurantDaySql(bookingEvents.createdAt, "America/New_York")).sql).toContain(
      "'America/New_York'",
    );
  });
});
