/**
 * Shared availability / booking-window logic.
 *
 * Every route that decides "is this slot bookable" (public availability,
 * slots, reserve, the admin reservation create/update, the admin table
 * picker) must go through the helpers here so they agree with each other.
 *
 * Conventions
 * ───────────
 * • All times are integer minutes since local midnight of the reservation
 *   date, *unwrapped*: a shift "18:00–26:00" spans minutes 1080..1560, and a
 *   reservation at 23:30 for 120 min occupies 1410..1530. There is no
 *   modulo-24 anywhere in the overlap logic, which is what makes
 *   past-midnight shifts safe.
 * • Slots are never *emitted* at minute >= 1440. A shift that runs past
 *   midnight still only produces start times on the calendar day it belongs
 *   to (see `generateSlotMinutes`). Reservations inside those late slots may
 *   *end* after 1440 and are compared unwrapped, so a 23:30 booking correctly
 *   collides with a 00:30 booking that was stored on the same date.
 * • A reservation is stored under one calendar date but can occupy its table
 *   on the next ones (23:30 for two hours). Conflict checks therefore look at
 *   the reservations of the days around as well: load them
 *   for `datesInReach(date)` and pass them through `relativeToDate`, which
 *   gives each row its `dayOffset`. `reservationInterval` adds that offset,
 *   so yesterday's 23:30 becomes -30..90 and tomorrow's 00:30 1470..1590.
 * • Times are what the clock shows, lengths are what really passes. In the
 *   two nights the clocks change the two differ, so the end of a stay is never
 *   `start + length` but comes from `stayInterval`.
 * • "Today", "day of week" and "minute of day" always come from lib/dates.ts
 *   (restaurant timezone), never from the process-local Date API.
 */

import { sql, type SQL } from "drizzle-orm";
import type { areas, reservations, restaurants, tables } from "@/lib/db/schema";
import { getShiftsForDate, sameDayBookingClosed, type DayHours, type ShiftLike } from "@/lib/opening-hours";
import {
  addDaysStr,
  dateStrInTz,
  endOnClock,
  minuteOfDayInTz,
  skippedMinutes,
  zonedDateTime,
} from "@/lib/dates";
import { BOOKING_RULE_BOUNDS, MAX_VISIT_MINUTES } from "@/lib/booking-fields";
import { fittingCombinations, tableCombinations, type CombinableTable, type TableCombination } from "@/lib/table-combinations";
import {
  bookingErrorMessage,
  type BookingErrorCode,
  type BookingErrorParams,
} from "@/lib/booking-errors";

export const MINUTES_PER_DAY = 24 * 60;

// ─── Minute arithmetic ──────────────────────────────────────────────

export interface MinuteInterval {
  /** inclusive start, minutes since local midnight of the booking date */
  start: number;
  /** exclusive end, may exceed 1440 for slots that run past midnight */
  end: number;
}

/** Half-open interval overlap: [a.start, a.end) ∩ [b.start, b.end) ≠ ∅. */
export function overlaps(a: MinuteInterval, b: MinuteInterval): boolean {
  return a.start < b.end && a.end > b.start;
}

/** A stay that starts at minute `start` of `date` and takes `minutes`, the buffer included. */
export function stayInterval(date: string, start: number, minutes: number, tz?: string): MinuteInterval {
  return { start, end: endOnClock(date, start, minutes, tz) };
}

/**
 * "HH:MM" or "HH:MM:SS" → minutes. Hours may exceed 23 (shift end times up
 * to "47:59"), and the result is deliberately not reduced modulo 1440.
 */
