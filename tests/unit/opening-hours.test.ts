import { describe, expect, it } from "vitest";
import {
  checkPartySize,
  computeDaySlots,
  guestsArriving,
  hoursOfDay,
  offeredResourceStarts,
  resolveBookableSlot,
  sameDayBookingClosed,
  startLimitAt,
  type Opening,
  type RestaurantBookingConfig,
} from "@/lib/availability";
import { bookingErrorMessage } from "@/lib/booking-errors";
import { overruledDays, shiftsOn } from "@/lib/calendar-closures";
import { stateOfPostcode, stateOfRestaurant } from "@/lib/federal-state";
import { easterSunday, holidayOn, holidaysOfYear } from "@/lib/holidays";
import { entryWarnings } from "@/lib/staff-entry-warnings";

// All days lie in 2027 and are read against a fixed clock, so nothing here
// depends on when the tests run.

const restaurant = (overrides: Partial<RestaurantBookingConfig> = {}): RestaurantBookingConfig => ({
  minAdvanceHours: 0,
  maxAdvanceDays: 400,
  slotIntervalMinutes: 30,
  defaultTurnoverMinutes: 90,
  turnoverByPartySize: {},
  bufferMinutes: 0,
  minPartySize: 1,
  maxPartySize: 8,
  sameDayCutoff: null,
  requestModeAbovePartySize: null,
  bookingPageActive: true,
  ...overrides,
});

const week = Array.from({ length: 7 }, (_, dayOfWeek) => ({
  dayOfWeek,
  startTime: "18:00:00",
  endTime: "22:00",
  isActive: true,
}));

const opening = (specialDays: Opening["specialDays"], state: Opening["state"] = "BY"): Opening => ({
  shifts: week,
  specialDays,
  state,
});

const table = { id: "t", minCapacity: 1, maxCapacity: 8, isOnlineBookable: true, status: "free" as const, areaId: null };
const tables = Array.from({ length: 6 }, (_, i) => ({ ...table, id: `t${i}` }));

function times(o: Opening, date: string, config = restaurant(), extra: Partial<Parameters<typeof computeDaySlots>[0]> = {}) {
  return computeDaySlots({
    restaurant: config,
    dayShifts: hoursOfDay(o, date).shifts,
    date,
    partySize: 2,
    tables,
    reservations: [],
    eventBlocks: [],
    now: new Date("2027-01-02T08:00:00Z"),
    ...extra,
  })
    .filter((s) => s.available)
    .map((s) => s.time);
}

describe("hours of a single date", () => {
  const noon = [{ startTime: "11:00", endTime: "14:00" }];

  // 2027-12-24 is winter time, 2027-07-14 summer time.
  it.each(["2027-12-24", "2027-07-14"])("replaces the weekday's hours on %s, last stay inside the hours", (date) => {
    const o = opening([{ startDate: date, endDate: date, hours: noon }]);
    const config = restaurant({ maxAdvanceDays: 700 });
    expect(times(o, date, config)).toEqual(["11:00", "11:30", "12:00", "12:30"]);
    for (const time of ["11:00", "12:30", "13:00", "18:00"]) {
      const now = new Date("2027-01-02T08:00:00Z");
      const ok = resolveBookableSlot(config, hoursOfDay(o, date).shifts, date, time, 2, now).ok;
      expect(ok, time).toBe(time < "13:00");
    }
  });

  it("runs past midnight without touching the next day", () => {
    const o = opening([{ startDate: "2027-12-31", endDate: "2027-12-31", hours: [{ startTime: "22:00", endTime: "26:00" }] }]);
    expect(times(o, "2027-12-31")).toEqual(["22:00", "22:30", "23:00", "23:30"]);
    expect(hoursOfDay(o, "2028-01-01").exception).toBeNull();
    expect(hoursOfDay(o, "2028-01-01").shifts).toHaveLength(1);
  });

  it("lets the shorter of two entries decide, and closed of two equal ones", () => {
    const holiday = { startDate: "2027-12-20", endDate: "2028-01-06", hours: null };
    const eve = { startDate: "2027-12-31", endDate: "2027-12-31", hours: noon };
    const o = opening([holiday, eve]);
    expect(hoursOfDay(o, "2027-12-31").exception).toEqual({ kind: "hours", holiday: "new_years_eve" });
    expect(hoursOfDay(o, "2027-12-30").shifts).toEqual([]);
    expect(hoursOfDay(opening([eve, { ...eve, hours: null }]), "2027-12-31").shifts).toEqual([]);
  });

  it("does not depend on the order of the entries or on what is written next to them", () => {
    const first = { id: "b", startDate: "2027-12-23", endDate: "2027-12-25", hours: noon };
    const second = { id: "a", startDate: "2027-12-24", endDate: "2027-12-26", hours: [{ startTime: "17:00", endTime: "21:00" }], note: "Weihnachten" };
    const twin = { ...first, id: "a", hours: [{ startTime: "09:00", endTime: "10:00" }] };
    const start = (specialDays: Opening["specialDays"]) => hoursOfDay(opening(specialDays), "2027-12-24").shifts[0].startTime;
    expect([start([first, second]), start([second, first])]).toEqual(["11:00", "11:00"]);
    expect([start([first, twin]), start([twin, first])]).toEqual(["09:00", "09:00"]);
    expect(overruledDays([first, second], second)).toEqual([{ startDate: "2027-12-24", endDate: "2027-12-25", by: first }]);
    expect(overruledDays([first, second], first)).toEqual([]);
  });

  it("gives the calendars the same hours", () => {
    const rows = week.map((s) => ({ ...s, name: "Abend" }));
    const special = [{ startDate: "2027-12-24", endDate: "2027-12-24", hours: noon }];
    expect(shiftsOn(rows, special, "2027-12-24").map((s) => s.startTime)).toEqual(["11:00"]);
    expect(shiftsOn(rows, special, "2027-12-23").map((s) => s.startTime)).toEqual(["18:00:00"]);
  });
});

