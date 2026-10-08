/**
 * Ownership checks for ids that arrive in a request body.
 *
 * An id from the URL is checked by the query that loads the row
 * (`where id = … and restaurant_id = ctx.restaurantId`). An id inside a body
 * (an area for a table, a category for a resource, tables an event blocks) is
 * stored as a reference, so it has to be checked before the write. A foreign
 * id is answered like an unknown one.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import { db } from "@/lib/db";
import { isUuid } from "./access";

type RestaurantOwnedTable = PgTable & { id: AnyPgColumn; restaurantId: AnyPgColumn };

/**
 * True when every id is a row of `table` that belongs to the restaurant.
 * null, undefined and an empty list are fine (nothing to check).
 *
 *   if (!(await belongsToRestaurant(areas, data.areaId, ctx.restaurantId))) {
 *     return Response.json({ error: "Bereich nicht gefunden" }, { status: 400 });
 *   }
 */
export async function belongsToRestaurant(
  table: RestaurantOwnedTable,
  ids: string | null | undefined | readonly (string | null | undefined)[],
  restaurantId: string,
): Promise<boolean> {
  const list = (Array.isArray(ids) ? ids : [ids]).filter(
    (id): id is string => id !== null && id !== undefined && id !== "",
  );
  if (list.length === 0) return true;
  const unique = [...new Set(list)];
  if (!unique.every(isUuid)) return false;
  const rows = await db
    .select({ id: table.id })
    .from(table)
    .where(and(inArray(table.id, unique), eq(table.restaurantId, restaurantId)));
  return rows.length === unique.length;
}
