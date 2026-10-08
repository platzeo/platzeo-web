import { sql } from "drizzle-orm";

/**
 * Held by everything that gives an area of this restaurant a name, until its
 * transaction ends. The check "is the name free" and the write are two
 * statements; without the lock two requests at the same moment both found the
 * name free and both wrote it (V2M-D3). There is no unique index on the
 * names: existing rows may hold duplicates.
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
