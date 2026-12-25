import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BookingConflictError,
  MINUTES_PER_DAY,
  adjacentDates,
  blockedTableIdsForSlot,
  bookableDateRange,
  bufferedOverlap,
  checkDateBookable,
  checkResourceAdvance,
  computeDaySlots,
  conflictingReservation,
  unitsInUse,
  daysBetween,
  eventBlocksForDate,
  filterOnlineBookableTables,
  filterOnlineTables,
  findFreeTable,
  findFreeTables,
  freeOnlineSeats,
  generateSlotMinutes,
  getShiftsForDate,
  instantToMinutes,
  isRequestMode,
  minutesToTime,
  notBookableStatus,
  mergeResourceWindows,
  onlineTableOptions,
  overlaps,
  relativeToDate,
  reservationInterval,
  reservationUsesTable,
  resolveBookableSlot,
  resourceBlockConflicts,
  resourceBookingConflicts,
  resourceStartMinutes,
  restaurantAcceptsBookings,
  restaurantIsLive,
  shiftDayOfWeek,
  shiftWindow,
  slotInstant,
  slotMeetsMinAdvance,
  tableBlockedByEvent,
  tableHasConflict,
  timeToMinutes,
  turnoverMinutesFor,
  wholeHouseBlocked,
  type AreaLike,
  type BlockingEventLike,
  type ReservationLike,
  type RestaurantBookingConfig,
  type ShiftLike,
  type TableLike,
} from "@/lib/availability";

// ─── Builders ───────────────────────────────────────────────────────

const utc = (iso: string) => new Date(`${iso}Z`);

function restaurant(overrides: Partial<RestaurantBookingConfig> = {}): RestaurantBookingConfig {
  return {
    minAdvanceHours: 2,
    maxAdvanceDays: 60,
    slotIntervalMinutes: 30,
    defaultTurnoverMinutes: 90,
    turnoverByPartySize: {},
    bufferMinutes: 15,
    minPartySize: 1,
    maxPartySize: 8,
    sameDayCutoff: null,
    requestModeAbovePartySize: null,
    bookingPageActive: true,
    ...overrides,
  };
}

/** `dayOfWeek` as in the schema: 0 = Monday … 6 = Sunday. */
function shift(dayOfWeek: number, startTime: string, endTime: string, isActive = true): ShiftLike {
  return { dayOfWeek, startTime, endTime, isActive };
}

/** The same shift on all seven days. */
function daily(startTime: string, endTime: string): ShiftLike[] {
  return Array.from({ length: 7 }, (_, day) => shift(day, startTime, endTime));
}

function table(id: string, minCapacity: number, maxCapacity: number, extra: Partial<TableLike> = {}): TableLike {
  return { id, minCapacity, maxCapacity, isOnlineBookable: true, status: "free", areaId: null, ...extra };
}

function reservation(
  tableId: string | null,
  time: string,
  durationMinutes = 90,
  extra: Partial<ReservationLike> = {},
): ReservationLike {
  return { tableId, combinedTableIds: [], time, durationMinutes, ...extra };
}

// Wednesday 1 July 2026, 10:00 in Berlin.
const NOW = utc("2026-07-01T08:00:00");

afterEach(() => {
  vi.useRealTimers();
});

// ─── The nights the clocks change ───────────────────────────────────

describe("a bar that is open until 3", () => {
  const bar = (minutes: number) => restaurant({ minAdvanceHours: 0, bufferMinutes: 0, defaultTurnoverMinutes: minutes });
  const day = (date: string, hours: ShiftLike, minutes: number, held: (ReservationLike & { date: string })[] = []) =>
    computeDaySlots({ restaurant: bar(minutes), dayShifts: [hours], date, partySize: 2, tables: [table("t1", 1, 4)], reservations: relativeToDate(held, date), eventBlocks: [], now: NOW });
  const free = (slots: ReturnType<typeof day>) => slots.filter((s) => s.available).map((s) => s.time);
  const evening = shift(5, "20:00", "27:00");
  const night = shift(6, "00:00", "04:30");
  const party = (date: string, minutes: number) => [{ ...reservation("t1", "23:30", minutes), date }];

  it("closes an hour earlier for whoever sits there on 28 March 2027, and has no time between 2 and 3", () => {
    // Three hours from 23:30 are over at 03:30.
    expect(day("2027-03-27", evening, 180).at(-1)?.time).toBe("23:00");
    const after = day("2027-03-28", night, 60, party("2027-03-27", 180));
    expect(after.map((s) => s.time)).toEqual(["00:00", "00:30", "01:00", "01:30", "03:00", "03:30"]);
    expect(free(after)).toEqual(["03:30"]);
  });

  it("has an hour more on 31 October 2027, and the table is free again when the party has gone", () => {
    // Four hours from 23:30 are over at the second 02:30, three at the first.
    expect(day("2027-10-30", evening, 240).at(-1)?.time).toBe("23:30");
    expect(free(day("2027-10-31", night, 60, party("2027-10-30", 240)))).toEqual(["02:30", "03:00", "03:30"]);
    expect(free(day("2027-10-31", night, 60, party("2027-10-30", 180)))[0]).toBe("02:00");
  });
});

// ─── Minute arithmetic ──────────────────────────────────────────────

describe("overlaps", () => {
  it("treats intervals as half-open", () => {
    expect(overlaps({ start: 60, end: 120 }, { start: 90, end: 150 })).toBe(true);
    expect(overlaps({ start: 60, end: 120 }, { start: 120, end: 180 })).toBe(false);
    expect(overlaps({ start: 120, end: 180 }, { start: 60, end: 120 })).toBe(false);
    expect(overlaps({ start: 60, end: 180 }, { start: 90, end: 100 })).toBe(true);
    expect(overlaps({ start: 90, end: 100 }, { start: 60, end: 180 })).toBe(true);
  });

  it("works past midnight without wrapping", () => {
    expect(overlaps({ start: 1410, end: 1530 }, { start: 1500, end: 1560 })).toBe(true);
    expect(overlaps({ start: 1410, end: 1530 }, { start: 60, end: 120 })).toBe(false);
  });
});

describe("timeToMinutes and minutesToTime", () => {
  it("convert both ways", () => {
    expect(timeToMinutes("00:00")).toBe(0);
    expect(timeToMinutes("18:30")).toBe(1110);
    expect(timeToMinutes("23:59")).toBe(1439);
    expect(minutesToTime(0)).toBe("00:00");
    expect(minutesToTime(1110)).toBe("18:30");
    expect(minutesToTime(545)).toBe("09:05");
  });

  it("accept the HH:MM:SS form Postgres returns for time columns", () => {
    expect(timeToMinutes("18:30:00")).toBe(1110);
  });

  it("keep shift end times beyond 24:00 unwrapped", () => {
    expect(timeToMinutes("25:30")).toBe(1530);
    expect(timeToMinutes("47:59")).toBe(2879);
    expect(minutesToTime(1530)).toBe("25:30");
  });
});

