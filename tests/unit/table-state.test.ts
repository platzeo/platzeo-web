import { describe, expect, it } from "vitest";
import {
  holdsTable,
  reservationTableIds,
  rightNow,
  tableBlock,
  tableBlockMessage,
  type RightNow,
} from "@/lib/table-state";

// The one rule for "is this table free" (AO-03, AO-07, AO-20).

const T1 = { id: "t1", name: "T1", status: "free" };
const now: RightNow = { today: "2026-10-08", minutes: 19 * 60 }; // 19:00
const base = { bufferMinutes: 15, turnoverMinutes: 90, now };
const slot = (hhmm: string, minutes = 90) => {
  const [h, m] = hhmm.split(":").map(Number);
  return { start: h * 60 + m, end: h * 60 + m + minutes + 15 };
};
const res = (id: string, time: string, tableId = "t1", combined: string[] = []) => ({
  id,
  tableId,
  combinedTableIds: combined,
  time,
  durationMinutes: 90,
});

describe("which reservations hold a table", () => {
  it("pending, confirmed and seated do; a party that has left does not", () => {
    expect(["pending", "confirmed", "seated"].map(holdsTable)).toEqual([true, true, true]);
    expect(["completed", "cancelled", "no_show"].map(holdsTable)).toEqual([false, false, false]);
  });

  it("a combination holds every table in it", () => {
    expect(reservationTableIds({ tableId: "a", combinedTableIds: ["a", "b"] })).toEqual(["a", "b"]);
    expect(reservationTableIds({ tableId: "a", combinedTableIds: [] })).toEqual(["a"]);
    expect(reservationTableIds({ tableId: null, combinedTableIds: null })).toEqual([]);
  });
});

describe("tableBlock", () => {
  it("a free table without reservations takes the slot", () => {
    expect(tableBlock({ ...base, table: T1, date: now.today, slot: slot("19:00"), dayReservations: [] })).toBeNull();
  });

  it("a reservation that overlaps blocks, the buffer included", () => {
    const day = [res("r1", "18:00")]; // 18:00 to 19:30, plus 15 minutes
    expect(
      tableBlock({ ...base, table: T1, date: "2026-10-20", slot: slot("19:30"), dayReservations: day })?.reason,
    ).toBe("booked");
    expect(tableBlock({ ...base, table: T1, date: "2026-10-20", slot: slot("19:45"), dayReservations: day })).toBeNull();
  });

  it("blocks the partner table of a combination", () => {
    const day = [res("r1", "19:00", "t9", ["t9", "t1"])];
    expect(
      tableBlock({ ...base, table: T1, date: "2026-10-20", slot: slot("19:00"), dayReservations: day })?.reason,
    ).toBe("booked");
  });

  it("a reservation does not collide with itself", () => {
    const day = [res("r1", "19:00")];
    expect(
      tableBlock({
        ...base,
        table: T1,
        date: "2026-10-20",
        slot: slot("19:30"),
        dayReservations: day,
        excludeReservationId: "r1",
      }),
    ).toBeNull();
  });

  it("a table in maintenance is never free", () => {
    const table = { ...T1, status: "maintenance" };
    expect(tableBlock({ ...base, table, date: "2026-12-24", slot: slot("12:00"), dayReservations: [] })?.reason).toBe(
      "maintenance",
    );
  });

  it("a table that is not free right now cannot take a party now", () => {
    const occupied = { ...T1, status: "occupied" };
    const held = { ...T1, status: "reserved" };
    expect(tableBlock({ ...base, table: occupied, date: now.today, slot: slot("19:00"), dayReservations: [] })?.reason).toBe(
      "occupied_now",
    );
    expect(tableBlock({ ...base, table: held, date: now.today, slot: slot("19:05"), dayReservations: [] })?.reason).toBe(
      "reserved_now",
    );
    // An entry made after the fact for a visit that reaches into now.
    expect(tableBlock({ ...base, table: occupied, date: now.today, slot: slot("18:00"), dayReservations: [] })?.reason).toBe(
      "occupied_now",
    );
  });

  it("but it can be booked for later today and for other days", () => {
    const occupied = { ...T1, status: "occupied" };
    // now 19:00, one turnover (90) plus buffer (15) reaches to 20:45
    expect(tableBlock({ ...base, table: occupied, date: now.today, slot: slot("20:30"), dayReservations: [] })?.reason).toBe(
      "occupied_now",
    );
    expect(tableBlock({ ...base, table: occupied, date: now.today, slot: slot("20:45"), dayReservations: [] })).toBeNull();
    expect(tableBlock({ ...base, table: occupied, date: "2026-10-09", slot: slot("19:00"), dayReservations: [] })).toBeNull();
    expect(tableBlock({ ...base, table: occupied, date: now.today, slot: slot("12:00"), dayReservations: [] })).toBeNull();
  });

  it("the seated party itself may be changed at its own table", () => {
    const occupied = { ...T1, status: "occupied" };
    expect(
      tableBlock({
        ...base,
        table: occupied,
        date: now.today,
        slot: slot("19:00", 120),
        dayReservations: [],
        excludeReservationId: "r1",
        ownTableIds: ["t1"],
      }),
    ).toBeNull();
  });

  it("words the reasons for staff", () => {
    expect(tableBlockMessage({ reason: "occupied_now" }, "A1")).toContain("Tisch A1 ist gerade besetzt");
    expect(tableBlockMessage({ reason: "reserved_now" }, "A1")).toContain("als reserviert markiert");
    expect(tableBlockMessage({ reason: "maintenance" }, "T6")).toBe("Tisch T6 ist gesperrt");
    expect(tableBlockMessage({ reason: "booked", reservation: {} })).toBe("Tisch ist um diese Uhrzeit bereits belegt");
  });
});

describe("rightNow", () => {
  it("is the restaurant's day and minute, not the server's", () => {
    // 22:30 UTC on 7 October is 00:30 on 8 October in Berlin.
    expect(rightNow(new Date("2026-10-07T22:30:00Z"))).toEqual({ today: "2026-10-08", minutes: 30 });
  });
});
