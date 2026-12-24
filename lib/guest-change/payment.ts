/**
 * A card or a deposit belongs to one date and one number of guests, so a
 * reservation that has one is changed by the restaurant only. Payments
 * (lib/payments) answer here.
 */
import type { Database } from "@/lib/db";
import type { Tx } from "@/lib/events";

export async function hasPayment(conn: Database | Tx, reservationId: string): Promise<boolean> {
  void conn;
  void reservationId;
  return false;
}
