import { describe, expect, it } from "vitest";
import {
  axisRange,
  laneCount,
  layoutDay,
  tableLabel,
  timeToMinutes,
  type PlacedEntry,
  type TimedEntry,
} from "@/lib/calendar-layout";

const shifts = [
  { startTime: "11:30:00", endTime: "14:30", isActive: true },
  { startTime: "17:30:00", endTime: "22:30", isActive: true },
];

function res(id: string, time: string, durationMinutes = 90): TimedEntry {
  return { id, time, durationMinutes };
}

function byId<T extends TimedEntry>(placed: PlacedEntry<T>[]): Record<string, PlacedEntry<T>> {
  return Object.fromEntries(placed.map((p) => [p.entry.id, p]));
}

describe("timeToMinutes", () => {
  it("reads times with and without seconds", () => {
    expect(timeToMinutes("19:30")).toBe(19 * 60 + 30);
    expect(timeToMinutes("00:30:00")).toBe(30);
    expect(timeToMinutes("")).toBe(0);
    expect(timeToMinutes(null)).toBe(0);
  });
});

describe("axisRange", () => {
  it("shows the shifts with an hour of air on both sides", () => {
    expect(axisRange(shifts, [])).toEqual({ startHour: 10, endHour: 24 });
  });

  it("ignores paused shifts", () => {
    const paused = [...shifts, { startTime: "06:00", endTime: "09:00", isActive: false }];
    expect(axisRange(paused, [])).toEqual({ startHour: 10, endHour: 24 });
  });

  it("reaches back to a reservation before the first shift", () => {
    // The seeded night: parties between 00:30 and 03:30 used to be invisible.
    expect(axisRange(shifts, [res("a", "00:30:00"), res("b", "03:30:00", 120)])).toEqual({
      startHour: 0,
      endHour: 24,
    });
    expect(axisRange(shifts, [res("a", "08:45")]).startHour).toBe(8);
  });

  it("reaches forward to the end of a reservation after the last shift", () => {
    const lunchOnly = [shifts[0]];
    expect(axisRange(lunchOnly, [])).toEqual({ startHour: 10, endHour: 16 });
    expect(axisRange(lunchOnly, [res("a", "19:00", 135)])).toEqual({ startHour: 10, endHour: 22 });
  });

  it("stays inside the day", () => {
    expect(axisRange(shifts, [res("a", "23:30", 120)])).toEqual({ startHour: 10, endHour: 24 });
    expect(axisRange([{ startTime: "00:15", endTime: "23:45" }], [])).toEqual({ startHour: 0, endHour: 24 });
    // A shift that runs past midnight ends with the day on this axis.
    expect(axisRange([{ startTime: "18:00", endTime: "01:00" }], [])).toEqual({ startHour: 17, endHour: 24 });
  });

  it("falls back to fixed hours without a shift and still covers the reservations", () => {
    expect(axisRange([], [])).toEqual({ startHour: 8, endHour: 22 });
    expect(axisRange([], [res("a", "06:30")])).toEqual({ startHour: 6, endHour: 22 });
    expect(axisRange([], [], { fallback: { startHour: 17, endHour: 24 } })).toEqual({ startHour: 17, endHour: 24 });
  });

  it("takes the padding it is given", () => {
    expect(axisRange(shifts, [], { padHours: 0 })).toEqual({ startHour: 11, endHour: 23 });
    expect(axisRange(shifts, [res("a", "09:15")], { padHours: 0 })).toEqual({ startHour: 9, endHour: 23 });
  });
});