export function timeToMinutes(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** Minutes → "HH:MM". Does not wrap; callers must keep values < 1440. */
export function minutesToTime(m: number): string {
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

/** Whole days from `from` to `to` (both YYYY-MM-DD); negative if `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  return Math.round(
    (Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000,
  );
}

/**
 * Absolute instant → unwrapped minutes relative to local midnight of `date`.
 * An instant on the following day at 00:30 becomes 1470, one on the previous
 * evening becomes negative.
 */
export function instantToMinutes(instant: Date, date: string, tz?: string): number {
  return (
    daysBetween(date, dateStrInTz(instant, tz)) * MINUTES_PER_DAY +
    minuteOfDayInTz(instant, tz)
  );
}

/** The absolute instant of unwrapped `slotMinutes` on `date` (DST-safe). */
export function slotInstant(date: string, slotMinutes: number, tz?: string): Date {
  const dayOffset = Math.floor(slotMinutes / MINUTES_PER_DAY);
  const rem = slotMinutes - dayOffset * MINUTES_PER_DAY;
  return zonedDateTime(addDaysStr(date, dayOffset), minutesToTime(rem), tz);
}

/**
 * Is there such a time on the clock? Not between 02:00 and 03:00 on the day
 * the clocks go forward. `slotMinutes` may lie after midnight of `date`.
 */
export function slotExists(date: string, slotMinutes: number, tz?: string): boolean {
  const dayOffset = Math.floor(slotMinutes / MINUTES_PER_DAY);
  const skipped = skippedMinutes(addDaysStr(date, dayOffset), tz);
  const minute = slotMinutes - dayOffset * MINUTES_PER_DAY;
  return !skipped || minute < skipped.start || minute >= skipped.end;
}

// ─── Shifts ─────────────────────────────────────────────────────────

// Which shifts a date has, special days included: `hoursOfDay`.
export { getShiftsForDate, hoursOfDay, sameDayBookingClosed, shiftDayOfWeek } from "@/lib/opening-hours";
export type { DayHours, Opening, ShiftLike } from "@/lib/opening-hours";

/** Unwrapped minute window of a shift; `end` may exceed 1440. */
export function shiftWindow(shift: ShiftLike): MinuteInterval {
  return { start: timeToMinutes(shift.startTime), end: timeToMinutes(shift.endTime) };
}

const slotStep = (slotIntervalMinutes: number) => Math.max(5, slotIntervalMinutes || 30);

/**
 * Start minutes of every bookable slot in a shift. The last one leaves the
 * party its whole stay before the shift ends, for the hours of the week and
 * of a single date alike.
 *
 * Past-midnight shifts: lib/validations allows `endTime` up to "47:59" so a
 * shift can legitimately end at 02:00 the next day. We keep the *end* bound
 * unwrapped (so a 90 min booking at 23:30 fits a shift ending "25:30"), but
 * we clamp the emitted *start* minutes to < 1440. Emitting 1500 as "01:00"
 * would silently store the booking on the wrong calendar date, and callers
 * that build "HH:MM" strings from these values rely on them being < 24h.
 * A restaurant that wants to accept bookings starting after midnight models
 * that as a shift on the following weekday.
 *
 * `date`: the day the shift belongs to. In the night the clocks go forward a
 * bar that closes at 3 is open an hour less, in the other one an hour more.
 */
export function generateSlotMinutes(
  shift: ShiftLike,
  durationMinutes: number,
  slotIntervalMinutes: number,
  date?: string,
  tz?: string,
): number[] {
  const { start, end } = shiftWindow(shift);
  const interval = slotStep(slotIntervalMinutes);
  const fits = (m: number) => (date ? endOnClock(date, m, durationMinutes, tz) : m + durationMinutes) <= end;
  const out: number[] = [];
  for (let m = start; m < MINUTES_PER_DAY && fits(m); m += interval) out.push(m);
  return out;
}

// ─── Restaurant booking config ──────────────────────────────────────

export type RestaurantBookingConfig = Pick<
  typeof restaurants.$inferSelect,
  | "minAdvanceHours"
  | "maxAdvanceDays"
  | "slotIntervalMinutes"
  | "defaultTurnoverMinutes"
  | "turnoverByPartySize"
  | "bufferMinutes"
  | "minPartySize"
  | "maxPartySize"
  | "sameDayCutoff"
  | "requestModeAbovePartySize"
  | "bookingPageActive"
>;

/**
 * Result of the billing gate (lib/billing/gate.ts), as far as this module
 * cares: open or closed. The reason stays out of here on purpose, so it can
 * never reach a guest-facing response.
 */
export type OnlineBookingGate = { open: boolean };

export function turnoverMinutesFor(
  restaurant: Pick<RestaurantBookingConfig, "turnoverByPartySize" | "defaultTurnoverMinutes">,
  partySize: number,
): number {
  const byPartySize = restaurant.turnoverByPartySize || {};
  return byPartySize[String(partySize)] || restaurant.defaultTurnoverMinutes;
}

/**
 * Does the restaurant decide about a party of this size? Above its threshold,
 * and always above the online maximum: such a group can only ask.
 */
export function isRequestMode(
  restaurant: Pick<RestaurantBookingConfig, "requestModeAbovePartySize"> & { maxPartySize?: number },
  partySize: number,
): boolean {
  const { requestModeAbovePartySize: above, maxPartySize: largest } = restaurant;
  return (above != null && partySize > above) || (largest !== undefined && partySize > largest);
}

export type NotBookableReason =
  | "booking_page_inactive"
  | "booking_closed"
  | "party_too_small"
  | "party_too_large"
  | "date_past"
  | "too_far_ahead"
  | "closed"
  | "outside_shift"
  | "not_aligned"
  | "same_day_closed"
  | "too_soon";

/** Guest-facing German messages; the booking form renders `error` verbatim. */
export const NOT_BOOKABLE_MESSAGES: Record<NotBookableReason, string> = {
  booking_page_inactive: "Online-Reservierungen sind derzeit nicht möglich",
  booking_closed: "Online-Reservierungen sind derzeit nicht möglich",
  party_too_small: "Die gewählte Personenzahl ist zu klein",
  party_too_large: "Die gewählte Personenzahl ist zu groß",
  date_past: "Das gewählte Datum liegt in der Vergangenheit",
  too_far_ahead: "Das gewählte Datum liegt zu weit in der Zukunft",
  closed: "An diesem Tag ist das Restaurant geschlossen",
  outside_shift: "Zu dieser Uhrzeit ist keine Reservierung möglich",
  not_aligned: "Zu dieser Uhrzeit ist keine Reservierung möglich",
  same_day_closed: "Für heute sind online keine Reservierungen mehr möglich",
  too_soon: "Diese Uhrzeit liegt zu kurzfristig – bitte wählen Sie eine spätere Zeit",
};

/** Machine-readable code for each reason (see lib/booking-errors.ts). */
export const NOT_BOOKABLE_CODES: Record<NotBookableReason, BookingErrorCode> = {
  booking_page_inactive: "BOOKING_DISABLED",
  booking_closed: "BOOKING_DISABLED",
  party_too_small: "PARTY_SIZE_TOO_SMALL",
  party_too_large: "PARTY_SIZE_TOO_LARGE",
  date_past: "DATE_IN_PAST",
  too_far_ahead: "TOO_FAR_AHEAD",
  closed: "RESTAURANT_CLOSED",
  outside_shift: "OUTSIDE_OPENING_HOURS",
  not_aligned: "OUTSIDE_OPENING_HOURS",
  same_day_closed: "SAME_DAY_CLOSED",
  too_soon: "TOO_SOON",
};

/** Message params ({min}, {max}, {days}, {hours}, {time}) for a reason, from the restaurant config. */
export function notBookableParams(
  reason: NotBookableReason,
  restaurant: Pick<
    RestaurantBookingConfig,
    "minPartySize" | "maxPartySize" | "maxAdvanceDays" | "minAdvanceHours" | "sameDayCutoff"
  >,
): BookingErrorParams | undefined {
  switch (reason) {
    case "party_too_small":
      return { min: restaurant.minPartySize };
    case "same_day_closed":
      return { time: restaurant.sameDayCutoff ?? "" };
    case "party_too_large":
      return { max: restaurant.maxPartySize };
    case "too_far_ahead":
      return { days: restaurant.maxAdvanceDays };
    case "too_soon":
      return { hours: restaurant.minAdvanceHours };
    default:
      return undefined;
  }
}

/** HTTP status for a rejected slot: all are client errors on the request. */
export function notBookableStatus(reason: NotBookableReason): number {
  switch (reason) {
    case "booking_page_inactive":
    case "booking_closed":
      return 403;
    default:
      return 400;
  }
}

/**
 * A restaurant in status `setup` exists on the platform but nobody has
 * configured it yet (no hours, no tables, often no phone number). It offers
 * nothing to guests: no slots, no events, no activities. Callers that do not
 * select the status are treated as live.
 */
export function restaurantIsLive(restaurant: { status?: string | null }): boolean {
  return restaurant.status !== "setup";
}

/**
 * Is the restaurant accepting online bookings at all right now?
 *
 * `gate` is the result of `loadBookingGate` (lib/billing/gate.ts), which
 * covers the platform lock, a paused or ended subscription, the restaurant
 * limit and the monthly quota. Every public booking route passes it. Both
 * reasons look the same to a guest (`BOOKING_DISABLED`).
 */
export function restaurantAcceptsBookings(
  restaurant: Pick<RestaurantBookingConfig, "bookingPageActive"> & { status?: string | null },
  gate?: OnlineBookingGate | null,
): NotBookableReason | null {
  if (!restaurantIsLive(restaurant)) return "booking_closed";
  if (restaurant.bookingPageActive === false) return "booking_page_inactive";
  if (gate && !gate.open) return "booking_closed";
  return null;
}

/** [today, today + maxAdvanceDays] as YYYY-MM-DD in the restaurant timezone. */
export function bookableDateRange(
  restaurant: Pick<RestaurantBookingConfig, "maxAdvanceDays">,
  now: Date = new Date(),
  tz?: string,
): { today: string; maxDate: string } {
  const today = dateStrInTz(now, tz);
  return { today, maxDate: addDaysStr(today, restaurant.maxAdvanceDays) };
}

export function checkDateBookable(
  restaurant: Pick<RestaurantBookingConfig, "maxAdvanceDays">,
  date: string,
  now: Date = new Date(),
  tz?: string,
): NotBookableReason | null {
  const { today, maxDate } = bookableDateRange(restaurant, now, tz);
  if (date < today) return "date_past";
  if (date > maxDate) return "too_far_ahead";
  return null;
}

/** A party size the restaurant takes online, or why not. */
export function checkPartySize(
  restaurant: Pick<RestaurantBookingConfig, "minPartySize" | "maxPartySize">,
  partySize: number,
): NotBookableReason | null {
  if (!Number.isInteger(partySize) || partySize < 1 || partySize > restaurant.maxPartySize) return "party_too_large";
  return partySize < restaurant.minPartySize ? "party_too_small" : null;
}


/** What a closed day tells a guest: the public holiday, when it is closed for one. */
export function closedDayParams(day: DayHours): BookingErrorParams | undefined {
  return day.exception?.kind === "closed" && day.exception.holiday ? { holiday: day.exception.holiday } : undefined;
}

/** minAdvanceHours check against the absolute instant of the slot. */
export function slotMeetsMinAdvance(
  restaurant: Pick<RestaurantBookingConfig, "minAdvanceHours">,
  date: string,
  slotMinutes: number,
  now: Date = new Date(),
  tz?: string,
): boolean {
  const earliest = now.getTime() + restaurant.minAdvanceHours * 3_600_000;
  return slotInstant(date, slotMinutes, tz).getTime() >= earliest;
}

export type ResolvedSlot =
  | {
      ok: true;
      slotMinutes: number;
      durationMinutes: number;
      bufferMinutes: number;
      /** occupied window incl. buffer, unwrapped */
      interval: MinuteInterval;
      shift: ShiftLike;
    }
  | {
      ok: false;
      reason: NotBookableReason;
      /** German message (legacy); prefer `code` + `params` with lib/booking-errors. */
      message: string;
      status: number;
      code: BookingErrorCode;
      params?: BookingErrorParams;
    };

/**
 * Full validation of a requested (date, time, partySize) against the
 * restaurant's booking rules. `allShifts` are the hours of the date
 * (`hoursOfDay`). Does *not* look at tables or reservations: use
 * `findFreeTables` for that with the returned interval, and
 * `startTimeHasRoom` with the returned shift.
 */
export function resolveBookableSlot<S extends ShiftLike>(
  restaurant: RestaurantBookingConfig,
  allShifts: S[],
  date: string,
  time: string,
  partySize: number,
  now: Date = new Date(),
  tz?: string,
  gate?: OnlineBookingGate | null,
): ResolvedSlot {
  const fail = (reason: NotBookableReason): ResolvedSlot => ({
    ok: false,
    reason,
    message: NOT_BOOKABLE_MESSAGES[reason],
    status: notBookableStatus(reason),
    code: NOT_BOOKABLE_CODES[reason],
    params: notBookableParams(reason, restaurant),
  });

  const closedReason = restaurantAcceptsBookings(restaurant, gate);
  if (closedReason) return fail(closedReason);

  const partyReason = checkPartySize(restaurant, partySize);
  if (partyReason) return fail(partyReason);

  const dateReason = checkDateBookable(restaurant, date, now, tz);
  if (dateReason) return fail(dateReason);

  const dayShifts = getShiftsForDate(allShifts, date);
  if (dayShifts.length === 0) return fail("closed");

  const slotMinutes = timeToMinutes(time);
  if (slotMinutes < 0 || slotMinutes >= MINUTES_PER_DAY || !slotExists(date, slotMinutes, tz)) {
    return fail("outside_shift");
  }

  const durationMinutes = turnoverMinutesFor(restaurant, partySize);
  const bufferMinutes = restaurant.bufferMinutes;

  let insideAShift = false;
  let matched: S | null = null;
  for (const shift of dayShifts) {
    const { start, end } = shiftWindow(shift);
    if (slotMinutes < start || endOnClock(date, slotMinutes, durationMinutes, tz) > end) continue;
    insideAShift = true;
    if (generateSlotMinutes(shift, durationMinutes, restaurant.slotIntervalMinutes, date, tz).includes(slotMinutes)) {
      matched = shift;
      break;
    }
  }
  if (!matched) return fail(insideAShift ? "not_aligned" : "outside_shift");

  if (sameDayBookingClosed(restaurant, date, now, tz)) return fail("same_day_closed");
  if (!slotMeetsMinAdvance(restaurant, date, slotMinutes, now, tz)) return fail("too_soon");

  return {
    ok: true,
    slotMinutes,
    durationMinutes,
    bufferMinutes,
    interval: stayInterval(date, slotMinutes, durationMinutes + bufferMinutes, tz),
    shift: matched,
  };
}

// ─── Tables ─────────────────────────────────────────────────────────

export type TableLike = Pick<
  typeof tables.$inferSelect,
  "id" | "minCapacity" | "maxCapacity" | "isOnlineBookable" | "status" | "areaId"
>;

export type AreaLike = Pick<typeof areas.$inferSelect, "id" | "isActive" | "isOnlineBookable">;

/**
 * Tables a guest may be seated at online for `partySize`, smallest first.
 * When the restaurant has areas, a table in an inactive / offline area is
 * excluded; tables without an area are always eligible.
 */
export function filterOnlineBookableTables<T extends TableLike>(
  allTables: T[],
  allAreas: AreaLike[],
  partySize: number,
): T[] {
  return filterOnlineTables(allTables, allAreas)
    .filter((t) => t.minCapacity <= partySize && t.maxCapacity >= partySize)
    .sort((a, b) => a.maxCapacity - b.maxCapacity || a.minCapacity - b.minCapacity);
}

/**
 * Every table that is offered online at all, whatever its size: not in
 * maintenance, marked online-bookable, and not in an inactive or phone-only
 * area. Used for requests of large parties, which staff seat at several
 * tables (see `freeOnlineSeats`).
 */
export function filterOnlineTables<T extends TableLike>(allTables: T[], allAreas: AreaLike[]): T[] {
  const areaById = new Map(allAreas.map((a) => [a.id, a]));
  return allTables.filter((t) => {
    if (t.status === "maintenance") return false;
    if (!t.isOnlineBookable) return false;
    if (allAreas.length > 0 && t.areaId) {
      const area = areaById.get(t.areaId);
      if (!area || !area.isActive || !area.isOnlineBookable) return false;
    }
    return true;
  });
}

/** What a party of one size can be given online, the best choice first. */
export interface TableOptions<T extends TableLike> {
  single: T[];
  joined: TableCombination<T>[];
}

/**
 * The tables and joined tables for a party, as a guest can get them online.
 * Ask once per request and then for each party size: the combinations are
 * worked out once. Only tables that are offered online themselves are
 * joined, and only as staff set them up (lib/table-combinations.ts).
 */
export function onlineTableOptions<T extends TableLike & CombinableTable>(
  allTables: T[],
  allAreas: AreaLike[],
): (partySize: number) => TableOptions<T> {
  let combinations: TableCombination<T>[] | null = null;
  return (partySize) => ({
    single: filterOnlineBookableTables(allTables, allAreas, partySize),
    joined: fittingCombinations(
      (combinations ??= tableCombinations(filterOnlineTables(allTables, allAreas))),
      partySize,
    ),
  });
}

// ─── Reservations ───────────────────────────────────────────────────

export type ReservationLike = Pick<
  typeof reservations.$inferSelect,
  "tableId" | "combinedTableIds" | "time" | "durationMinutes"
> & {
  id?: string;
  /** The date it is stored under: its length crosses a clock change or not. */
  date?: string;
  /** Needed for parties without a table only (`freeOnlineSeats`). */
  partySize?: number;
  /**
   * Days between the date being checked and the date the reservation is
   * stored under: -1 for the evening before, 1 for the next morning. Set by
   * `relativeToDate`; a row without it counts as the same day.
   */
  dayOffset?: number;
};

/**
 * How many days a visit can reach into, counted from its date. The latest
 * start (23:59), the longest visit and the longest buffer together stay
 * below three days, so a visit ends at most on the second day after.
 */
export const VISIT_REACH_DAYS = Math.floor(
  (MINUTES_PER_DAY - 1 + MAX_VISIT_MINUTES + BOOKING_RULE_BOUNDS.bufferMinutes.max) / MINUTES_PER_DAY,
);

/**
 * The stored dates whose reservations can occupy a table during a slot of
 * `date`: the days before (a late party is still seated after midnight), the
 * day itself and the days after (a late slot of `date` runs into them).
 * Read the reservations of all of them.
 */
export function datesInReach(date: string): string[] {
  return Array.from({ length: 2 * VISIT_REACH_DAYS + 1 }, (_, i) => addDaysStr(date, i - VISIT_REACH_DAYS));
}

/**
 * The days to lock (`bookingLock`, in this order) before a table is given
 * away on `date`: the day and its neighbours. Two visits that can collide
 * lie at most two days apart, so they always lock one day in common.
 */
export function adjacentDates(date: string): [string, string, string] {
  return [addDaysStr(date, -1), date, addDaysStr(date, 1)];
}

/**
 * Reservations of `datesInReach(date)` with their `dayOffset` relative to
 * `date`, ready for the conflict helpers below. Rows further away are
 * dropped: no reservation lasts that long.
 */
export function relativeToDate<R extends { date: string }>(
  rows: readonly R[],
  date: string,
): (R & { dayOffset: number })[] {
  const out: (R & { dayOffset: number })[] = [];
  for (const row of rows) {
    const dayOffset = daysBetween(date, row.date);
    if (Math.abs(dayOffset) > VISIT_REACH_DAYS) continue;
    out.push({ ...row, dayOffset });
  }
  return out;
}

/**
 * Occupied window of an existing reservation incl. the turnover buffer, in
 * minutes of the date being checked (see `dayOffset`).
 */
export function reservationInterval(
  res: Pick<ReservationLike, "date" | "time" | "durationMinutes" | "dayOffset">,
  bufferMinutes: number,
): MinuteInterval {
  const start = timeToMinutes(res.time);
  const minutes = res.durationMinutes + bufferMinutes;
  const end = res.date ? endOnClock(res.date, start, minutes) : start + minutes;
  const offset = (res.dayOffset ?? 0) * MINUTES_PER_DAY;
  return { start: start + offset, end: end + offset };
}

export function reservationUsesTable(
  res: Pick<ReservationLike, "tableId" | "combinedTableIds">,
  tableId: string,
): boolean {
  if (res.tableId === tableId) return true;
  const combined = (res.combinedTableIds as string[] | null) || [];
  return combined.includes(tableId);
}

/**
 * First reservation (excluding `excludeReservationId`) that holds `tableId`
 * during `slot`. Callers must pass only reservations that still hold the
 * table (i.e. filter out cancelled / no_show themselves).
 */
export function conflictingReservation<R extends ReservationLike>(
  tableId: string,
  slot: MinuteInterval,
  dayReservations: R[],
  bufferMinutes: number,
  excludeReservationId?: string | null,
): R | null {
  for (const res of dayReservations) {
    if (excludeReservationId && res.id === excludeReservationId) continue;
    if (!reservationUsesTable(res, tableId)) continue;
    if (overlaps(slot, reservationInterval(res, bufferMinutes))) return res;
  }
  return null;
}

export function tableHasConflict(
  tableId: string,
  slot: MinuteInterval,
  dayReservations: ReservationLike[],
  bufferMinutes: number,
  excludeReservationId?: string | null,
): boolean {
  return conflictingReservation(tableId, slot, dayReservations, bufferMinutes, excludeReservationId) !== null;
}

// ─── Guests per start time ──────────────────────────────────────────

/**
 * Guests who arrive at the start time `slotMinutes` of a shift: every party
 * from there up to the next start time, so a party staff entered for 19:10
 * counts at 19:00. Not past the end of the shift: with a long interval the
 * parties of the next shift, or of the next day, would count as well.
 */
export function guestsArriving(
  shift: ShiftLike,
  dayReservations: readonly ReservationLike[],
  slotMinutes: number,
  slotIntervalMinutes: number,
): number {
  const end = Math.min(slotMinutes + slotStep(slotIntervalMinutes), shiftWindow(shift).end);
  let guests = 0;
  for (const res of dayReservations) {
    const { start } = reservationInterval(res, 0);
    if (start >= slotMinutes && start < end) guests += res.partySize ?? 0;
  }
  return guests;
}

/**
 * May a party of `partySize` still arrive at this start time online? The
 * limit is the shift's and holds for requests too: a request that waits
 * takes its seats like a booking.
 */
export function startTimeHasRoom(
  shift: ShiftLike,
  slotMinutes: number,
  partySize: number,
  dayReservations: readonly ReservationLike[],
  slotIntervalMinutes: number,
): boolean {
  if (shift.guestsPerStart == null) return true;
  return guestsArriving(shift, dayReservations, slotMinutes, slotIntervalMinutes) + partySize <= shift.guestsPerStart;
}

/** The shift that is open at this minute of the day. */
export function shiftAt<S extends ShiftLike>(dayShifts: readonly S[], minute: number): S | null {
  return (
    dayShifts.find((shift) => {
      const { start, end } = shiftWindow(shift);
      return minute >= start && minute < end;
    }) ?? null
  );
}

/**
 * The limit that applies at a time staff picked, with the guests who arrive
 * at that start time already. null when there is no limit then. Staff may go
 * over it; the form says so.
 */
export function startLimitAt(
  dayShifts: readonly ShiftLike[],
  minute: number,
  dayReservations: readonly ReservationLike[],
  slotIntervalMinutes: number,
): { time: string; limit: number; guests: number } | null {
  const step = slotStep(slotIntervalMinutes);
  for (const shift of dayShifts) {
    const { start, end } = shiftWindow(shift);
    if (shift.guestsPerStart == null || minute < start || minute >= end) continue;
    const slot = start + Math.floor((minute - start) / step) * step;
    return {
      time: minutesToTime(slot % MINUTES_PER_DAY),
      limit: shift.guestsPerStart,
      guests: guestsArriving(shift, dayReservations, slot, slotIntervalMinutes),
    };
  }
  return null;
}

// ─── Event blocks ───────────────────────────────────────────────────

export interface EventBlock extends MinuteInterval {
  wholeHouse: boolean;
  tableIds: Set<string>;
}

export interface BlockingEventLike {
  startsAt: Date;
  endsAt: Date;
  blockWholeHouse: boolean;
  blockedTableIds: string[] | null;
}

/**
 * Convert timestamptz events into unwrapped minute blocks relative to local
 * midnight of `date`. The window is [midnight, midnight + 48h) so an event
 * early on the *next* morning still blocks a late slot of `date`.
 */
export function eventBlocksForDate(
  events: BlockingEventLike[],
  date: string,
  tz?: string,
): EventBlock[] {
  const windowEnd = 2 * MINUTES_PER_DAY;
  const out: EventBlock[] = [];
  for (const e of events) {
    const start = instantToMinutes(e.startsAt, date, tz);
    const end = instantToMinutes(e.endsAt, date, tz);
    if (end <= 0 || start >= windowEnd) continue;
    out.push({
      start: Math.max(0, start),
      end: Math.min(windowEnd, end),
      wholeHouse: e.blockWholeHouse,
      tableIds: new Set(e.blockedTableIds ?? []),
    });
  }
  return out;
}

export function wholeHouseBlocked(blocks: EventBlock[], slot: MinuteInterval): boolean {
  return blocks.some((b) => b.wholeHouse && overlaps(b, slot));
}

export function tableBlockedByEvent(
  blocks: EventBlock[],
  tableId: string,
  slot: MinuteInterval,
): boolean {
  return blocks.some((b) => b.tableIds.has(tableId) && overlaps(b, slot));
}

/** Ids of tables blocked by an event during `slot` (ignores whole-house). */
export function blockedTableIdsForSlot(blocks: EventBlock[], slot: MinuteInterval): Set<string> {
  const ids = new Set<string>();
  for (const b of blocks) {
    if (!overlaps(b, slot)) continue;
    for (const id of b.tableIds) ids.add(id);
  }
  return ids;
}

// ─── Assignment ─────────────────────────────────────────────────────

/**
 * A further reason a table cannot take a slot, decided by the caller. The
 * public booking routes pass rule 3 of lib/table-state.ts here (the table is
 * not free right now), so they agree with the admin's table pickers.
 */
export type TableBlockedCheck = (table: TableLike, slot: MinuteInterval) => boolean;

/**
 * The first table (in the given order — pass them smallest-first) that is
 * free for `slot`. Online bookings go through `findFreeTables`, which also
 * joins tables.
 */
export function findFreeTable<T extends TableLike>(
  candidateTables: T[],
  slot: MinuteInterval,
  dayReservations: ReservationLike[],
  eventBlocks: EventBlock[],
  bufferMinutes: number,
  excludeReservationId?: string | null,
  alsoBlocked?: TableBlockedCheck,
): T | null {
  if (wholeHouseBlocked(eventBlocks, slot)) return null;
  for (const table of candidateTables) {
    if (alsoBlocked?.(table, slot)) continue;
    if (tableBlockedByEvent(eventBlocks, table.id, slot)) continue;
    if (tableHasConflict(table.id, slot, dayReservations, bufferMinutes, excludeReservationId)) continue;
    return table;
  }
  return null;
}

/**
 * The tables a party gets for `slot`: the smallest single one that is free,
 * else the smallest free combination, else null. The reserve route books
 * what this returns; slots and availability ask the same question, so a slot
 * that is offered can be booked.
 */
export function findFreeTables<T extends TableLike>(
  options: TableOptions<T>,
  slot: MinuteInterval,
  dayReservations: ReservationLike[],
  eventBlocks: EventBlock[],
  bufferMinutes: number,
  alsoBlocked?: TableBlockedCheck,
): T[] | null {
  const firstFree = (tables: T[]) =>
    findFreeTable(tables, slot, dayReservations, eventBlocks, bufferMinutes, null, alsoBlocked);
  const single = firstFree(options.single);
  if (single) return [single];
  // A table is part of many combinations; its answer is the same in each.
  const free = new Map<string, boolean>();
  const isFree = (table: T) => {
    let answer = free.get(table.id);
    if (answer === undefined) free.set(table.id, (answer = firstFree([table]) !== null));
    return answer;
  };
  return options.joined.find((c) => c.tables.every(isFree))?.tables ?? null;
}

/**
 * Seats at online tables that are free for `slot`, all tables together.
 *
 * A party above the request threshold does not need one table that seats
 * it: the restaurant decides about a request and pushes tables together.
 * The request is taken when the free online tables together have enough
 * seats, and stored without a table.
 */
export function freeOnlineSeats<T extends TableLike>(
  onlineTables: T[],
  slot: MinuteInterval,
  dayReservations: ReservationLike[],
  eventBlocks: EventBlock[],
  bufferMinutes: number,
  alsoBlocked?: TableBlockedCheck,
): number {
  if (wholeHouseBlocked(eventBlocks, slot)) return 0;
  let seats = 0;
  for (const table of onlineTables) {
    if (alsoBlocked?.(table, slot)) continue;
    if (tableBlockedByEvent(eventBlocks, table.id, slot)) continue;
    if (tableHasConflict(table.id, slot, dayReservations, bufferMinutes)) continue;
    seats += table.maxCapacity;
  }
  // Parties that were taken without a table (earlier requests, entries by
  // staff) sit somewhere too.
  for (const res of dayReservations) {
    if (res.tableId || ((res.combinedTableIds as string[] | null) ?? []).length > 0) continue;
    if (overlaps(slot, reservationInterval(res, bufferMinutes))) seats -= res.partySize ?? 0;
  }
  return Math.max(0, seats);
}

export interface DaySlot {
  time: string;
  slotMinutes: number;
  available: boolean;
}

/**
 * All slots of `date` with their availability for `partySize`. Public
 * availability (month view) and slots (day view) both derive from this so
 * a day is only ever marked bookable when at least one slot really is.
 */
export function computeDaySlots(args: {
  restaurant: RestaurantBookingConfig;
  dayShifts: ShiftLike[];
  date: string;
  partySize: number;
  tables: TableLike[];
  /** Joined tables for this party, when no single one is free (`onlineTableOptions`). */
  joined?: TableCombination<TableLike>[];
  /**
   * Reservations that can touch this day, with their `dayOffset`
   * (`relativeToDate`). Rows without an offset count as the same day.
   */
  reservations: ReservationLike[];
  eventBlocks: EventBlock[];
  /**
   * Request mode for this party size: every online table of the restaurant.
   * A slot without a fitting table is still offered while these
   * tables together have enough free seats (`freeOnlineSeats`).
   */
  requestTables?: TableLike[];
  /** See `TableBlockedCheck`; gets the date of the slot as well. */
  alsoBlocked?: (table: TableLike, slot: MinuteInterval, date: string) => boolean;
  now?: Date;
  tz?: string;
}): DaySlot[] {
  const now = args.now ?? new Date();
  const options: TableOptions<TableLike> = { single: args.tables, joined: args.joined ?? [] };
  const durationMinutes = turnoverMinutesFor(args.restaurant, args.partySize);
  const bufferMinutes = args.restaurant.bufferMinutes;
  const skipped = skippedMinutes(args.date, args.tz);
  const seen = new Set<number>();
  const out: DaySlot[] = [];
  if (checkPartySize(args.restaurant, args.partySize)) return out;
  if (sameDayBookingClosed(args.restaurant, args.date, now, args.tz)) return out;

  for (const shift of args.dayShifts) {
    for (const slotMinutes of generateSlotMinutes(shift, durationMinutes, args.restaurant.slotIntervalMinutes, args.date, args.tz)) {
      if (seen.has(slotMinutes)) continue;
      // No clock shows this time (see `slotExists`).
      if (skipped && slotMinutes >= skipped.start && slotMinutes < skipped.end) continue;
      if (!slotMeetsMinAdvance(args.restaurant, args.date, slotMinutes, now, args.tz)) continue;
      seen.add(slotMinutes);
      const slot = stayInterval(args.date, slotMinutes, durationMinutes + bufferMinutes, args.tz);
      const blocked: TableBlockedCheck | undefined = args.alsoBlocked
        ? (table, s) => args.alsoBlocked!(table, s, args.date)
        : undefined;
      const available =
        startTimeHasRoom(shift, slotMinutes, args.partySize, args.reservations, args.restaurant.slotIntervalMinutes) &&
        (findFreeTables(options, slot, args.reservations, args.eventBlocks, bufferMinutes, blocked) !== null ||
          (args.requestTables !== undefined &&
            freeOnlineSeats(args.requestTables, slot, args.reservations, args.eventBlocks, bufferMinutes, blocked) >=
              args.partySize));
      out.push({ time: minutesToTime(slotMinutes), slotMinutes, available });
    }
  }
  return out.sort((a, b) => a.slotMinutes - b.slotMinutes);
}

// ─── Resources (activities) ─────────────────────────────────────────

/**
 * Strict half-open overlap of two ranges after extending each *end* by its
 * own buffer. Used in both ms (book) and minutes (slots) so the two agree.
 */
export function bufferedOverlap(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
  bufferA: number,
  bufferB: number,
): boolean {
  return aStart < bEnd + bufferB && aEnd + bufferA > bStart;
}

export interface TimeRange {
  startsAt: Date;
  endsAt: Date;
}

/** Existing booking vs candidate: buffer applied after *both* bookings. */
export function resourceBookingConflicts(
  existing: TimeRange,
  candidate: TimeRange,
  bufferMinutes: number,
): boolean {
  const buf = bufferMinutes * 60_000;
  return bufferedOverlap(
    candidate.startsAt.getTime(),
    candidate.endsAt.getTime(),
    existing.startsAt.getTime(),
    existing.endsAt.getTime(),
    buf,
    buf,
  );
}

/** Block vs candidate: the candidate's buffer must not run into a block. */
export function resourceBlockConflicts(
  block: TimeRange,
  candidate: TimeRange,
  bufferMinutes: number,
): boolean {
  return bufferedOverlap(
    candidate.startsAt.getTime(),
    candidate.endsAt.getTime(),
    block.startsAt.getTime(),
    block.endsAt.getTime(),
    bufferMinutes * 60_000,
    0,
  );
}

/**
 * How many units are in use at the same time, at most, while `candidate`
 * would run (each booking including its buffer). Two bookings one after the
 * other need one unit, not two, so a third across both still fits when the
 * activity has two.
 */
export function unitsInUse(existing: TimeRange[], candidate: TimeRange, bufferMinutes: number): number {
  const during = existing.filter((e) => resourceBookingConflicts(e, candidate, bufferMinutes));
  // The number only rises when a booking starts, or with the candidate.
  const from = candidate.startsAt.getTime();
  const moments = [from, ...during.map((e) => Math.max(from, e.startsAt.getTime()))];
  const buf = bufferMinutes * 60_000;
  return Math.max(
    ...moments.map(
      (at) => during.filter((e) => e.startsAt.getTime() <= at && at < e.endsAt.getTime() + buf).length,
    ),
  );
}

/** Opening window of a resource on one day, unwrapped minutes. */
export interface ResourceWindow {
  startMin: number;
  endMin: number;
}

/** Overlapping or touching windows become one. */
export function mergeResourceWindows(input: ResourceWindow[]): ResourceWindow[] {
  if (input.length === 0) return [];
  const sorted = input.map((w) => ({ ...w })).sort((a, b) => a.startMin - b.startMin);
  const out: ResourceWindow[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const last = out[out.length - 1];
    const cur = sorted[i];
    if (cur.startMin <= last.endMin) last.endMin = Math.max(last.endMin, cur.endMin);
    else out.push(cur);
  }
  return out;
}

/**
 * Start minutes a resource offers on a day for a booking of
 * `durationMinutes`: on the slot grid of each window, ending inside it. The
 * slots route lists exactly these, the book route accepts exactly these.
 *
 * Without `pastMidnight` no start lies at 24:00 or later (same rule as
 * `generateSlotMinutes`). With it, a window that runs into the next day
 * ("17:00" to "25:00") also offers the starts after midnight, as minutes
 * above 1440: they belong to the evening the window opened on. An activity
 * booking is stored by its instant, so unlike a table reservation it cannot
 * land on the wrong calendar day.
 */
export function resourceStartMinutes(
  windows: ResourceWindow[],
  durationMinutes: number,
  slotIntervalMinutes: number,
  pastMidnight = false,
): number[] {
  const interval = Math.max(5, slotIntervalMinutes || 30);
  const seen = new Set<number>();
  for (const w of mergeResourceWindows(windows)) {
    const lastStart = pastMidnight
      ? w.endMin - durationMinutes
      : Math.min(w.endMin - durationMinutes, MINUTES_PER_DAY - 1);
    for (let m = w.startMin; m <= lastStart; m += interval) seen.add(m);
  }
  return [...seen].sort((a, b) => a - b);
}

/**
 * The starts an activity offers on `date`, as moments: the start minutes the
 * clock of that day has, and whose booking is over when the window closes.
 * In the night the clocks go forward an hour is missing, and three hours from
 * 01:00 end at 05:00. In the night they go back 02:30 comes twice; the moment
 * here is the later one. The slots route lists these and the book route
 * accepts these moments only.
 */
export function offeredResourceStarts(
  date: string,
  windows: ResourceWindow[],
  durationMinutes: number,
  slotIntervalMinutes: number,
  pastMidnight = false,
  tz?: string,
): { minute: number; startsAt: Date }[] {
  const merged = mergeResourceWindows(windows);
  return resourceStartMinutes(merged, durationMinutes, slotIntervalMinutes, pastMidnight).flatMap((minute) => {
    if (!slotExists(date, minute, tz)) return [];
    const startsAt = slotInstant(date, minute, tz);
    const window = merged.find((w) => w.startMin <= minute && minute < w.endMin)!;
    const end = startsAt.getTime() + durationMinutes * 60_000;
    return end <= slotInstant(date, window.endMin, tz).getTime() ? [{ minute, startsAt }] : [];
  });
}

/**
 * Advance-window check shared by resource slots + book.
 * `startsAt` must be at least `minAdvanceHours` away and on a day no later
 * than today + maxAdvanceDays (restaurant timezone).
 */
export function checkResourceAdvance(
  resource: { minAdvanceHours: number; maxAdvanceDays: number },
  startsAt: Date,
  now: Date = new Date(),
  tz?: string,
): "too_soon" | "too_far_ahead" | "date_past" | null {
  const startDate = dateStrInTz(startsAt, tz);
  const today = dateStrInTz(now, tz);
  if (startDate < today) return "date_past";
  if (startDate > addDaysStr(today, resource.maxAdvanceDays)) return "too_far_ahead";
  if (startsAt.getTime() < now.getTime() + resource.minAdvanceHours * 3_600_000) return "too_soon";
  return null;
}

// ─── Concurrency ────────────────────────────────────────────────────

/**
 * Transaction-scoped advisory lock so two bookings for the same
 * restaurant + date (or resource/event + date) are checked and inserted
 * one after the other. Usage, as the first statement of a transaction:
 *
 *   await tx.execute(bookingLock(restaurantId, date));
 *
 * Extra parts (event id, resource id …) narrow the lock. For activities see
 * `resourceLocks`.
 */
export function bookingLock(...parts: string[]): SQL {
  const key = parts.join("/");
  return sql`select pg_advisory_xact_lock(hashtext(${key}::text))`;
}

/**
 * The locks for a booking of an activity: one per calendar day it touches,
 * buffer included, in the order of the calendar. Two bookings that collide
 * have a moment in common and so a day, also when one starts before midnight
 * and the other after.
 */
export function resourceLocks(
  resource: { id: string; restaurantId: string; bufferMinutes: number },
  booking: TimeRange,
  tz?: string,
): SQL[] {
  const last = dateStrInTz(new Date(booking.endsAt.getTime() + resource.bufferMinutes * 60_000 - 1), tz);
  const locks: SQL[] = [];
  for (let day = dateStrInTz(booking.startsAt, tz); day <= last; day = addDaysStr(day, 1)) {
    locks.push(bookingLock(resource.restaurantId, resource.id, day));
  }
  return locks;
}

/**
 * Thrown inside a booking transaction; the route maps it to a response.
 *
 * Public booking routes should construct it via `BookingConflictError.code()`
 * so the response carries a machine-readable `code` (+ `params`) and a
 * message in the restaurant's booking language. Admin routes may keep
 * passing a plain (German) message; those default to `SLOT_NOT_AVAILABLE`.
 */
export class BookingConflictError extends Error {
  readonly status: number;
  readonly code: BookingErrorCode;
  readonly params?: BookingErrorParams;
  constructor(
    message: string,
    status = 409,
    code: BookingErrorCode = "SLOT_NOT_AVAILABLE",
    params?: BookingErrorParams,
  ) {
    super(message);
    this.name = "BookingConflictError";
    this.status = status;
    this.code = code;
    this.params = params;
  }

  /** Build from a code with the message localised for `lang`. */
  static code(
    code: BookingErrorCode,
    lang: string | null | undefined,
    params?: BookingErrorParams,
    status = 409,
  ): BookingConflictError {
    return new BookingConflictError(bookingErrorMessage(code, lang, params), status, code, params);
  }
}
