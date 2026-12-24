/** Guests of the public API: found by address or number, never listed as a whole. */
import { and, asc, eq, sql } from "drizzle-orm";
import type { V1Guest } from "@/lib/api-v1-schemas";
import { db } from "@/lib/db";
import { guests } from "@/lib/db/schema";
import { isSharedGuestEmail } from "@/lib/guest-placeholder";
import type { ApiContext } from "@/lib/permissions/authorize";
import { phoneDigits } from "@/lib/search";
import { guestProfilePayload } from "@/lib/webhook-payloads";

const MOST = 20;

const shown = (rows: (typeof guests.$inferSelect)[]): V1Guest[] =>
  rows.filter((row) => !isSharedGuestEmail(row.email)).map((row) => guestProfilePayload(row));

export async function loadV1Guest(ctx: ApiContext, id: string): Promise<V1Guest | null> {
  const rows = await db
    .select()
    .from(guests)
    .where(and(eq(guests.id, id), eq(guests.restaurantId, ctx.restaurantId)))
    .limit(1);
  return shown(rows)[0] ?? null;
}

export async function findV1Guests(ctx: ApiContext, by: { email: string } | { phone: string }): Promise<V1Guest[]> {
  const own = eq(guests.restaurantId, ctx.restaurantId);
  if ("email" in by) {
    return shown(await db.select().from(guests).where(and(own, eq(guests.email, by.email.toLowerCase()))).limit(1));
  }
  // The last digits are the same in every notation; the rest is compared
  // the way the guest search of the admin does it.
  const wanted = phoneDigits(by.phone);
  const rows = await db
    .select()
    .from(guests)
    .where(and(own, sql`right(regexp_replace(${guests.phone}, '\\D', '', 'g'), 5) = ${wanted.slice(-5)}`))
    .orderBy(asc(guests.createdAt), asc(guests.id));
  return shown(rows.filter((row) => phoneDigits(row.phone ?? "") === wanted)).slice(0, MOST);
}