describe("daysBetween", () => {
  it("counts calendar days, also across clock changes and years", () => {
    expect(daysBetween("2026-07-01", "2026-07-01")).toBe(0);
    expect(daysBetween("2026-07-01", "2026-07-03")).toBe(2);
    expect(daysBetween("2026-07-03", "2026-07-01")).toBe(-2);
    expect(daysBetween("2026-03-28", "2026-03-30")).toBe(2);
    expect(daysBetween("2026-10-24", "2026-10-26")).toBe(2);
    expect(daysBetween("2025-12-31", "2026-01-01")).toBe(1);
  });
});

describe("instantToMinutes and slotInstant", () => {
  it("express an instant in minutes since Berlin midnight of the booking date", () => {
    expect(instantToMinutes(utc("2026-07-04T17:00:00"), "2026-07-04")).toBe(19 * 60);
    // 00:30 on the 5th, seen from the 4th.
    expect(instantToMinutes(utc("2026-07-04T22:30:00"), "2026-07-04")).toBe(1470);
    // 22:00 on the 3rd, seen from the 4th.
    expect(instantToMinutes(utc("2026-07-03T20:00:00"), "2026-07-04")).toBe(-120);
  });

  it("use wall-clock minutes on the days the clocks change", () => {
    // 03:30 CEST on 29 March is minute 210 although only 150 real minutes passed.
    expect(instantToMinutes(utc("2026-03-29T01:30:00"), "2026-03-29")).toBe(210);
    expect(instantToMinutes(utc("2026-03-29T01:30:00"), "2026-03-28")).toBe(MINUTES_PER_DAY + 210);
    expect(instantToMinutes(utc("2026-10-25T11:00:00"), "2026-10-25")).toBe(12 * 60);
  });

  it("turn slot minutes back into the instant", () => {
    expect(slotInstant("2026-07-04", 19 * 60).toISOString()).toBe("2026-07-04T17:00:00.000Z");
    expect(slotInstant("2026-01-15", 19 * 60).toISOString()).toBe("2026-01-15T18:00:00.000Z");
    expect(slotInstant("2026-07-04", 1470).toISOString()).toBe("2026-07-04T22:30:00.000Z");
    expect(slotInstant("2026-03-28", MINUTES_PER_DAY + 180).toISOString()).toBe("2026-03-29T01:00:00.000Z");
    expect(slotInstant("2026-10-25", 12 * 60).toISOString()).toBe("2026-10-25T11:00:00.000Z");
  });

  it("round-trip for ordinary slots", () => {
    for (const date of ["2026-01-15", "2026-03-29", "2026-07-04", "2026-10-25"]) {
      for (const minutes of [0, 690, 1080, 1410, 1470]) {
        if (date === "2026-03-29" && minutes < 180) continue; // inside or before the gap
        expect(instantToMinutes(slotInstant(date, minutes), date), `${date} ${minutes}`).toBe(minutes);
      }
    }
  });
});

// ─── Shifts ─────────────────────────────────────────────────────────

describe("shiftDayOfWeek", () => {
  it("maps Monday to 0 and Sunday to 6", () => {
    expect(shiftDayOfWeek("2026-10-05")).toBe(0);
    expect(shiftDayOfWeek("2026-10-08")).toBe(3);
    expect(shiftDayOfWeek("2026-10-10")).toBe(5);
    expect(shiftDayOfWeek("2026-10-11")).toBe(6);
  });
});

describe("getShiftsForDate", () => {
  it("returns the active shifts of that weekday, earliest first", () => {
    const shifts = [
      shift(2, "18:00", "22:00"),
      shift(2, "12:00", "15:00"),
      shift(2, "08:00", "10:00", false),
      shift(3, "12:00", "15:00"),
    ];
    // 1 July 2026 is a Wednesday (2).
    expect(getShiftsForDate(shifts, "2026-07-01").map((s) => s.startTime)).toEqual(["12:00", "18:00"]);
    expect(getShiftsForDate(shifts, "2026-07-03")).toEqual([]);
  });
});

describe("shiftWindow and generateSlotMinutes", () => {
  it("offers every interval step whose booking still ends inside the shift", () => {
    const s = shift(0, "18:00", "22:00");
    expect(shiftWindow(s)).toEqual({ start: 1080, end: 1320 });
    expect(generateSlotMinutes(s, 90, 30).map(minutesToTime)).toEqual([
      "18:00", "18:30", "19:00", "19:30", "20:00", "20:30",
    ]);
    expect(generateSlotMinutes(s, 120, 60).map(minutesToTime)).toEqual(["18:00", "19:00", "20:00"]);
  });

  it("offers nothing when the booking is longer than the shift", () => {
    expect(generateSlotMinutes(shift(0, "18:00", "19:00"), 90, 30)).toEqual([]);
  });

  it("offers exactly one slot when the booking fills the shift", () => {
    expect(generateSlotMinutes(shift(0, "18:00", "19:30"), 90, 30)).toEqual([1080]);
  });

  it("falls back to 30 minutes for a missing interval and never goes below 5", () => {
    const s = shift(0, "18:00", "20:00");
    expect(generateSlotMinutes(s, 60, 0)).toEqual([1080, 1110, 1140]);
    expect(generateSlotMinutes(s, 110, 1)).toEqual([1080, 1085, 1090]);
  });

  it("lets a late shift run past midnight but never starts a slot after 23:59", () => {
    const late = shift(4, "18:00", "26:00");
    const slots = generateSlotMinutes(late, 90, 30);
    expect(slots[0]).toBe(1080);
    expect(minutesToTime(slots[slots.length - 1])).toBe("23:30");
    expect(slots.every((m) => m < MINUTES_PER_DAY)).toBe(true);
  });

  it("stops earlier when the shift ends shortly after midnight", () => {
    // Ends 00:30; a 90 minute booking must start by 23:00.
    const slots = generateSlotMinutes(shift(4, "20:00", "24:30"), 90, 30);
    expect(minutesToTime(slots[slots.length - 1])).toBe("23:00");
  });
});

// ─── Restaurant rules ───────────────────────────────────────────────

describe("turnoverMinutesFor", () => {
  it("uses the party-size table and falls back to the default", () => {
    const r = restaurant({ turnoverByPartySize: { "2": 75, "6": 150 } });
    expect(turnoverMinutesFor(r, 2)).toBe(75);
    expect(turnoverMinutesFor(r, 6)).toBe(150);
    expect(turnoverMinutesFor(r, 4)).toBe(90);
  });

  it("copes with a missing table and ignores a zero entry", () => {
    expect(turnoverMinutesFor(restaurant({ turnoverByPartySize: null }), 2)).toBe(90);
    expect(turnoverMinutesFor(restaurant({ turnoverByPartySize: { "2": 0 } }), 2)).toBe(90);
  });
});