describe("limits for online booking", () => {
  // The same wall time in summer (UTC+2) and winter (UTC+1).
  it.each([
    ["2027-07-14", "2027-07-14T14:59:00Z", "2027-07-14T15:00:00Z"],
    ["2027-12-14", "2027-12-14T15:59:00Z", "2027-12-14T16:00:00Z"],
  ])("ends booking for %s at 17:00 of that day only", (date, before, after) => {
    const config = restaurant({ sameDayCutoff: "17:00" });
    expect(sameDayBookingClosed(config, date, new Date(before))).toBe(false);
    expect(sameDayBookingClosed(config, date, new Date(after))).toBe(true);
    expect(times(opening([]), date, config, { now: new Date(after) })).toEqual([]);
    expect(resolveBookableSlot(config, hoursOfDay(opening([]), date).shifts, date, "19:00", 2, new Date(after))).toMatchObject({
      ok: false,
      code: "SAME_DAY_CLOSED",
      params: { time: "17:00" },
    });
    const next = `${date.slice(0, 8)}15`;
    expect(times(opening([]), next, config, { now: new Date(after) })).not.toEqual([]);
  });

  it("opens the new day at midnight", () => {
    const config = restaurant({ sameDayCutoff: "17:00" });
    expect(sameDayBookingClosed(config, "2027-07-15", new Date("2027-07-14T22:05:00Z"))).toBe(false);
  });

  it("stays closed when the clocks go back over the set time", () => {
    // 31 October 2027: 02:00 to 03:00 comes twice, from 00:00Z and from 01:00Z.
    const config = restaurant({ sameDayCutoff: "02:30" });
    const closed = Array.from({ length: 13 }, (_, i) =>
      sameDayBookingClosed(config, "2027-10-31", new Date(Date.UTC(2027, 9, 31, 0, i * 10))),
    );
    expect(closed).toEqual([...closed].sort((a, b) => Number(a) - Number(b)));
    expect(closed.at(-1)).toBe(true);
  });

  it("refuses a party below the smallest size", () => {
    const config = restaurant({ minPartySize: 3 });
    expect(checkPartySize(config, 2)).toBe("party_too_small");
    expect(checkPartySize(config, 3)).toBeNull();
    expect(times(opening([]), "2027-07-14", config)).toEqual([]);
  });

  it("counts the guests who arrive up to the next start time", () => {
    const limited: Opening = { shifts: week.map((s) => ({ ...s, guestsPerStart: 6 })), specialDays: [], state: null };
    const party = (time: string, partySize: number) => ({ tableId: "t0", combinedTableIds: [], time, durationMinutes: 30, partySize });
    const free = (reservations: ReturnType<typeof party>[]) => times(limited, "2027-07-14", restaurant(), { reservations });
    expect(free([party("19:00", 4)])).toContain("19:00");
    expect(free([party("19:00", 4), party("19:10", 1)])).not.toContain("19:00");
    expect(free([party("19:00", 4), party("19:10", 1)])).toContain("19:30");
    expect(startLimitAt(hoursOfDay(limited, "2027-07-14").shifts, 19 * 60 + 10, [party("19:00", 4)], 30)).toEqual({
      time: "19:00",
      limit: 6,
      guests: 4,
    });
  });

  it("does not count the next shift or the next day for the last start time", () => {
    const evening = { dayOfWeek: 2, startTime: "18:00", endTime: "24:00", isActive: true, guestsPerStart: 6 };
    const party = (time: string, dayOffset = 0) => ({ tableId: "t0", combinedTableIds: [], time, durationMinutes: 60, partySize: 5, dayOffset });
    expect(guestsArriving(evening, [party("00:00", 1), party("01:00", 1)], 22 * 60, 240)).toBe(0);
    expect(guestsArriving(evening, [party("23:30")], 22 * 60, 240)).toBe(5);
    expect(guestsArriving({ ...evening, startTime: "11:00", endTime: "15:00" }, [party("15:00")], 14 * 60, 120)).toBe(0);
    // Open past midnight: the guests after midnight belong to this evening.
    expect(guestsArriving({ ...evening, endTime: "26:00" }, [party("00:30", 1)], 22 * 60, 240)).toBe(5);
  });

  it("hints at each limit when staff go over it", () => {
    const warnings = entryWarnings({
      date: "2027-07-14",
      time: "19:00",
      shifts: week,
      limits: { partySize: 2, minPartySize: 3, sameDayCutoff: "17:00", startLimit: { time: "19:00", limit: 20, guests: 19 } },
      now: new Date("2027-07-14T15:30:00Z"),
    });
    expect(warnings).toHaveLength(3);
    expect(warnings.join(" ")).toMatch(/17:00.*3 Personen.*21 Gäste.*20/);
  });
});

