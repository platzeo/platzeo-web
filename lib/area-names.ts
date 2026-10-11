import { sql, type SQL, type AnyColumn } from "drizzle-orm";
import { isUniqueViolation } from "@/lib/api-errors";

/**
 * Held by everything that gives an area of this restaurant a name, until its
 * transaction ends. The check "is the name free" and the write are two
 * statements; without the lock two requests at the same moment both found the
 * name free and both wrote it (V2M-D3). Since migration 0068 a unique index
 * on (restaurant_id, lower(btrim(name))) holds the same rule in the database,
 * for areas and for tags.
 */
export function areaNamesLock(restaurantId: string) {
  return sql`select pg_advisory_xact_lock(hashtext(${`area-names:${restaurantId}`}::text))`;
}

/**
 * The same for the tags of a restaurant (S2RA-2): held by a new tag and by a
 * rename, from the check of the name to the write.
 */
export function tagNamesLock(restaurantId: string) {
  return sql`select pg_advisory_xact_lock(hashtext(${`tag-names:${restaurantId}`}::text))`;
}

/**
 * A name as the unique indexes compare it (0068): without case and without
 * surrounding spaces, the same function on both sides. Comparing with a
 * name lowered in JavaScript let a few names through the check that the
 * index then refused (Greek final sigma, for one).
 */
export function sameName(column: AnyColumn, name: string): SQL {
  return sql`lower(btrim(${column})) = lower(btrim(${name}))`;
}

/**
 * Runs the check and the write; a clash with the unique index of the names
 * that the check did not see is answered as a taken name, never as a 500.
 */
export async function takenOnClash<T>(write: () => Promise<T>): Promise<T | "taken"> {
  try {
    return await write();
  } catch (err) {
    if (isUniqueViolation(err)) return "taken";
    throw err;
  }
}