describe("isRequestMode", () => {
  it("applies above the threshold only", () => {
    expect(isRequestMode({ requestModeAbovePartySize: 6 }, 6)).toBe(false);
    expect(isRequestMode({ requestModeAbovePartySize: 6 }, 7)).toBe(true);
    expect(isRequestMode({ requestModeAbovePartySize: null }, 50)).toBe(false);
  });
});

describe("restaurantAcceptsBookings", () => {
  // The second argument is the billing gate (lib/billing/gate.ts): whether
  // the subscription, the platform lock and the quota allow online bookings.
  it("accepts when the booking page is on and the gate is open or not given", () => {
    expect(restaurantAcceptsBookings(restaurant())).toBeNull();
    expect(restaurantAcceptsBookings(restaurant(), null)).toBeNull();
    expect(restaurantAcceptsBookings(restaurant(), { open: true })).toBeNull();
  });

  it("refuses a switched-off booking page and a closed gate", () => {
    expect(restaurantAcceptsBookings(restaurant({ bookingPageActive: false }))).toBe("booking_page_inactive");
    expect(restaurantAcceptsBookings(restaurant(), { open: false })).toBe("booking_closed");
  });

  it("names the restaurant's own switch first when both apply", () => {
    expect(restaurantAcceptsBookings(restaurant({ bookingPageActive: false }), { open: false })).toBe(
      "booking_page_inactive",
    );
  });

  it("answers 403 for those two reasons and 400 for the rest", () => {
    expect(notBookableStatus("booking_page_inactive")).toBe(403);
    expect(notBookableStatus("booking_closed")).toBe(403);
    expect(notBookableStatus("too_soon")).toBe(400);
    expect(notBookableStatus("closed")).toBe(400);
  });
});

describe("bookableDateRange and checkDateBookable", () => {
  it("counts from the restaurant's today", () => {
    expect(bookableDateRange(restaurant(), NOW)).toEqual({ today: "2026-07-01", maxDate: "2026-08-30" });
    expect(checkDateBookable(restaurant(), "2026-07-01", NOW)).toBeNull();
    expect(checkDateBookable(restaurant(), "2026-08-30", NOW)).toBeNull();
    expect(checkDateBookable(restaurant(), "2026-06-30", NOW)).toBe("date_past");
    expect(checkDateBookable(restaurant(), "2026-08-31", NOW)).toBe("too_far_ahead");
  });

  it("already counts from the new day at 00:30 in Berlin, when it is still yesterday in UTC", () => {
    const justAfterMidnight = utc("2026-06-30T22:30:00");
    expect(bookableDateRange(restaurant({ maxAdvanceDays: 1 }), justAfterMidnight)).toEqual({
      today: "2026-07-01",
      maxDate: "2026-07-02",
    });
    expect(checkDateBookable(restaurant(), "2026-06-30", justAfterMidnight)).toBe("date_past");
  });
});

describe("slotMeetsMinAdvance", () => {
  it("compares real instants and accepts a slot exactly at the limit", () => {
    const r = restaurant({ minAdvanceHours: 2 });
    const now = utc("2026-07-01T14:30:00"); // 16:30 in Berlin
    expect(slotMeetsMinAdvance(r, "2026-07-01", 18 * 60, now)).toBe(false);
    expect(slotMeetsMinAdvance(r, "2026-07-01", 18 * 60 + 30, now)).toBe(true);
    expect(slotMeetsMinAdvance(r, "2026-07-02", 12 * 60, now)).toBe(true);
  });

  it("counts real hours across the spring clock change", () => {
    // 23:30 CET on Saturday; Sunday 03:00 CEST is 2.5 real hours away, not 3.5.
    const now = utc("2026-03-28T22:30:00");
    expect(slotMeetsMinAdvance(restaurant({ minAdvanceHours: 3 }), "2026-03-29", 180, now)).toBe(false);
    expect(slotMeetsMinAdvance(restaurant({ minAdvanceHours: 2 }), "2026-03-29", 180, now)).toBe(true);
  });

  it("counts real hours across the autumn clock change", () => {
    // 01:30 CEST on Sunday; 03:00 CET is 2.5 real hours away, not 1.5.
    const now = utc("2026-10-24T23:30:00");
    expect(slotMeetsMinAdvance(restaurant({ minAdvanceHours: 2 }), "2026-10-25", 180, now)).toBe(true);
    expect(slotMeetsMinAdvance(restaurant({ minAdvanceHours: 3 }), "2026-10-25", 180, now)).toBe(false);
  });

  it("lets every future slot through with no minimum", () => {
    const r = restaurant({ minAdvanceHours: 0 });
    const now = utc("2026-07-01T16:00:00"); // 18:00
    expect(slotMeetsMinAdvance(r, "2026-07-01", 18 * 60, now)).toBe(true);
    expect(slotMeetsMinAdvance(r, "2026-07-01", 17 * 60 + 30, now)).toBe(false);
  });
});

