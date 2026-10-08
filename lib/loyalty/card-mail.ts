import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { guests, loyaltyCards, loyaltyPrograms, restaurants } from "@/lib/db/schema";
import { DEFAULT_TIMEZONE } from "@/lib/dates";
import { sendLoyaltyCardIssuedEmail } from "@/lib/email";
import { cardBalance, effectiveCardStatus } from "@/lib/loyalty/card-state";
import { formatGuestDay, getLoyaltyStrings, guestUnitNames, resolveGuestLang } from "@/lib/loyalty/guest-i18n";
import { walletAvailability } from "@/lib/loyalty/wallet-config";
import { appleWalletUrl, cardPageUrl, googleWalletUrl } from "@/lib/restaurant-url";

/**
 * The mail that brings a guest their card: after the public sign-up, after
 * staff issue a card, and when staff send it again. One place decides what
 * it says, so all three agree:
 *
 *  - the language is the restaurant's booking language;
 *  - the greeting uses the name stored for the guest, not what was typed
 *    into a form just now;
 *  - wallet buttons appear only when this server can produce the pass;
 *  - a blocked card says so.
 *
 * Returns whether the mail was handed to the transport. The transport logs
 * and swallows its own failures, so `true` means "no hard error".
 */
export async function sendCardMail(
  cardId: string,
  opts: { selfSignup?: boolean } = {},
): Promise<{ sent: boolean; reason?: "not_found" | "no_email" | "failed" }> {
  const [row] = await db
    .select({ card: loyaltyCards, program: loyaltyPrograms, restaurant: restaurants, guest: guests })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .innerJoin(restaurants, eq(loyaltyPrograms.restaurantId, restaurants.id))
    .innerJoin(guests, eq(loyaltyCards.guestId, guests.id))
    .where(eq(loyaltyCards.id, cardId))
    .limit(1);
  if (!row) return { sent: false, reason: "not_found" };
  const { card, program, restaurant, guest } = row;
  if (!guest.email) return { sent: false, reason: "no_email" };

  const lang = resolveGuestLang(restaurant.bookingLanguage);
  const t = getLoyaltyStrings(lang);
  const wallet = walletAvailability();
  const status = effectiveCardStatus(card);
  const usable = status === "active";

  try {
    await sendLoyaltyCardIssuedEmail({
      lang,
      // The id gives the mail the restaurant's colour and logo; the address
      // is where an answer goes. Both were missing, so the card mail looked
      // like platzeo and an answer went to the no-reply sender.
      restaurantId: restaurant.id,
      restaurantEmail: restaurant.email,
      email: guest.email,
      firstName: guest.firstName,
      restaurantName: restaurant.name,
      cardNumber: card.cardNumber,
      cardUrl: cardPageUrl(restaurant.slug, card.id),
      appleWalletUrl: usable && wallet.apple ? appleWalletUrl(restaurant.slug, card.id) : undefined,
      googleWalletUrl: usable && wallet.google ? googleWalletUrl(restaurant.slug, card.id) : undefined,
      rewardTitle: program.rewardTitle ?? "",
      balance: t.balance(cardBalance(card, program), guestUnitNames(program, lang)),
      validUntil: card.expiresAt ? formatGuestDay(card.expiresAt, lang, DEFAULT_TIMEZONE) : undefined,
      selfSignup: opts.selfSignup,
      blocked: status === "blocked",
    });
    return { sent: true };
  } catch (err) {
    console.error("[loyalty] card mail failed:", err);
    return { sent: false, reason: "failed" };
  }
}
