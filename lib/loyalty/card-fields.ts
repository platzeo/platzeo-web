import type { loyaltyCards } from "@/lib/db/schema";
import { effectiveCardStatus } from "@/lib/loyalty/card-state";

type CardRow = typeof loyaltyCards.$inferSelect;

/** The card without credentials: safe for every role that may read cards. */
export function cardFields(card: CardRow, now: Date = new Date()) {
  return {
    id: card.id,
    cardNumber: card.cardNumber,
    stampCount: card.stampCount,
    pointsBalance: card.pointsBalance,
    redeemedCount: card.redeemedCount,
    status: card.status,
    /** The status to show: a card past its date is "expired" whatever the row says. */
    effectiveStatus: effectiveCardStatus(card, now),
    issuedAt: card.issuedAt,
    lastUsedAt: card.lastUsedAt,
    expiresAt: card.expiresAt,
    adminNotes: card.adminNotes,
    guestId: card.guestId,
  };
}

export type StaffCardFields = ReturnType<typeof cardFields>;