describe("resolveBookableSlot", () => {
  const dinner = daily("18:00", "22:00");

  it("accepts an aligned slot inside a shift and returns its occupied window", () => {
    const res = resolveBookableSlot(restaurant(), dinner, "2026-07-03", "19:00", 2, NOW);
    expect(res).toMatchObject({
      ok: true,
      slotMinutes: 1140,
      durationMinutes: 90,
      bufferMinutes: 15,
      interval: { start: 1140, end: 1245 },
    });
  });

  it("uses the turnover time of the party size", () => {
    const r = restaurant({ turnoverByPartySize: { "6": 150 } });
    expect(resolveBookableSlot(r, dinner, "2026-07-03", "19:30", 6, NOW)).toMatchObject({
      ok: true,
      durationMinutes: 150,
      interval: { start: 1170, end: 1335 },
    });
    expect(resolveBookableSlot(r, dinner, "2026-07-03", "20:00", 6, NOW)).toMatchObject({
      ok: false,
      reason: "outside_shift",
    });
  });

  it("rejects a party that is too large, zero or not a whole number", () => {
    for (const partySize of [9, 0, -1, 2.5, Number.NaN]) {
      expect(resolveBookableSlot(restaurant(), dinner, "2026-07-03", "19:00", partySize, NOW), String(partySize)).toMatchObject({
        ok: false,
        reason: "party_too_large",
        status: 400,
        code: "PARTY_SIZE_TOO_LARGE",
        params: { max: 8 },
      });
    }
    expect(resolveBookableSlot(restaurant(), dinner, "2026-07-03", "19:00", 8, NOW).ok).toBe(true);
  });

  it("rejects past dates and dates beyond the booking horizon", () => {
    expect(resolveBookableSlot(restaurant(), dinner, "2026-06-30", "19:00", 2, NOW)).toMatchObject({
      ok: false,
      reason: "date_past",
      code: "DATE_IN_PAST",
    });
    expect(resolveBookableSlot(restaurant(), dinner, "2026-08-30", "19:00", 2, NOW).ok).toBe(true);
    expect(resolveBookableSlot(restaurant(), dinner, "2026-08-31", "19:00", 2, NOW)).toMatchObject({
      ok: false,
      reason: "too_far_ahead",
      code: "TOO_FAR_AHEAD",
      params: { days: 60 },
    });
  });

  it("uses the Berlin date for 'past' shortly after midnight", () => {
    const justAfterMidnight = utc("2026-06-30T22:30:00");
    expect(resolveBookableSlot(restaurant(), dinner, "2026-06-30", "19:00", 2, justAfterMidnight)).toMatchObject({
      ok: false,
      reason: "date_past",
    });
    expect(resolveBookableSlot(restaurant(), dinner, "2026-07-01", "19:00", 2, justAfterMidnight).ok).toBe(true);
  });

  it("reports a day without active shifts as closed", () => {
    const weekdays = [0, 1, 2, 3, 4].map((d) => shift(d, "18:00", "22:00"));
    const sundayOff = [...weekdays, shift(6, "18:00", "22:00", false)];
    expect(resolveBookableSlot(restaurant(), sundayOff, "2026-07-04", "19:00", 2, NOW)).toMatchObject({
      ok: false,
      reason: "closed",
      code: "RESTAURANT_CLOSED",
    });
    expect(resolveBookableSlot(restaurant(), sundayOff, "2026-07-05", "19:00", 2, NOW)).toMatchObject({
      ok: false,
      reason: "closed",
    });
  });

  it("rejects times outside every shift, including those too late to finish", () => {
    for (const time of ["17:30", "21:00", "23:00", "03:00"]) {
      expect(resolveBookableSlot(restaurant(), dinner, "2026-07-03", time, 2, NOW), time).toMatchObject({
        ok: false,
        reason: "outside_shift",
        code: "OUTSIDE_OPENING_HOURS",
      });
    }
    expect(resolveBookableSlot(restaurant(), dinner, "2026-07-03", "20:30", 2, NOW).ok).toBe(true);
  });

  it("rejects times that are inside a shift but off the slot grid", () => {
    expect(resolveBookableSlot(restaurant(), dinner, "2026-07-03", "19:15", 2, NOW)).toMatchObject({
      ok: false,
      reason: "not_aligned",
      code: "OUTSIDE_OPENING_HOURS",
    });
  });

  it("finds the slot in a second shift with another grid", () => {
    const shifts = [shift(4, "18:00", "22:00"), shift(4, "18:15", "22:15")];
    const res = resolveBookableSlot(restaurant(), shifts, "2026-07-03", "18:15", 2, NOW);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.shift.startTime).toBe("18:15");
  });

  it("picks the right one of lunch and dinner", () => {
    const shifts = [...daily("12:00", "15:00"), ...dinner];
    const lunch = resolveBookableSlot(restaurant(), shifts, "2026-07-03", "13:00", 2, NOW);
    expect(lunch.ok && lunch.shift.startTime).toBe("12:00");
    expect(resolveBookableSlot(restaurant(), shifts, "2026-07-03", "16:00", 2, NOW)).toMatchObject({
      ok: false,
      reason: "outside_shift",
    });
  });

  it("rejects slots closer than the minimum lead time", () => {
    const now = utc("2026-07-01T14:30:00"); // 16:30
    expect(resolveBookableSlot(restaurant(), dinner, "2026-07-01", "18:00", 2, now)).toMatchObject({
      ok: false,
      reason: "too_soon",
      code: "TOO_SOON",
      params: { hours: 2 },
    });
    expect(resolveBookableSlot(restaurant(), dinner, "2026-07-01", "18:30", 2, now).ok).toBe(true);
  });

  it("answers 403 when the restaurant does not take bookings, before looking at anything else", () => {
    const closed = [
      resolveBookableSlot(restaurant({ bookingPageActive: false }), dinner, "2020-01-01", "03:00", 99, NOW),
      resolveBookableSlot(restaurant(), dinner, "2020-01-01", "03:00", 99, NOW, undefined, { open: false }),
    ];
    for (const res of closed) {
      expect(res).toMatchObject({ ok: false, status: 403, code: "BOOKING_DISABLED" });
    }
    expect(
      resolveBookableSlot(restaurant(), dinner, "2026-07-03", "19:00", 2, NOW, undefined, { open: true }).ok,
    ).toBe(true);
  });

  it("accepts a late slot of a shift that runs past midnight", () => {
    const late = daily("18:00", "25:30");
    expect(resolveBookableSlot(restaurant(), late, "2026-07-03", "23:30", 2, NOW)).toMatchObject({
      ok: true,
      interval: { start: 1410, end: 1515 },
    });
  });

  it("never accepts a start time of 24:00 or later", () => {
    const late = daily("18:00", "27:00");
    for (const time of ["24:00", "25:00"]) {
      expect(resolveBookableSlot(restaurant(), late, "2026-07-03", time, 2, NOW), time).toMatchObject({
        ok: false,
        reason: "outside_shift",
      });
    }
  });

  it("always gives a rejection a message, a status and a code", () => {
    const res = resolveBookableSlot(restaurant(), [], "2026-07-03", "19:00", 2, NOW);
    expect(res).toMatchObject({ ok: false, reason: "closed", status: 400 });
    if (!res.ok) expect(res.message.length).toBeGreaterThan(10);
  });
});

// ─── Tables ─────────────────────────────────────────────────────────

describe("filterOnlineBookableTables", () => {
  const areas: AreaLike[] = [
    { id: "inside", isActive: true, isOnlineBookable: true },
    { id: "closed", isActive: false, isOnlineBookable: true },
    { id: "phone-only", isActive: true, isOnlineBookable: false },
  ];

  it("keeps tables that fit the party, smallest first", () => {
    const tables = [table("six", 4, 6), table("four", 2, 4), table("two", 1, 2), table("four-b", 3, 4)];
    expect(filterOnlineBookableTables(tables, [], 4).map((t) => t.id)).toEqual(["four", "four-b", "six"]);
    expect(filterOnlineBookableTables(tables, [], 1).map((t) => t.id)).toEqual(["two"]);
    expect(filterOnlineBookableTables(tables, [], 7)).toEqual([]);
  });

  it("drops tables in maintenance and tables not offered online", () => {
    const tables = [
      table("ok", 1, 4),
      table("broken", 1, 4, { status: "maintenance" }),
      table("offline", 1, 4, { isOnlineBookable: false }),
      table("occupied", 1, 4, { status: "occupied" }),
    ];
    expect(filterOnlineBookableTables(tables, [], 2).map((t) => t.id)).toEqual(["ok", "occupied"]);
  });

  it("drops tables in an inactive, phone-only or deleted area", () => {
    const tables = [
      table("a", 1, 4, { areaId: "inside" }),
      table("b", 1, 4, { areaId: "closed" }),
      table("c", 1, 4, { areaId: "phone-only" }),
      table("d", 1, 4, { areaId: "gone" }),
      table("e", 1, 4),
    ];
    expect(filterOnlineBookableTables(tables, areas, 2).map((t) => t.id)).toEqual(["a", "e"]);
  });

  it("ignores area ids when the restaurant has no areas", () => {
    expect(filterOnlineBookableTables([table("a", 1, 4, { areaId: "x" })], [], 2)).toHaveLength(1);
  });
});

