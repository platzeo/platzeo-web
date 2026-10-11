/** Lanes of a row of the occupancy view (AO2-08, lib/occupancy-lanes.ts). */
import { describe, expect, it } from "vitest";
import { stackLanes } from "@/lib/occupancy-lanes";

describe("stackLanes", () => {
  it("keeps marks that do not touch in one lane", () => {
    const lanes = stackLanes([
      { id: "a", start: 0, end: 10 },
      { id: "b", start: 10, end: 20 },
      { id: "c", start: 30, end: 40 },
    ]);
    expect(lanes.count).toBe(1);
    expect([...lanes.laneOf.values()]).toEqual([0, 0, 0]);
  });

  it("puts overlapping marks into lanes and reuses a lane once it is free", () => {
    const lanes = stackLanes([
      { id: "late", start: 50, end: 90 },
      { id: "first", start: 0, end: 60 },
      { id: "second", start: 20, end: 40 },
    ]);
    expect(lanes.count).toBe(2);
    expect(lanes.laneOf.get("first")).toBe(0);
    expect(lanes.laneOf.get("second")).toBe(1);
    // Starts after "second" ended, so it takes that lane.
    expect(lanes.laneOf.get("late")).toBe(1);
  });

  it("counts a mark as wide as its minimum width", () => {
    const close = [
      { id: "a", start: 100, end: 102 },
      { id: "b", start: 105, end: 107 },
    ];
    expect(stackLanes(close).count).toBe(1);
    expect(stackLanes(close, 8).count).toBe(2);
  });

  it("has one lane when there is nothing to draw", () => {
    expect(stackLanes([]).count).toBe(1);
  });
});