describe("public holidays", () => {
  it("follow Easter and the federal state", () => {
    expect([2024, 2025, 2026, 2027, 2038].map(easterSunday)).toEqual([
      "2024-03-31",
      "2025-04-20",
      "2026-04-05",
      "2027-03-28",
      "2038-04-25",
    ]);
    expect(holidayOn("2027-05-27", "BY")).toBe("corpus_christi");
    expect(holidayOn("2027-05-27", "NI")).toBeNull();
    expect(holidayOn("2027-10-31", "NI")).toBe("reformation");
    expect(["2026-11-18", "2027-11-17"].map((d) => holidayOn(d, "SN"))).toEqual(["repentance", "repentance"]);
    expect(holidayOn("2027-12-25", null)).toBe("christmas_day");
    expect(holidayOn("2027-12-25", undefined)).toBeNull();
    // Nine by law everywhere, and the four days restaurants plan like one.
    expect(holidaysOfYear(2027, null)).toHaveLength(13);
  });

  it("take the state from the postal code only where it is certain", () => {
    expect(stateOfPostcode("65185")).toBe("HE");
    expect(stateOfPostcode("31134")).toBe("NI");
    expect(stateOfPostcode("12529")).toBe("BB");
    expect(stateOfRestaurant({ city: "80331 München" })).toBe("BY");
    expect(stateOfRestaurant({ address: "Am Markt 3, 80331 München", federalState: "HE" })).toBe("HE");
    expect(stateOfRestaurant({ city: "Hildesheim" })).toBeNull();
    expect(stateOfRestaurant({ city: "1010 Wien", country: "AT" })).toBeUndefined();
  });

  it("suggest nothing for a postal code two states share, and the right state next to a border", () => {
    // Streets in two states.
    for (const shared of ["07919", "14715", "17337", "19273", "21039", "22113", "22145", "59969", "64754", "65391", "69434", "97896"]) {
      expect(stateOfPostcode(shared), shared).toBeNull();
    }
    const alone = {
      "96515": "TH", "36433": "TH", "37308": "TH", "04600": "TH", "29410": "ST", "38489": "ST", "38820": "ST", "17291": "BB",
      "12529": "BB", "01945": "BB", "04916": "BB", "27568": "HB", "27498": "SH", "22844": "SH", "23923": "MV", "34346": "NI", "37194": "NI",
      "48455": "NI", "49477": "NW", "51598": "RP", "57610": "RP", "65582": "RP", "55246": "HE", "68623": "HE", "63739": "BY",
      "88131": "BY", "89231": "BY", "89073": "BW", "88212": "BW", "97877": "BW", "74743": "BW", "76726": "RP", "66482": "RP",
    };
    for (const [code, state] of Object.entries(alone)) expect(stateOfPostcode(code), code).toBe(state);
  });

  it("give a closed day its name in both languages", () => {
    expect(bookingErrorMessage("RESTAURANT_CLOSED", "de", { holiday: "easter_monday" })).toContain("(Ostermontag)");
    expect(bookingErrorMessage("RESTAURANT_CLOSED", "en", { holiday: "easter_monday" })).toContain("(Easter Monday)");
    expect(bookingErrorMessage("RESTAURANT_CLOSED", "de")).toBe("An diesem Tag ist das Restaurant geschlossen");
  });
});

describe("activities in the nights the clocks change", () => {
  const windows = [{ startMin: 0, endMin: 5 * 60 }];
  const starts = (date: string, duration: number) =>
    offeredResourceStarts(date, windows, duration, 30).map((s) => s.startsAt.toISOString().slice(11, 16));

  it("offers no booking that ends after closing when an hour is missing", () => {
    // 28 March 2027, closing at 05:00 = 03:00Z: three hours fit until 01:00 local time.
    expect(starts("2027-03-28", 180)).toEqual(["23:00", "23:30", "00:00"]);
  });

  it("offers one of the two 02:30 when an hour comes twice", () => {
    const all = starts("2027-10-31", 60);
    expect(all).toContain("01:30");
    expect(all).not.toContain("00:30");
  });
});
