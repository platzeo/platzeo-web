/**
 * The database side of lib/table-name.ts: is a name still free in this
 * restaurant?
 */
import { and, eq, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import { tables } from "@/lib/db/schema";
import { sameTableName } from "@/lib/table-name";

/**
 * Whether another table of the restaurant already has this name.
 * `exceptTableId`: the table being renamed does not collide with itself.
 * The names are compared here, not in SQL: `lower()` in Postgres depends on
 * the locale of the database and leaves umlauts alone under "C".
 */
export async function tableNameTaken(
  restaurantId: string,
  name: string,
  exceptTableId?: string,
): Promise<boolean> {
  const rows = await db
    .select({ name: tables.name })
    .from(tables)
    .where(
      and(
        eq(tables.restaurantId, restaurantId),
        exceptTableId ? ne(tables.id, exceptTableId) : undefined,
      ),
    );
  return rows.some((row) => sameTableName(row.name, name));
}

/**
 * Whether giving table `tableId` the name `name` collides with another
 * table. Saving a table under the name it already has never does, also not
 * for two tables that were given the same name before this rule existed.
 */
export async function tableRenameCollides(
  restaurantId: string,
  tableId: string,
  name: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: tables.id, name: tables.name })
    .from(tables)
    .where(eq(tables.restaurantId, restaurantId));
  const own = rows.find((row) => row.id === tableId);
  if (own && sameTableName(own.name, name)) return false;
  return rows.some((row) => row.id !== tableId && sameTableName(row.name, name));
}
