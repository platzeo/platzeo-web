/**
 * A card or a deposit belongs to one date and one number of guests, so a
 * reservation that has one is changed by the restaurant only.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "@/lib/db";
import { guestPayments } from "@/lib/db/schema";
import type { Tx } from "@/lib/events";
import { LIVE_PAYMENTS } from "@/lib/payments/store";

export async function hasPayment(conn: Database | Tx, reservationId: string): Promise<boolean> {
  const [row] = await conn
    .select({ id: guestPayments.id })
    .from(guestPayments)
    .where(
      and(
        eq(guestPayments.subjectType, "reservation"),
        eq(guestPayments.subjectId, reservationId),
        inArray(guestPayments.status, [...LIVE_PAYMENTS]),
      ),
    )
    .limit(1);
  return !!row;
}
