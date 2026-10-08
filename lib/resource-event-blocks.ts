/**
 * Events that close the house for guests, as far as activities go.
 *
 * An event can block tables: all of them ("ganzes Haus") or a chosen few.
 * While the whole house is blocked there is no regular business, so no
 * activity can be booked online in that time either: a guest must not get
 * a confirmed billiard table for the evening of a private party. An event
 * that blocks only some tables leaves the activities open. Published or
 * not makes no difference, as for tables.
 *
 * Staff can still enter an activity booking for such a time by hand; this
 * is the rule of the public routes only.
 */
import { and, eq, gt, lt } from "drizzle-orm";
import { db } from "@/lib/db";
import { events, tables } from "@/lib/db/schema";

export interface HouseBlock {
  startsAt: Date;
  endsAt: Date;
}

/** Does this event block every table the restaurant has? */
export function blocksWholeHouse(
  event: { blockWholeHouse: boolean; blockedTableIds: string[] | null },
  activeTableIds: readonly string[],
): boolean {
  if (event.blockWholeHouse) return true;
  if (activeTableIds.length === 0) return false;
  const blocked = new Set(event.blockedTableIds ?? []);
  return activeTableIds.every((id) => blocked.has(id));
}

/** The whole-house blocks of a restaurant that touch [from, to). */
export async function loadHouseBlocks(restaurantId: string, from: Date, to: Date): Promise<HouseBlock[]> {
  const rows = await db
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
        lt(events.startsAt, to),
        gt(events.endsAt, from),
      ),
    );
  if (rows.length === 0) return [];
  // Only needed for an event that names its tables one by one.
  const activeTableIds = rows.every((r) => r.blockWholeHouse)
    ? []
    : (
        await db
          .select({ id: tables.id })
          .from(tables)
          .where(and(eq(tables.restaurantId, restaurantId), eq(tables.isActive, true)))
      ).map((t) => t.id);
  return rows
    .filter((r) => blocksWholeHouse(r, activeTableIds))
    .map((r) => ({ startsAt: r.startsAt, endsAt: r.endsAt }));
}

/** Does [startsAt, endsAt) touch one of the blocks? */
export function inHouseBlock(blocks: readonly HouseBlock[], startsAt: Date, endsAt: Date): boolean {
  return blocks.some((b) => startsAt < b.endsAt && endsAt > b.startsAt);
}