// ─── Reservations ───────────────────────────────────────────────────

describe("reservation conflicts", () => {
  it("occupy the table for duration plus buffer", () => {
    expect(reservationInterval(reservation("t1", "19:00:00", 90), 15)).toEqual({ start: 1140, end: 1245 });
    expect(reservationInterval(reservation("t1", "23:30", 120), 0)).toEqual({ start: 1410, end: 1530 });
  });

  it("know the main table and combined tables", () => {
    const res = reservation("t1", "19:00", 90, { combinedTableIds: ["t2", "t3"] });
    expect(reservationUsesTable(res, "t1")).toBe(true);
    expect(reservationUsesTable(res, "t3")).toBe(true);
    expect(reservationUsesTable(res, "t4")).toBe(false);
    expect(reservationUsesTable(reservation(null, "19:00", 90, { combinedTableIds: null }), "t1")).toBe(false);
  });

  it("allow back-to-back bookings without buffer and block them with one", () => {
    const existing = [reservation("t1", "19:00", 90)];
    const after = { start: 1230, end: 1320 };
    expect(tableHasConflict("t1", after, existing, 0)).toBe(false);
    expect(tableHasConflict("t1", after, existing, 15)).toBe(true);
    expect(tableHasConflict("t2", after, existing, 15)).toBe(false);
  });

  it("skip the reservation that is being edited", () => {
    const existing = [reservation("t1", "19:00", 90, { id: "r1" }), reservation("t1", "21:00", 90, { id: "r2" })];
    const slot = { start: 1140, end: 1230 };
    expect(conflictingReservation("t1", slot, existing, 0)?.id).toBe("r1");
    expect(conflictingReservation("t1", slot, existing, 0, "r1")).toBeNull();
    expect(conflictingReservation("t1", { start: 1200, end: 1290 }, existing, 0, "r1")?.id).toBe("r2");
  });

  it("see a booking that runs past midnight", () => {
    const existing = [reservation("t1", "23:30", 120)];
    expect(tableHasConflict("t1", { start: 1440, end: 1500 }, existing, 0)).toBe(true);
    expect(tableHasConflict("t1", { start: 1530, end: 1600 }, existing, 0)).toBe(false);
  });
});

