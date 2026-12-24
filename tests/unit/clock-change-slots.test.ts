/** No slot in the hour the clocks skip (A-9). The dates are fixed: `now` is passed in. */
import { describe, expect, it } from "vitest";
import { computeDaySlots, resolveBookableSlot, type RestaurantBookingConfig, type ShiftLike } from "@/lib/availability";

const restaurant: RestaurantBookingConfig = {
  minAdvanceHours: 0,
  maxAdvanceDays: 60,
  slotIntervalMinutes: 30,
  defaultTurnoverMinutes: 60,
  turnoverByPartySize: {},
  bufferMinutes: 0,
  minPartySize: 1,
  sameDayCutoff: null,
  maxPartySize: 8,
  requestModeAbovePartySize: null,
  bookingPageActive: true,
};
const nights: ShiftLike[] = [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
  dayOfWeek,
  startTime: "00:00",
  endTime: "05:00",
  isActive: true,
}));
const table = { id: "t", minCapacity: 1, maxCapacity: 4, isOnlineBookable: true, status: "free" as const, areaId: null };
const now = new Date("2026-03-20T12:00:00Z");

const times = (date: string) =>
  computeDaySlots({
    restaurant,
    dayShifts: [nights[0]],
    date,
    partySize: 2,
    tables: [table],
    reservations: [],
    eventBlocks: [],
    now,
  }).map((s) => s.time);

describe("the night the clocks change", () => {
  it("offers nothing from 02:00 to 03:00 when they go forward, and refuses it", () => {
    expect(times("2026-03-28")).toContain("02:30");
    expect(times("2026-03-29")).toEqual(["00:00", "00:30", "01:00", "01:30", "03:00", "03:30", "04:00"]);
    expect(resolveBookableSlot(restaurant, nights, "2026-03-29", "02:30", 2, now).ok).toBe(false);
    expect(resolveBookableSlot(restaurant, nights, "2026-03-29", "03:00", 2, now).ok).toBe(true);
  });
});
