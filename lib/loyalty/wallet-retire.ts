import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { guests, loyaltyCards, loyaltyPrograms } from "@/lib/db/schema";
import { upsertLoyaltyObject } from "@/lib/loyalty/google-pass";
import { isGoogleWalletConfigured } from "@/lib/loyalty/wallet-config";

/**
 * Take a guest's loyalty cards out of the wallets before the cards are
 * deleted (deleting a guest deletes their cards with them).
 *
 * Call it BEFORE the delete and await it: afterwards the rows this needs are
 * gone.
 *
 *  - Google Wallet: the pass object lives at Google and stays in the guest's
 *    wallet for ever unless it is told otherwise. Each object is set to
 *    INACTIVE, the state a blocked card has.
 *  - Apple Wallet: nothing can be done here. A pass on a phone only changes
 *    when the phone fetches it again, and once the card row is gone the web
 *    service answers 401 for its serial, which the phone treats as "keep
 *    what I have". Taking Apple passes back needs a record of deleted
 *    serials that keeps answering 410; that is not built.
 *
 * Without Google credentials this does nothing. It never throws: a wallet
 * that cannot be reached must not stop a guest from being deleted.
 *
 * Returns how many Google objects were set inactive.
 */
export async function retireWalletPassesOfGuest(guestId: string): Promise<number> {
  if (!isGoogleWalletConfigured()) return 0;
  let retired = 0;
  try {
    const rows = await db
      .select({ card: loyaltyCards, program: loyaltyPrograms, guest: guests })
      .from(loyaltyCards)
      .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
      .innerJoin(guests, eq(loyaltyCards.guestId, guests.id))
      .where(eq(loyaltyCards.guestId, guestId));
    for (const { card, program } of rows) {
      if (!card.googleObjectId || !program.googleClassId) continue;
      try {
        await upsertLoyaltyObject({
          classId: program.googleClassId,
          cardId: card.id,
          cardNumber: card.cardNumber,
          qrToken: card.qrToken,
          // The pass that stays behind carries no name.
          guestName: "",
          mode: program.mode,
          stampsRequired: program.stampsRequired,
          stampCount: card.stampCount,
          pointsBalance: card.pointsBalance,
          rewardTitle: program.rewardTitle,
          status: "blocked",
          expiresAt: card.expiresAt,
          unitNameSingular: program.unitNameSingular,
          unitNamePlural: program.unitNamePlural,
        });
        retired += 1;
      } catch (err) {
        console.error("[loyalty] could not retire Google Wallet object:", err);
      }
    }
  } catch (err) {
    console.error("[loyalty] retireWalletPassesOfGuest failed:", err);
  }
  return retired;
}
