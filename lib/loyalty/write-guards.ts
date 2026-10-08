import { and, eq } from "drizzle-orm";
import type { Database } from "@/lib/db";
import { loyaltyCards, loyaltyPrograms } from "@/lib/db/schema";

/**
 * Shared pieces for the staff-side balance writes (adjust / redeem).
 *
 * Both routes run inside `db.transaction`, lock the card row with
 * `FOR UPDATE`, validate, write, and insert the ledger row - throwing a
 * `LoyaltyWriteError` rolls the transaction back and maps to an HTTP
 * status in the route.
 */
export class LoyaltyWriteError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "LoyaltyWriteError";
    this.status = status;
  }
}

/** Map a LoyaltyWriteError to a JSON response; returns null for other errors. */
export function loyaltyWriteErrorResponse(err: unknown): Response | null {
  if (err instanceof LoyaltyWriteError) {
    return Response.json({ error: err.message }, { status: err.status });
  }
  return null;
}

/** 409 unless the card is active and not past its expiry date. */
export function assertCardUsable(card: { status: string; expiresAt: Date | null }): void {
  const expired = "Diese Karte ist abgelaufen. Mit einem neuen Ablaufdatum kann sie wieder verwendet werden.";
  if (card.status === "expired") throw new LoyaltyWriteError(409, expired);
  if (card.status !== "active") {
    throw new LoyaltyWriteError(409, "Diese Karte ist gesperrt. Bitte zuerst freigeben.");
  }
  if (card.expiresAt && card.expiresAt.getTime() < Date.now()) {
    throw new LoyaltyWriteError(409, expired);
  }
}

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * Load card + program scoped to the caller's restaurant and lock the card
 * row for the rest of the transaction. Throws 404 when not found.
 */
export async function lockCardForUpdate(tx: Tx, cardId: string, restaurantId: string) {
  const [row] = await tx
    .select({ card: loyaltyCards, program: loyaltyPrograms })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .where(and(eq(loyaltyCards.id, cardId), eq(loyaltyPrograms.restaurantId, restaurantId)))
    .limit(1)
    .for("update", { of: loyaltyCards });
  if (!row) throw new LoyaltyWriteError(404, "Diese Karte gibt es nicht (mehr).");
  return row;
}