// TT-012: a reservation is stored under one date and can hold its table on
// the next. The day before and the day after take part in every check.
describe("reservations of the neighbouring days", () => {
  const stored = (date: string, time: string, durationMinutes = 120) => ({
    date,
    ...reservation("t1", time, durationMinutes),
  });

  it("names the day before, the day and the day after, also across a month", () => {
    expect(adjacentDates("2026-07-03")).toEqual(["2026-07-02", "2026-07-03", "2026-07-04"]);
    expect(adjacentDates("2026-03-01")).toEqual(["2026-02-28", "2026-03-01", "2026-03-02"]);
    expect(adjacentDates("2026-12-31")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01"]);
  });

  it("sees a visit of a whole day that began late two days before", () => {
    const rows = [stored("2026-07-01", "23:30", 24 * 60)];
    // Until 23:30 on the 2nd, and 60 minutes to turn the table.
    expect(tableHasConflict("t1", { start: 0, end: 90 }, relativeToDate(rows, "2026-07-03"), 60)).toBe(true);
  });

  it("gives each row its distance in days and drops rows further away", () => {
    const rows = [
      stored("2026-07-02", "23:30"),
      stored("2026-07-03", "19:00"),
      stored("2026-07-04", "00:30"),
      stored("2026-07-06", "00:30"),
      stored("2026-06-30", "23:30"),
    ];
    expect(relativeToDate(rows, "2026-07-03").map((r) => r.dayOffset)).toEqual([-1, 0, 1]);
  });

  it("puts the evening before in front of midnight and the next morning after it", () => {
    const [evening, morning] = relativeToDate(
      [stored("2026-07-02", "23:30"), stored("2026-07-04", "00:30")],
      "2026-07-03",
    );
    expect(reservationInterval(evening, 0)).toEqual({ start: -30, end: 90 });
    expect(reservationInterval(morning, 15)).toEqual({ start: 1470, end: 1605 });
  });

  it("keeps the table of a party that sat down at 23:30 the evening before", () => {
    const existing = relativeToDate([stored("2026-07-02", "23:30")], "2026-07-03");
    // 00:30 on the 3rd: the party sits until 01:30.
    expect(tableHasConflict("t1", { start: 30, end: 150 }, existing, 0)).toBe(true);
    expect(tableHasConflict("t1", { start: 90, end: 210 }, existing, 0)).toBe(false);
    // With 15 minutes to turn the table, 01:30 is still too early.
    expect(tableHasConflict("t1", { start: 90, end: 210 }, existing, 15)).toBe(true);
    expect(tableHasConflict("t2", { start: 30, end: 150 }, existing, 0)).toBe(false);
  });

  it("does not seat a late party into a booking of the next morning", () => {
    const existing = relativeToDate([stored("2026-07-04", "00:30")], "2026-07-03");
    // 23:30 on the 3rd for two hours runs until 01:30 on the 4th.
    expect(tableHasConflict("t1", { start: 1410, end: 1530 }, existing, 0)).toBe(true);
    // 22:00 for two hours ends at midnight, before the morning booking.
    expect(tableHasConflict("t1", { start: 1320, end: 1440 }, existing, 0)).toBe(false);
  });

  it("is seen by the slots of the day", () => {
    const slots = computeDaySlots({
      restaurant: restaurant({ minAdvanceHours: 0, bufferMinutes: 0, defaultTurnoverMinutes: 120 }),
      dayShifts: [shift(4, "00:00", "03:00")],
      date: "2026-07-03",
      partySize: 2,
      tables: [table("t1", 1, 4)],
      reservations: relativeToDate([stored("2026-07-02", "23:30")], "2026-07-03"),
      eventBlocks: [],
      now: NOW,
    });
    expect(slots.map((s) => `${s.time} ${s.available}`)).toEqual([
      "00:00 false",
      "00:30 false",
      "01:00 false",
    ]);
  });

  it("treats rows without an offset as the same day, as before", () => {
    expect(reservationInterval(reservation("t1", "19:00", 90), 0)).toEqual({ start: 1140, end: 1230 });
  });
});

// ─── Event blocks ───────────────────────────────────────────────────

describe("eventBlocksForDate", () => {
  const event = (startsAt: string, endsAt: string, extra: Partial<BlockingEventLike> = {}): BlockingEventLike => ({
    startsAt: utc(startsAt),
    endsAt: utc(endsAt),
    blockWholeHouse: false,
    blockedTableIds: null,
    ...extra,
  });

  it("converts an evening event into minutes of that day", () => {
    const [block] = eventBlocksForDate(
      [event("2026-07-03T17:00:00", "2026-07-03T21:00:00", { blockedTableIds: ["t1", "t2"] })],
      "2026-07-03",
    );
    expect(block).toMatchObject({ start: 1140, end: 1380, wholeHouse: false });
    expect([...block.tableIds]).toEqual(["t1", "t2"]);
  });

  it("keeps an event early next morning, so it blocks late slots of the evening", () => {
    const blocks = eventBlocksForDate(
      [event("2026-07-03T22:30:00", "2026-07-04T00:00:00", { blockWholeHouse: true })],
      "2026-07-03",
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ start: 1470, end: 1560 });
    expect(wholeHouseBlocked(blocks, { start: 1410, end: 1515 })).toBe(true);
    expect(wholeHouseBlocked(blocks, { start: 1200, end: 1305 })).toBe(false);
  });

  it("clamps an event that started the evening before", () => {
    const [block] = eventBlocksForDate([event("2026-07-02T20:00:00", "2026-07-02T23:00:00")], "2026-07-03");
    expect(block).toMatchObject({ start: 0, end: 60 });
  });

  it("drops events that ended before the day or start more than a day after it", () => {
    expect(eventBlocksForDate([event("2026-07-02T10:00:00", "2026-07-02T22:00:00")], "2026-07-03")).toEqual([]);
    expect(eventBlocksForDate([event("2026-07-04T22:00:00", "2026-07-05T02:00:00")], "2026-07-03")).toEqual([]);
  });

  it("uses wall-clock minutes on the day clocks go forward", () => {
    // 18:00-22:00 CEST on 29 March.
    const [block] = eventBlocksForDate([event("2026-03-29T16:00:00", "2026-03-29T20:00:00")], "2026-03-29");
    expect(block).toMatchObject({ start: 1080, end: 1320 });
  });

  it("reports blocked tables per slot", () => {
    const blocks = eventBlocksForDate(
      [
        event("2026-07-03T17:00:00", "2026-07-03T19:00:00", { blockedTableIds: ["t1"] }),
        event("2026-07-03T18:00:00", "2026-07-03T21:00:00", { blockedTableIds: ["t2"] }),
      ],
      "2026-07-03",
    );
    const early = { start: 1140, end: 1200 }; // 19:00-20:00
    const both = { start: 1200, end: 1260 }; // 20:00-21:00
    const late = { start: 1380, end: 1440 }; // 23:00-24:00
    expect([...blockedTableIdsForSlot(blocks, early)]).toEqual(["t1"]);
    expect([...blockedTableIdsForSlot(blocks, both)].sort()).toEqual(["t1", "t2"]);
    expect(blockedTableIdsForSlot(blocks, late).size).toBe(0);
    expect(tableBlockedByEvent(blocks, "t2", early)).toBe(false);
    expect(tableBlockedByEvent(blocks, "t2", both)).toBe(true);
    expect(wholeHouseBlocked(blocks, both)).toBe(false);
  });
});

// ─── Assignment ─────────────────────────────────────────────────────

describe("findFreeTable", () => {
  const tables = [table("small", 1, 2), table("large", 2, 4)];
  const slot = { start: 1140, end: 1245 };

  it("returns the first free table in the order given", () => {
    expect(findFreeTable(tables, slot, [], [], 15)?.id).toBe("small");
    expect(findFreeTable(tables, slot, [reservation("small", "19:30")], [], 15)?.id).toBe("large");
    expect(findFreeTable(tables, slot, [reservation("small", "19:30"), reservation("large", "18:00")], [], 15)).toBeNull();
  });

  it("skips tables blocked by an event and gives up when the whole house is blocked", () => {
    const tableBlock = { start: 1080, end: 1320, wholeHouse: false, tableIds: new Set(["small"]) };
    const houseBlock = { start: 1080, end: 1320, wholeHouse: true, tableIds: new Set<string>() };
    expect(findFreeTable(tables, slot, [], [tableBlock], 15)?.id).toBe("large");
    expect(findFreeTable(tables, slot, [], [houseBlock], 15)).toBeNull();
  });

  it("ignores the reservation that is being moved", () => {
    const existing = [reservation("small", "19:00", 90, { id: "r1" }), reservation("large", "19:00", 90, { id: "r2" })];
    expect(findFreeTable(tables, slot, existing, [], 15)).toBeNull();
    expect(findFreeTable(tables, slot, existing, [], 15, "r2")?.id).toBe("large");
  });
});

describe("findFreeTables", () => {
  const pair = (id: string, partner: string) => ({
    ...table(id, 1, 2),
    combinableWith: [partner],
    combiSeatsLost: {},
  });
  const large = { ...table("large", 2, 8), combinableWith: [], combiSeatsLost: {} };
  const slot = { start: 1140, end: 1230 };
  const pick = (tables: Parameters<typeof onlineTableOptions>[0], taken: ReservationLike[] = []) =>
    findFreeTables(onlineTableOptions(tables, [])(4), slot, taken, [], 0)?.map((t) => t.id) ?? null;

  it("takes a single table before joined ones, and joins only tables that are free and online", () => {
    const a = pair("a", "b");
    const b = pair("b", "a");
    expect(pick([a, b, large])).toEqual(["large"]);
    expect(pick([a, b, large], [reservation("large", "19:00")])).toEqual(["a", "b"]);
    expect(pick([a, b], [reservation("b", "19:00")])).toBeNull();
    expect(pick([a, { ...b, isOnlineBookable: false }])).toBeNull();
  });
});