describe("layoutDay", () => {
  const roomy = { maxColumns: 3, stackedLanes: 1, titleMinutes: 25 };

  it("gives a lone entry the whole width", () => {
    const [p] = layoutDay([res("a", "12:00")], roomy);
    expect(p).toMatchObject({ lane: 0, lanes: 1, span: 1, start: 720, end: 810, stacked: false, more: 0 });
  });

  it("puts overlapping entries side by side while the columns fit", () => {
    const placed = byId(layoutDay([res("a", "12:00"), res("b", "12:30"), res("c", "13:00")], roomy));
    expect(placed.a).toMatchObject({ lane: 0, lanes: 3, stacked: false });
    expect(placed.b).toMatchObject({ lane: 1, lanes: 3, stacked: false });
    expect(placed.c).toMatchObject({ lane: 2, lanes: 3, stacked: false });
  });

  it("reuses a column that is free again", () => {
    const placed = byId(layoutDay([res("a", "12:00", 60), res("b", "12:30", 60), res("c", "13:00", 60)], roomy));
    expect(placed.c).toMatchObject({ lane: 0, lanes: 2 });
  });

  it("lets groups that do not touch each use the full width", () => {
    const placed = byId(
      layoutDay([res("a", "12:00"), res("b", "12:30"), res("c", "18:00")], roomy),
    );
    expect(placed.a.lanes).toBe(2);
    expect(placed.c).toMatchObject({ lane: 0, lanes: 1 });
  });

  it("stacks a group that needs more columns than fit, one line per entry", () => {
    // 18:00 to 21:00 every half hour, 90 minutes each: three columns as blocks.
    const evening = ["18:00", "18:30", "19:00", "19:30", "20:00", "20:30", "21:00"].map((t) => res(t, t));
    const placed = layoutDay(evening, { maxColumns: 2, stackedLanes: 1, titleMinutes: 25 });
    expect(placed).toHaveLength(7);
    for (const p of placed) expect(p).toMatchObject({ lane: 0, lanes: 1, stacked: true, more: 0 });
    const at = byId(placed);
    // Every entry gives way to the next one below it …
    expect(at["18:00"].end).toBe(timeToMinutes("18:30"));
    expect(at["20:30"].end).toBe(timeToMinutes("21:00"));
    // … and the last one keeps its planned length.
    expect(at["21:00"].end).toBe(timeToMinutes("22:30"));
  });

  it("counts entries of the same moment that find no column", () => {
    const busy = [
      res("a", "19:00", 120),
      res("b", "19:00"),
      res("c", "19:00"),
      res("d", "19:10"),
      res("e", "19:30"),
      res("f", "20:00"),
    ];
    const placed = layoutDay(busy, { maxColumns: 2, stackedLanes: 1, titleMinutes: 25 });
    expect(placed.map((p) => p.entry.id)).toEqual(["a", "e", "f"]);
    expect(byId(placed).a.more).toBe(3);
    // Nothing gets lost: drawn entries plus counted ones are all of them.
    expect(placed.length + placed.reduce((n, p) => n + p.more, 0)).toBe(busy.length);
  });

  it("uses a second stacked column before it starts counting", () => {
    const busy = [res("a", "19:00", 120), res("b", "19:00"), res("c", "19:00"), res("d", "19:30"), res("e", "20:00")];
    const placed = byId(layoutDay(busy, { maxColumns: 2, stackedLanes: 2, titleMinutes: 25 }));
    expect(placed.a).toMatchObject({ lane: 0, lanes: 2, more: 0 });
    expect(placed.b).toMatchObject({ lane: 1, lanes: 2, more: 1 });
    expect(placed.c).toBeUndefined();
    expect(placed.d).toMatchObject({ lane: 0, lanes: 2 });
  });

  it("widens a stacked entry into a free column next to it", () => {
    const busy = [res("a", "19:00"), res("b", "19:00", 60), res("c", "19:30"), res("d", "20:00"), res("e", "20:30")];
    const placed = byId(layoutDay(busy, { maxColumns: 2, stackedLanes: 2, titleMinutes: 25 }));
    // 19:00 has two entries next to each other.
    expect(placed.a).toMatchObject({ lane: 0, span: 1 });
    expect(placed.b).toMatchObject({ lane: 1, span: 1 });
    // b is over at 20:00, so the line of 20:00 and of 20:30 can use both columns.
    expect(placed.d).toMatchObject({ lane: 0, span: 2 });
    expect(placed.e).toMatchObject({ lane: 0, span: 2 });
  });

  it("draws every entry when the stacked columns are not limited", () => {
    const sameTime = Array.from({ length: 6 }, (_, i) => res(`r${i}`, "20:00"));
    const placed = layoutDay(sameTime, { maxColumns: 2, stackedLanes: Infinity, titleMinutes: 25 });
    expect(placed).toHaveLength(6);
    expect(laneCount(placed)).toBe(6);
    expect(placed.every((p) => p.more === 0)).toBe(true);
  });

  it("never draws two stacked lines closer than one line apart in a column", () => {
    const times = ["12:00", "12:05", "12:15", "12:20", "12:30", "12:40", "13:00", "13:10", "13:30"];
    const placed = layoutDay(
      times.map((t) => res(t, t)),
      { maxColumns: 1, stackedLanes: 2, titleMinutes: 25 },
    );
    for (const a of placed) {
      for (const b of placed) {
        if (a === b || a.lane !== b.lane) continue;
        expect(Math.abs(a.start - b.start)).toBeGreaterThanOrEqual(25);
      }
    }
    expect(placed.length + placed.reduce((n, p) => n + p.more, 0)).toBe(times.length);
  });

  it("does not depend on the order of its input", () => {
    const list = [res("a", "19:00"), res("b", "18:00"), res("c", "19:00", 120), res("d", "18:30")];
    const one = layoutDay(list, roomy).map((p) => [p.entry.id, p.lane, p.lanes]);
    const two = layoutDay([...list].reverse(), roomy).map((p) => [p.entry.id, p.lane, p.lanes]);
    expect(two).toEqual(one);
  });

  it("returns nothing for an empty day", () => {
    expect(layoutDay([], roomy)).toEqual([]);
    expect(laneCount([])).toBe(1);
  });
});

describe("tableLabel", () => {
  it("names every table of a combination", () => {
    expect(tableLabel({ table: { name: "N1" }, tableNames: ["N1", "N2"] })).toBe("N1 + N2");
  });

  it("names the single table", () => {
    expect(tableLabel({ table: { name: "T3" }, tableNames: ["T3"] })).toBe("T3");
    expect(tableLabel({ table: { name: "T3" } })).toBe("T3");
  });

  it("is empty without a table", () => {
    expect(tableLabel({ table: null, tableNames: [] })).toBe("");
    expect(tableLabel({})).toBe("");
  });
});
