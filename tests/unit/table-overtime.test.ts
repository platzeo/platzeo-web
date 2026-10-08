/**
 * A party that stays past its planned time has to show on the live plan
 * itself. The timer used to clamp at "0′" and say "Zeitfenster überzogen"
 * only in a hover title, it looked at the first table of a combination only,
 * and it took whatever day the reservation list happened to hold for today.
 */
import { describe, expect, it } from "vitest";
import {
  getTableTimer,
  isOvertime,
  timerBadgeText,
  timerTitle,
} from "@/components/admin/floor-plan/table-timer";
import type { Reservation, Table } from "@/lib/types";

const table = (id: string, status: Table["status"] = "occupied") => ({ id, status }) as Table;
const seated = (over: Partial<Reservation>) =>
  ({
    id: "r1",
    tableId: "t1",
    combinedTableIds: [],
    date: "2026-10-08",
    time: "00:30",
    durationMinutes: 90,
    status: "seated",
    ...over,
  }) as Reservation;

// 03:25 on 8 October 2026 in Berlin (CEST): the audit's moment.
const NOW = new Date("2026-10-08T01:25:00Z");

describe("overtime on the live plan", () => {
  it("counts the minutes a seated party is over, with a plus sign", () => {
    // Seated 00:30 for 90 minutes: over since 02:00, 85 minutes ago.
    const timer = getTableTimer(table("t1"), [seated({})], NOW)!;
    expect(timer).toMatchObject({ kind: "occupied", remainingMinutes: -85, urgent: true });
    expect(isOvertime(timer)).toBe(true);
    expect(timerBadgeText(timer)).toBe("+85′");
    expect(timerTitle(timer)).toBe("Zeitfenster überzogen (85 Min)");
  });

  it("shows the minutes left while the party is within its time", () => {
    const timer = getTableTimer(table("t1"), [seated({ time: "02:45" })], NOW)!;
    expect(timer.remainingMinutes).toBe(50);
    expect(isOvertime(timer)).toBe(false);
    expect(timerBadgeText(timer)).toBe("50′");
    expect(timerTitle(timer)).toBe("Noch 50 Min besetzt");
  });

  it("is not over in the minute the time runs out", () => {
    const timer = getTableTimer(table("t1"), [seated({ time: "01:55" })], NOW)!;
    expect(timer.remainingMinutes).toBe(0);
    expect(isOvertime(timer)).toBe(false);
    expect(timerBadgeText(timer)).toBe("0′");
  });

  it("covers every table of a combination, not only the first", () => {
    const party = seated({ tableId: "n1", combinedTableIds: ["n1", "n2"] });
    for (const id of ["n1", "n2"]) {
      const timer = getTableTimer(table(id), [party], NOW);
      expect(timer && timerBadgeText(timer), id).toBe("+85′");
    }
    expect(getTableTimer(table("n3"), [party], NOW)).toBeNull();
  });

  it("ignores reservations of another day in the list", () => {
    // The store holds the day somebody last looked at; yesterday's party
    // that was never closed says nothing about how long today's table is taken.
    const yesterday = seated({ date: "2026-10-07", time: "20:30" });
    expect(getTableTimer(table("t1"), [yesterday], NOW)).toBeNull();
    const tomorrow = seated({ date: "2026-10-09", time: "03:00", status: "confirmed" });
    expect(getTableTimer(table("t1", "reserved"), [tomorrow], NOW)).toBeNull();
  });

  it("never calls a reserved table overtime", () => {
    const due = seated({ time: "03:22", status: "confirmed" });
    const timer = getTableTimer(table("t1", "reserved"), [due], NOW)!;
    expect(timer.kind).toBe("reserved");
    expect(isOvertime(timer)).toBe(false);
    expect(timerBadgeText(timer)).toBe("0′");
  });

  it("has no timer for a table that is occupied without a seated party", () => {
    // Marked by hand.
    expect(getTableTimer(table("t1"), [], NOW)).toBeNull();
  });
});