describe("computeDaySlots", () => {
  const base = {
    restaurant: restaurant(),
    dayShifts: [shift(4, "17:00", "23:00")],
    date: "2026-07-03",
    partySize: 2,
    tables: [table("t1", 1, 2)],
    reservations: [] as ReservationLike[],
    eventBlocks: [],
    now: NOW,
  };

  it("lists every slot of the day as available when nothing is booked", () => {
    const slots = computeDaySlots(base);
    expect(slots.map((s) => s.time)).toEqual([
      "17:00", "17:30", "18:00", "18:30", "19:00", "19:30", "20:00", "20:30", "21:00", "21:30",
    ]);
    expect(slots.every((s) => s.available)).toBe(true);
  });

  it("marks the slots around an existing booking as taken, buffer included", () => {
    // 19:00-20:30 plus 15 minutes buffer on the only table.
    const slots = computeDaySlots({ ...base, reservations: [reservation("t1", "19:00:00", 90)] });
    const free = slots.filter((s) => s.available).map((s) => s.time);
    expect(free).toEqual(["17:00", "21:00", "21:30"]);
  });

  it("keeps slots available while another fitting table is free", () => {
    const slots = computeDaySlots({
      ...base,
      tables: [table("t1", 1, 2), table("t2", 2, 4)],
      reservations: [reservation("t1", "19:00:00", 90)],
    });
    expect(slots.every((s) => s.available)).toBe(true);
  });

  it("offers no slot as available without a table", () => {
    const slots = computeDaySlots({ ...base, tables: [] });
    expect(slots).toHaveLength(10);
    expect(slots.some((s) => s.available)).toBe(false);
  });

  it("leaves out slots inside the minimum lead time", () => {
    const now = utc("2026-07-03T15:10:00"); // 17:10, two hours lead time
    const slots = computeDaySlots({ ...base, now });
    expect(slots[0].time).toBe("19:30");
  });

  it("takes whole-house events into account", () => {
    const block = { start: 1200, end: 1320, wholeHouse: true, tableIds: new Set<string>() }; // 20:00-22:00
    const free = computeDaySlots({ ...base, eventBlocks: [block] })
      .filter((s) => s.available)
      .map((s) => s.time);
    expect(free).toEqual(["17:00", "17:30", "18:00"]);
  });

  it("merges overlapping shifts without duplicates, in time order", () => {
    const slots = computeDaySlots({
      ...base,
      dayShifts: [shift(4, "18:00", "21:00"), shift(4, "17:00", "20:00")],
    });
    const times = slots.map((s) => s.time);
    expect(times).toEqual([...new Set(times)].sort());
    expect(times[0]).toBe("17:00");
    expect(times[times.length - 1]).toBe("19:30");
  });

  it("agrees with resolveBookableSlot about which times exist", () => {
    const shifts = [shift(4, "17:00", "23:00")];
    const offered = new Set(computeDaySlots(base).map((s) => s.time));
    for (let m = 16 * 60; m < MINUTES_PER_DAY; m += 15) {
      const time = minutesToTime(m);
      const ok = resolveBookableSlot(restaurant(), shifts, "2026-07-03", time, 2, NOW).ok;
      expect(ok, time).toBe(offered.has(time));
    }
  });
});

// ─── Resources ──────────────────────────────────────────────────────

describe("resource conflicts", () => {
  const range = (start: string, end: string) => ({
    startsAt: utc(`2026-07-03T${start}:00`),
    endsAt: utc(`2026-07-03T${end}:00`),
  });

  it("bufferedOverlap extends each end by its own buffer", () => {
    expect(bufferedOverlap(0, 60, 60, 120, 0, 0)).toBe(false);
    expect(bufferedOverlap(0, 60, 60, 120, 15, 0)).toBe(true);
    expect(bufferedOverlap(60, 120, 0, 60, 0, 15)).toBe(true);
    expect(bufferedOverlap(75, 120, 0, 60, 0, 15)).toBe(false);
  });

  it("keeps the buffer free after either booking", () => {
    const existing = range("10:00", "11:00");
    expect(resourceBookingConflicts(existing, range("11:00", "12:00"), 0)).toBe(false);
    expect(resourceBookingConflicts(existing, range("11:00", "12:00"), 15)).toBe(true);
    expect(resourceBookingConflicts(existing, range("11:15", "12:00"), 15)).toBe(false);
    expect(resourceBookingConflicts(existing, range("09:00", "10:00"), 15)).toBe(true);
    expect(resourceBookingConflicts(existing, range("08:45", "09:45"), 15)).toBe(false);
    expect(resourceBookingConflicts(existing, range("10:15", "10:45"), 0)).toBe(true);
  });

  it("only keeps the candidate's buffer clear of a block", () => {
    const block = range("12:00", "13:00");
    expect(resourceBlockConflicts(block, range("11:00", "12:00"), 15)).toBe(true);
    expect(resourceBlockConflicts(block, range("11:00", "11:45"), 15)).toBe(false);
    expect(resourceBlockConflicts(block, range("13:00", "14:00"), 15)).toBe(false);
    expect(resourceBlockConflicts(block, range("12:30", "13:30"), 0)).toBe(true);
  });

  it("counts conflicting bookings for resources with several units", () => {
    const existing = [range("10:00", "11:00"), range("10:30", "11:30"), range("14:00", "15:00")];
    expect(unitsInUse(existing, range("10:45", "11:15"), 0)).toBe(2);
    expect(unitsInUse(existing, range("12:00", "13:00"), 0)).toBe(0);
    expect(unitsInUse([], range("12:00", "13:00"), 30)).toBe(0);
  });

  it("counts what runs at the same time, not everything the candidate touches", () => {
    const inARow = [range("10:00", "11:00"), range("11:00", "12:00")];
    expect(unitsInUse(inARow, range("10:00", "12:00"), 0)).toBe(1);
    // With a buffer the first is still being cleared when the second starts.
    expect(unitsInUse(inARow, range("10:00", "12:00"), 15)).toBe(2);
    // Both began before the candidate does.
    expect(unitsInUse([range("09:00", "11:00"), range("09:30", "10:30")], range("10:00", "12:00"), 0)).toBe(2);
  });
});

describe("checkResourceAdvance", () => {
  const resource = { minAdvanceHours: 2, maxAdvanceDays: 30 };

  it("checks lead time and horizon against the current time", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    expect(checkResourceAdvance(resource, utc("2026-07-01T12:00:00"), NOW)).toBeNull();
    expect(checkResourceAdvance(resource, utc("2026-07-01T09:59:00"), NOW)).toBe("too_soon");
    expect(checkResourceAdvance(resource, utc("2026-07-01T10:00:00"), NOW)).toBeNull();
    expect(checkResourceAdvance(resource, utc("2026-06-30T12:00:00"), NOW)).toBe("date_past");
    expect(checkResourceAdvance(resource, utc("2026-07-31T12:00:00"), NOW)).toBeNull();
    expect(checkResourceAdvance(resource, utc("2026-08-01T12:00:00"), NOW)).toBe("too_far_ahead");
  });

  it("uses the Berlin date for the horizon", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    // 23:30 UTC on 31 July is already 1 August in Berlin.
    expect(checkResourceAdvance(resource, utc("2026-07-31T23:30:00"), NOW)).toBe("too_far_ahead");
    expect(checkResourceAdvance(resource, utc("2026-07-31T21:30:00"), NOW)).toBeNull();
  });

  // TT-005: `today` used to come from the system clock while the lead time
  // came from `now`, so the two halves of the check could disagree.
  it("derives 'today' from the now argument", () => {
    vi.useFakeTimers();
    vi.setSystemTime(utc("2030-01-01T00:00:00"));
    expect(checkResourceAdvance(resource, utc("2026-07-01T12:00:00"), NOW)).toBeNull();
  });
});

