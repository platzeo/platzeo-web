/**
 * The one rule for "is this table free".
 *
 * Two things describe a table: its `status` column, which is the state of
 * the room right now, and the reservations, which are the plan for the day.
 * Every place that offers or accepts a table (the live plan, the table
 * pickers of the reservation form, the edit form and the walk-in dialog, the
 * availability route, creating and changing a reservation, and with them the
 * staff app, which calls the same routes) has to agree on both.
 *
 * RIGHT NOW a table is free exactly when its status is `free`.
 *  - `occupied`: a party sits there. The server sets it when a reservation
 *    becomes `seated` (also when it is created as seated, which is what a
 *    walk-in does) and when staff mark the table by hand.
 *  - `reserved`: staff are holding the table by hand.
 *  - `maintenance`: out of use; never offered for any time.
 *  The server keeps status and seated reservations in step
 *  (lib/table-sync.ts): seating occupies the tables of the reservation,
 *  ending a seated reservation (completed, no-show, cancelled) or moving it
 *  frees the tables it leaves unless another seated party is still there,
 *  and setting a table free by hand completes the party seated at it. Only
 *  a seated reservation touches the status; cancelling tomorrow's booking
 *  does not free a table somebody is sitting at today.
 *
 * FOR A TIME SLOT on a date a table is taken when
 *  1. its status is `maintenance`, or
 *  2. a reservation that still holds a table (`pending`, `confirmed` or
 *     `seated`) uses it, alone or as part of a combination, and overlaps the
 *     slot including the turnover buffer. That includes a reservation of the
 *     evening before that runs past midnight and one of the next morning
 *     that a late slot runs into: callers load the reservations of
 *     `datesInReach(date)` and pass them through `relativeToDate`
 *     (lib/availability). `completed`, `cancelled` and
 *     `no_show` reservations hold nothing: when a party has left, the table
 *     can be seated again at once, whatever duration was planned. Or
 *  3. the date is today, the slot reaches into the stretch from now to one
 *     turnover from now, and the table is not free right now. This covers the
 *     party that stays longer than planned and the table marked by hand.
 *     A slot later today is not affected: by then the table will have turned.
 *
 * This file is pure (no database), so the unit tests can exercise it.
 */
import {
  conflictingReservation,
  overlaps,
  type MinuteInterval,
  type ReservationLike,
} from "@/lib/availability";
import { dateStrInTz, minuteOfDayInTz } from "@/lib/dates";

/** Statuses of a reservation that still holds its table. */
export const HOLDING_STATUSES = ["pending", "confirmed", "seated"] as const;

export function holdsTable(status: string): boolean {
  return (HOLDING_STATUSES as readonly string[]).includes(status);
}

export type TableStatusValue = "free" | "reserved" | "occupied" | "maintenance";

export type TableNow = { id: string; name?: string | null; status: TableStatusValue | string };

/** The restaurant's clock: its calendar day and the minute of that day. */
export type RightNow = { today: string; minutes: number };

export function rightNow(now: Date = new Date(), tz?: string): RightNow {
  return { today: dateStrInTz(now, tz), minutes: minuteOfDayInTz(now, tz) };
}

/** Every table a reservation uses: its own and the ones combined with it. */
export function reservationTableIds(
  res: { tableId?: string | null; combinedTableIds?: unknown } | null | undefined,
): string[] {
  if (!res) return [];
  const combined = Array.isArray(res.combinedTableIds) ? (res.combinedTableIds as string[]) : [];
  return [...new Set([...(res.tableId ? [res.tableId] : []), ...combined])];
}

export type TableBlock<R> =
  | { reason: "maintenance" }
  | { reason: "booked"; reservation: R }
  | { reason: "occupied_now" }
  | { reason: "reserved_now" };

export type TableBlockInput<R extends ReservationLike> = {
  table: TableNow;
  date: string;
  /** Requested window including the buffer, in minutes of `date`. */
  slot: MinuteInterval;
  /**
   * Reservations that hold a table (see HOLDING_STATUSES) on `date` and
   * the days around it (`datesInReach`), with their `dayOffset` (`relativeToDate`).
   */
  dayReservations: R[];
  bufferMinutes: number;
  /** Planned length of a visit; the reach of "right now" (rule 3). */
  turnoverMinutes: number;
  now: RightNow;
  /** The reservation being changed: it does not collide with itself. */
  excludeReservationId?: string | null;
  /** Tables whose "not free right now" comes from that very reservation. */
  ownTableIds?: ReadonlySet<string> | readonly string[];
};

/**
 * Rule 3 on its own: the date is today, the slot reaches into the stretch
 * from now to one turnover from now, and the table is not free right now.
 * The public booking routes check reservations and events themselves
 * (lib/availability) and add this through `alsoBlocked`.
 */
export function notFreeRightNow(input: {
  table: TableNow;
  date: string;
  slot: MinuteInterval;
  bufferMinutes: number;
  turnoverMinutes: number;
  now: RightNow;
}): boolean {
  const { table, slot, now } = input;
  if (input.date !== now.today || table.status === "free") return false;
  return overlaps(slot, {
    start: now.minutes,
    end: now.minutes + input.turnoverMinutes + input.bufferMinutes,
  });
}

/** Why `table` cannot take the slot, or null when it can. */
export function tableBlock<R extends ReservationLike>(input: TableBlockInput<R>): TableBlock<R> | null {
  const { table, slot, now } = input;
  if (table.status === "maintenance") return { reason: "maintenance" };

  const hit = conflictingReservation(
    table.id,
    slot,
    input.dayReservations,
    input.bufferMinutes,
    input.excludeReservationId,
  );
  if (hit) return { reason: "booked", reservation: hit };

  if (input.date === now.today && table.status !== "free") {
    const own = input.ownTableIds;
    const isOwn = own ? (Array.isArray(own) ? own.includes(table.id) : (own as ReadonlySet<string>).has(table.id)) : false;
    if (!isOwn && notFreeRightNow({ ...input, slot })) {
      return { reason: table.status === "reserved" ? "reserved_now" : "occupied_now" };
    }
  }
  return null;
}

/** German message for staff. The text for a booked slot is the long-standing one. */
export function tableBlockMessage(block: TableBlock<unknown>, tableName?: string | null): string {
  const name = tableName ? `Tisch ${tableName}` : "Der Tisch";
  switch (block.reason) {
    case "maintenance":
      return `${name} ist gesperrt`;
    case "occupied_now":
      return `${name} ist gerade besetzt. Bitte zuerst freigeben oder einen anderen Tisch wählen.`;
    case "reserved_now":
      return `${name} ist gerade als reserviert markiert. Bitte zuerst freigeben oder einen anderen Tisch wählen.`;
    default:
      return "Tisch ist um diese Uhrzeit bereits belegt";
  }
}
