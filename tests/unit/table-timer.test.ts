/**
 * The countdown on a table of the live floor plan compares reservation times
 * (restaurant wall-clock) with "now". It read "now" from the clock of the
 * browser, so a tablet set to another zone, or the server rendering the page
 * in UTC, was one or two hours off.
 */
import { describe, expect, it } from "vitest";
import { getTableTimer } from "@/components/admin/floor-plan/table-timer";
import type { Reservation, Table } from "@/lib/types";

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

const table = (status: Table["status"]) => ({ id: "t1", status }) as Table;
const reservation = (time: string, status: Reservation["status"], durationMinutes = 120) =>
  ({ id: `r-${time}`, tableId: "t1", time, status, durationMinutes }) as Reservation;

describe("getTableTimer", () => {
  it("counts down to a reservation on the restaurant's clock", () => {
    // 18:30 in Berlin (summer); the next guests are due at 19:00.
    const now = new Date("2026-10-08T16:30:00Z");
    for (const tz of PROCESS_ZONES) {
      const timer = inProcessTz(tz, () => getTableTimer(table("reserved"), [reservation("19:00", "confirmed")], now));
      expect(timer, tz).toMatchObject({ kind: "reserved", remainingMinutes: 30 });
    }
  });

  it("shows how long a seated party has left on the restaurant's clock", () => {
    // 20:15 in Berlin (winter); seated at 19:00 for two hours.
    const now = new Date("2026-01-16T19:15:00Z");
    for (const tz of PROCESS_ZONES) {
      const timer = inProcessTz(tz, () => getTableTimer(table("occupied"), [reservation("19:00", "seated")], now));
      expect(timer, tz).toMatchObject({ kind: "occupied", remainingMinutes: 45, urgent: false });
    }
  });

  it("starts the new day at Berlin midnight", () => {
    // 00:10 on 8 October in Berlin, 22:10 UTC on the 7th: a booking at 00:30
    // is 20 minutes away, not 22 hours ago.
    const now = new Date("2026-10-07T22:10:00Z");
    for (const tz of PROCESS_ZONES) {
      const timer = inProcessTz(tz, () => getTableTimer(table("reserved"), [reservation("00:30", "confirmed")], now));
      expect(timer, tz).toMatchObject({ kind: "reserved", remainingMinutes: 20 });
    }
  });

  it("keeps the ring of a party seated since the evening before (S2SS-01)", () => {
    // 00:14 on 9 October in Berlin (22:14 UTC on the 8th); the party sat
    // down at 22:30 on the 8th for two hours.
    const evening = { ...reservation("22:30", "seated"), date: "2026-10-08" } as Reservation;
    for (const tz of PROCESS_ZONES) {
      const timer = inProcessTz(tz, () =>
        getTableTimer(table("occupied"), [evening], new Date("2026-10-08T22:14:00Z")),
      );
      expect(timer, tz).toMatchObject({ kind: "occupied", remainingMinutes: 16, totalMinutes: 120 });
    }
    // 01:30: an hour over its time.
    expect(
      getTableTimer(table("occupied"), [evening], new Date("2026-10-08T23:30:00Z")),
    ).toMatchObject({ kind: "occupied", remainingMinutes: -60 });
    // A reservation of the evening before that is not seated draws nothing.
    expect(
      getTableTimer(
        table("reserved"),
        [{ ...reservation("22:30", "confirmed"), date: "2026-10-08" } as Reservation],
        new Date("2026-10-08T22:14:00Z"),
      ),
    ).toBeNull();
  });

  it("uses the wall clock on the days the clocks change", () => {
    // 29 March, 12:00 CEST (10:00 UTC): lunch at 12:30.
    expect(
      getTableTimer(table("reserved"), [reservation("12:30", "confirmed")], new Date("2026-03-29T10:00:00Z")),
    ).toMatchObject({ remainingMinutes: 30 });
    // 25 October, 12:00 CET (11:00 UTC): lunch at 12:30.
    expect(
      getTableTimer(table("reserved"), [reservation("12:30", "confirmed")], new Date("2026-10-25T11:00:00Z")),
    ).toMatchObject({ remainingMinutes: 30 });
  });
});