describe("resource opening windows", () => {
  it("merges windows that overlap or touch", () => {
    expect(
      mergeResourceWindows([
        { startMin: 900, endMin: 1200 },
        { startMin: 600, endMin: 720 },
        { startMin: 720, endMin: 840 },
      ]),
    ).toEqual([
      { startMin: 600, endMin: 840 },
      { startMin: 900, endMin: 1200 },
    ]);
    expect(mergeResourceWindows([])).toEqual([]);
  });

  it("offers the starts on the grid that end inside a window", () => {
    const windows = [{ startMin: 660, endMin: 840 }];
    expect(resourceStartMinutes(windows, 60, 30)).toEqual([660, 690, 720, 750, 780]);
    expect(resourceStartMinutes(windows, 180, 30)).toEqual([660]);
    expect(resourceStartMinutes(windows, 240, 30)).toEqual([]);
    expect(resourceStartMinutes([], 60, 30)).toEqual([]);
  });

  it("never starts at 24:00 or later and never off the grid", () => {
    const late = [{ startMin: 1320, endMin: 1560 }];
    expect(resourceStartMinutes(late, 60, 60)).toEqual([1320, 1380]);
    expect(resourceStartMinutes([{ startMin: 660, endMin: 840 }], 60, 30)).not.toContain(667);
  });

  // AR-09: the booking page asks for the starts after midnight as well.
  it("offers the starts after midnight of a window that runs into the next day, when asked", () => {
    const late = [{ startMin: 1320, endMin: 1560 }]; // 22:00 to 02:00
    expect(resourceStartMinutes(late, 60, 60, true)).toEqual([1320, 1380, 1440, 1500]);
    expect(resourceStartMinutes(late, 60, 30, true)).toContain(1470);
    // Still ending inside the window, and nothing new for a window that ends before midnight.
    expect(resourceStartMinutes(late, 120, 60, true)).toEqual([1320, 1380, 1440]);
    expect(resourceStartMinutes([{ startMin: 660, endMin: 840 }], 60, 30, true)).toEqual([660, 690, 720, 750, 780]);
  });
});

// G-10: a party above the request threshold can be larger than every table.
describe("requests of large parties", () => {
  const tables = [table("t1", 1, 4), table("t2", 1, 4), table("t3", 2, 4)];
  const slot = { start: 1080, end: 1200 };

  it("lists every online table whatever its size", () => {
    const all = [
      ...tables,
      table("phone", 1, 4, { isOnlineBookable: false }),
      table("broken", 1, 4, { status: "maintenance" }),
    ];
    expect(filterOnlineTables(all, []).map((t) => t.id)).toEqual(["t1", "t2", "t3"]);
    expect(filterOnlineBookableTables(all, [], 9)).toEqual([]);
  });

  it("counts the seats of the tables that are free for the slot", () => {
    expect(freeOnlineSeats(tables, slot, [], [], 0)).toBe(12);
    expect(freeOnlineSeats(tables, slot, [reservation("t1", "18:00", 120)], [], 0)).toBe(8);
    expect(freeOnlineSeats(tables, slot, [reservation("t1", "20:00", 120)], [], 0)).toBe(12);
  });

  it("counts parties that were taken without a table", () => {
    const waiting = reservation(null, "18:00", 120, { partySize: 9 });
    expect(freeOnlineSeats(tables, slot, [waiting], [], 0)).toBe(3);
    expect(freeOnlineSeats(tables, slot, [waiting, { ...waiting }], [], 0)).toBe(0);
  });

  it("offers nothing while the whole house is blocked", () => {
    const block = { start: 1000, end: 1300, wholeHouse: true, tableIds: new Set<string>() };
    expect(freeOnlineSeats(tables, slot, [], [block], 0)).toBe(0);
  });

  it("leaves out tables the caller says are taken right now", () => {
    expect(freeOnlineSeats(tables, slot, [], [], 0, (t) => t.id === "t2")).toBe(8);
    expect(findFreeTable(tables, slot, [], [], 0, null, (t) => t.id === "t1")?.id).toBe("t2");
  });

  it("offers a slot to a request when no single table fits but the seats are there", () => {
    const args = {
      restaurant: restaurant({ minAdvanceHours: 0, maxPartySize: 12, requestModeAbovePartySize: 4 }),
      dayShifts: [shift(4, "18:00", "20:00")],
      date: "2026-07-03",
      partySize: 9,
      tables: filterOnlineBookableTables(tables, [], 9),
      reservations: [],
      eventBlocks: [],
      now: NOW,
    };
    expect(computeDaySlots(args).every((s) => !s.available)).toBe(true);
    expect(computeDaySlots({ ...args, requestTables: tables }).every((s) => s.available)).toBe(true);
    expect(
      computeDaySlots({ ...args, partySize: 13, requestTables: tables }).every((s) => !s.available),
    ).toBe(true);
  });
});

describe("a restaurant that is not set up yet", () => {
  it("is not live and takes no bookings", () => {
    expect(restaurantIsLive({ status: "setup" })).toBe(false);
    expect(restaurantIsLive({ status: "active" })).toBe(true);
    expect(restaurantIsLive({})).toBe(true);
    expect(restaurantAcceptsBookings({ bookingPageActive: true, status: "setup" })).toBe("booking_closed");
    expect(restaurantAcceptsBookings({ bookingPageActive: true, status: "trial" })).toBeNull();
  });
});

describe("BookingConflictError", () => {
  it("defaults to 409 SLOT_NOT_AVAILABLE", () => {
    const err = new BookingConflictError("Tisch ist belegt");
    expect(err).toBeInstanceOf(Error);
    expect(err).toMatchObject({ name: "BookingConflictError", status: 409, code: "SLOT_NOT_AVAILABLE" });
  });

  it("builds a localised message from a code", () => {
    const de = BookingConflictError.code("NO_TABLES_AVAILABLE", "de");
    const en = BookingConflictError.code("NO_TABLES_AVAILABLE", "en");
    expect(de.code).toBe("NO_TABLES_AVAILABLE");
    expect(de.status).toBe(409);
    expect(de.message.length).toBeGreaterThan(5);
    expect(en.message).not.toBe(de.message);
  });
});
