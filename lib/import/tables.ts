/**
 * The table of an imported reservation. `findFreeTables` decides, as for an
 * online booking (joined tables, events, the buffer after a visit), but over
 * every table in use: the restaurant enters these reservations itself, and
 * tables it keeps for the phone count as well.
 */
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import type { Database } from "@/lib/db";
import { areas, events, reservations, restaurants, tables } from "@/lib/db/schema";
import {
  datesInReach,
  eventBlocksForDate,
  findFreeTables,
  onlineTableOptions,
  relativeToDate,
  timeToMinutes,
  turnoverMinutesFor,
  type TableOptions,
} from "@/lib/availability";
import { addDaysStr, zonedMidnight } from "@/lib/dates";
import type { Tx } from "@/lib/events";
import { holdsTable, notFreeRightNow, rightNow } from "@/lib/table-state";
import type { RowReservation } from "./rows";

type Conn = Database | Tx;
type TableRow = typeof tables.$inferSelect;

export type Booked = Pick<
  typeof reservations.$inferSelect,
  "guestId" | "date" | "time" | "partySize" | "status" | "tableId" | "combinedTableIds" | "durationMinutes"
> & {
  /** An import brought it. */
  imported?: boolean;
};

/** Everything the choice of a table needs for reservations on `dates`. */
export class DayBook {
  private byDate = new Map<string, Booked[]>();
  private constructor(
    private options: (partySize: number) => TableOptions<TableRow>,
    private house: Pick<typeof restaurants.$inferSelect, "bufferMinutes" | "defaultTurnoverMinutes" | "turnoverByPartySize">,
    private blocking: Parameters<typeof eventBlocksForDate>[0],
    private now: Date,
  ) {}

  static async load(conn: Conn, restaurantId: string, dates: string[], now: Date): Promise<DayBook> {
    const [house] = await conn
      .select({
        bufferMinutes: restaurants.bufferMinutes,
        defaultTurnoverMinutes: restaurants.defaultTurnoverMinutes,
        turnoverByPartySize: restaurants.turnoverByPartySize,
      })
      .from(restaurants)
      .where(eq(restaurants.id, restaurantId));
    const allTables = await conn.select().from(tables).where(eq(tables.restaurantId, restaurantId));
    const allAreas = await conn.select().from(areas).where(eq(areas.restaurantId, restaurantId));
    const options = onlineTableOptions(
      allTables.map((t) => ({ ...t, isOnlineBookable: true })),
      allAreas.map((a) => ({ ...a, isOnlineBookable: true })),
    );
    const first = dates.reduce((a, b) => (a < b ? a : b), dates[0]);
    const last = dates.reduce((a, b) => (a > b ? a : b), dates[0]);
    const blocking = dates.length
      ? await conn
          .select({
            startsAt: events.startsAt,
            endsAt: events.endsAt,
            blockWholeHouse: events.blockWholeHouse,
            blockedTableIds: events.blockedTableIds,
          })
          .from(events)
          .where(
            and(
              eq(events.restaurantId, restaurantId),
              eq(events.blockEnabled, true),
              lte(events.startsAt, zonedMidnight(addDaysStr(last, 2))),
              gte(events.endsAt, zonedMidnight(first)),
            ),
          )
      : [];
    const book = new DayBook(options, house, blocking, now);
    const reach = [...new Set(dates.flatMap(datesInReach))];
    for (let i = 0; i < reach.length; i += 500) {
      const rows = await conn
        .select({
          guestId: reservations.guestId,
          date: reservations.date,
          time: reservations.time,
          partySize: reservations.partySize,
          status: reservations.status,
          tableId: reservations.tableId,
          combinedTableIds: reservations.combinedTableIds,
          durationMinutes: reservations.durationMinutes,
          imported: sql<boolean>`${reservations.id} IN (
            SELECT c.entity_id FROM data_import_changes c JOIN data_imports i ON i.id = c.import_id
            WHERE i.restaurant_id = ${restaurantId} AND c.kind = 'reservation'
          )`,
        })
        .from(reservations)
        .where(and(eq(reservations.restaurantId, restaurantId), inArray(reservations.date, reach.slice(i, i + 500))));
      for (const row of rows) book.add(row);
    }
    return book;
  }

  add(row: Booked): void {
    const day = this.byDate.get(row.date);
    if (day) day.push(row);
    else this.byDate.set(row.date, [row]);
  }

  /**
   * The reservation this guest already has at that time. One that was
   * cancelled or missed is none, except when an import brought it: the same
   * file imported again must not bring back what was cancelled here since.
   */
  existing(guestId: string, r: RowReservation): Booked | null {
    const then = (this.byDate.get(r.date) ?? []).filter((b) => b.guestId === guestId && b.time.slice(0, 5) === r.time);
    const over = (b: Booked) => b.status === "cancelled" || b.status === "no_show";
    return then.find((b) => !over(b)) ?? then.find((b) => b.imported) ?? null;
  }

  duration(r: RowReservation): number {
    return r.duration ?? turnoverMinutesFor(this.house, r.partySize);
  }

  /** The free tables for it, or none. */
  tablesFor(r: RowReservation): string[] {
    const { bufferMinutes } = this.house;
    const start = timeToMinutes(r.time);
    const near = datesInReach(r.date).flatMap((d) => this.byDate.get(d) ?? []).filter((b) => holdsTable(b.status));
    const now = rightNow(this.now);
    const free = findFreeTables(
      this.options(r.partySize),
      { start, end: start + this.duration(r) + bufferMinutes },
      relativeToDate(near, r.date),
      eventBlocksForDate(this.blocking, r.date),
      bufferMinutes,
      (table, slot) =>
        notFreeRightNow({ table, date: r.date, slot, bufferMinutes, turnoverMinutes: this.house.defaultTurnoverMinutes, now }),
    );
    return (free ?? []).map((t) => t.id);
  }
}
