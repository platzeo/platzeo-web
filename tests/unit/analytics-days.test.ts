/**
 * The day arithmetic of the analytics page: presets, the bounds of a custom
 * range (AC-310), the labels under the daily charts (AC-309) and the values
 * of their grid lines (AC-115).
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_ANALYTICS_DAYS,
  MAX_ANALYTICS_DAYS,
  axisTickIndexes,
  boundedRange,
  pickerLimits,
  presetRange,
  rangeLength,
  valueTicks,
} from "@/lib/analytics/days";
import { eachDayStr } from "@/lib/dates";

const TODAY = "2026-10-08";

describe("presetRange", () => {
  it("ends on today and has exactly the days of the preset", () => {
    expect(presetRange(7, TODAY)).toEqual({ from: "2026-10-02", to: TODAY });
    expect(presetRange(DEFAULT_ANALYTICS_DAYS, TODAY)).toEqual({ from: "2026-09-09", to: TODAY });
    expect(presetRange(90, TODAY)).toEqual({ from: "2026-07-11", to: TODAY });
    for (const days of [1, 7, 30, 90, MAX_ANALYTICS_DAYS]) {
      expect(rangeLength(presetRange(days, TODAY)), String(days)).toBe(days);
    }
  });

  it("crosses a year and a leap day", () => {
    expect(presetRange(30, "2026-01-10")).toEqual({ from: "2025-12-12", to: "2026-01-10" });
    expect(presetRange(2, "2028-03-01")).toEqual({ from: "2028-02-29", to: "2028-03-01" });
  });
});

describe("boundedRange", () => {
  const current = { from: "2026-09-09", to: TODAY };

  it("takes a change inside the limit as it is", () => {
    expect(boundedRange(current, "from", "2026-08-17", TODAY)).toEqual({ from: "2026-08-17", to: TODAY });
    expect(boundedRange(current, "to", "2026-10-02", TODAY)).toEqual({ from: "2026-09-09", to: "2026-10-02" });
  });

  it("moves the other end when the pair would be backwards", () => {
    expect(boundedRange({ from: "2026-09-09", to: "2026-09-20" }, "from", "2026-09-25", TODAY)).toEqual({
      from: "2026-09-25",
      to: "2026-09-25",
    });
    expect(boundedRange(current, "to", "2026-09-01", TODAY)).toEqual({ from: "2026-09-01", to: "2026-09-01" });
  });

  it("never lets the range grow past the limit", () => {
    // An early start pulls the end along …
    const early = boundedRange(current, "from", "2024-01-01", TODAY)!;
    expect(early.from).toBe("2024-01-01");
    expect(rangeLength(early)).toBe(MAX_ANALYTICS_DAYS);
    // … and a late end pulls the start along.
    const late = boundedRange({ from: "2024-01-01", to: "2024-06-30" }, "to", "2026-10-01", TODAY)!;
    expect(late.to).toBe("2026-10-01");
    expect(rangeLength(late)).toBe(MAX_ANALYTICS_DAYS);
    // Exactly the limit is left alone.
    const full = boundedRange(current, "from", "2025-10-08", TODAY)!;
    expect(full).toEqual({ from: "2025-10-08", to: TODAY });
    expect(rangeLength(full)).toBe(MAX_ANALYTICS_DAYS);
  });

  it("stops at today", () => {
    expect(boundedRange(current, "to", "2026-12-24", TODAY)).toEqual({ from: "2026-09-09", to: TODAY });
    expect(boundedRange(current, "from", "2027-01-01", TODAY)).toEqual({ from: TODAY, to: TODAY });
  });

  it("keeps what it has while a field is empty or not a day", () => {
    for (const value of ["", "2026-02-30", "gestern", "2026-1-5"]) {
      expect(boundedRange(current, "from", value, TODAY), value).toBeNull();
    }
  });

  it("only ever returns a range the server answers", () => {
    const values = ["2000-01-01", "2024-02-29", "2025-10-07", "2025-10-08", "2026-10-08", "2026-10-09", "2999-12-31"];
    for (const field of ["from", "to"] as const) {
      for (const value of values) {
        const next = boundedRange(current, field, value, TODAY)!;
        expect(next.from <= next.to, `${field} ${value}`).toBe(true);
        expect(next.to <= TODAY, `${field} ${value}`).toBe(true);
        expect(rangeLength(next), `${field} ${value}`).toBeLessThanOrEqual(MAX_ANALYTICS_DAYS);
      }
    }
  });
});

describe("pickerLimits", () => {
  it("offers exactly what boundedRange leaves alone", () => {
    const limits = pickerLimits({ from: "2026-09-09", to: TODAY }, TODAY);
    expect(limits.from).toEqual({ min: "2025-10-08", max: TODAY });
    expect(limits.to).toEqual({ min: "2026-09-09", max: TODAY });
  });

  it("caps the end of an old range at the limit, not at today", () => {
    const limits = pickerLimits({ from: "2024-01-01", to: "2024-03-01" }, TODAY);
    expect(limits.to).toEqual({ min: "2024-01-01", max: "2024-12-31" });
  });
});

describe("axisTickIndexes", () => {
  it("labels the first and the last day and spreads the others", () => {
    expect(axisTickIndexes(30, 8)).toEqual([0, 4, 8, 12, 17, 21, 25, 29]);
    expect(axisTickIndexes(7, 8)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(axisTickIndexes(90, 4)).toEqual([0, 30, 59, 89]);
    expect(axisTickIndexes(2, 8)).toEqual([0, 1]);
    expect(axisTickIndexes(1, 8)).toEqual([0]);
    expect(axisTickIndexes(0, 8)).toEqual([]);
  });

  it("never puts two labels next to each other when there is no room for all", () => {
    // The old rule was "every n-th day plus the last one", which put 07.10.
    // and 08.10. on top of each other.
    for (const count of [7, 30, 47, 90, 180, MAX_ANALYTICS_DAYS]) {
      for (const max of [2, 3, 4, 5, 8, 12, 16]) {
        const ticks = axisTickIndexes(count, max);
        expect(ticks[0], `${count}/${max}`).toBe(0);
        expect(ticks.at(-1), `${count}/${max}`).toBe(count - 1);
        expect(ticks.length, `${count}/${max}`).toBeLessThanOrEqual(Math.max(2, max));
        const gaps = ticks.slice(1).map((t, i) => t - ticks[i]);
        const narrowest = Math.floor((count - 1) / (ticks.length - 1));
        expect(Math.min(...gaps), `${count}/${max}`).toBeGreaterThanOrEqual(narrowest);
        expect(Math.max(...gaps) - Math.min(...gaps), `${count}/${max}`).toBeLessThanOrEqual(1);
      }
    }
  });

  it("ends the 30-day axis on today", () => {
    const days = eachDayStr("2026-09-09", TODAY);
    const ticks = axisTickIndexes(days.length, 8).map((i) => days[i]);
    expect(ticks.at(-1)).toBe(TODAY);
    expect(ticks[0]).toBe("2026-09-09");
  });

  it("survives a width that leaves room for nothing", () => {
    expect(axisTickIndexes(30, 0)).toEqual([0, 29]);
    expect(axisTickIndexes(30, -3)).toEqual([0, 29]);
    expect(axisTickIndexes(30, NaN)).toEqual([0, 29]);
  });
});

describe("valueTicks", () => {
  it("counts in whole steps and shows no value twice", () => {
    expect(valueTicks(3)).toEqual([0, 1, 2, 3]);
    expect(valueTicks(5)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(valueTicks(6)).toEqual([0, 2, 4, 6]);
    expect(valueTicks(33)).toEqual([0, 10, 20, 30, 40]);
    expect(valueTicks(88)).toEqual([0, 20, 40, 60, 80, 100]);
    expect(valueTicks(100)).toEqual([0, 20, 40, 60, 80, 100]);
    expect(valueTicks(1234)).toEqual([0, 500, 1000, 1500]);
  });

  it("draws a scale for an empty series", () => {
    expect(valueTicks(0)).toEqual([0, 1]);
    expect(valueTicks(-2)).toEqual([0, 1]);
    expect(valueTicks(NaN)).toEqual([0, 1]);
  });

  it("always reaches the largest value with at most five steps", () => {
    for (const max of [1, 2, 3, 7, 9, 10, 11, 49, 50, 51, 99, 250, 999, 1000, 4321, 1000603]) {
      const ticks = valueTicks(max);
      expect(ticks[0]).toBe(0);
      expect(ticks.at(-1)!, String(max)).toBeGreaterThanOrEqual(max);
      expect(ticks.length - 1, String(max)).toBeLessThanOrEqual(5);
      expect(new Set(ticks).size, String(max)).toBe(ticks.length);
      expect(ticks.every(Number.isInteger), String(max)).toBe(true);
    }
  });
});
