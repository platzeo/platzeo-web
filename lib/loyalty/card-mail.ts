import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { guests, loyaltyCards, loyaltyPrograms, restaurants } from "@/lib/db/schema";
import { DEFAULT_TIMEZONE } from "@/lib/dates";
import { guestTyped } from "@/lib/email/guest-typed";
import { loyaltyCardIssuedMail } from "@/lib/email";
import type { MailMessage } from "@/lib/email/transport";
import { shortGuestName } from "@/lib/events/diff";
import { queueGuestMail } from "@/lib/events/mail/guest-queue";
import { cardBalance, effectiveCardStatus } from "@/lib/loyalty/card-state";
import { formatGuestDay, getLoyaltyStrings, guestUnitNames, resolveGuestLang } from "@/lib/loyalty/guest-i18n";
import { walletAvailability } from "@/lib/loyalty/wallet-config";
import { guestOrigin } from "@/lib/custom-domain/active";
import { appleWalletUrl, cardPageUrl, googleWalletUrl } from "@/lib/restaurant-url";

async function loadCard(cardId: string) {
  const [row] = await db
    .select({ card: loyaltyCards, program: loyaltyPrograms, restaurant: restaurants, guest: guests })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .innerJoin(restaurants, eq(loyaltyPrograms.restaurantId, restaurants.id))
    .innerJoin(guests, eq(loyaltyCards.guestId, guests.id))
    .where(eq(loyaltyCards.id, cardId))
    .limit(1);
  return row ?? null;
}

/**
 * Queues the mail that brings a guest their card (lib/events/mail/
 * guest-drain.ts sends it): in the transaction that issues the card
 * (issueCard), and when staff send it again.
 */
export async function queueCardMail(
  conn: Parameters<typeof queueGuestMail>[0],
  card: { id: string; restaurantId: string },
  opts: { selfSignup?: boolean } = {},
): Promise<void> {
  await queueGuestMail(conn, {
    kind: "loyalty.card",
    restaurantId: card.restaurantId,
    entityId: card.id,
    // Staff may send it as often as a guest asks for it.
    moment: new Date(),
    payload: opts.selfSignup ? { selfSignup: true } : {},
  });
}

/**
 * The mail with the card, as the card is now. One place decides what it
 * says, however it was caused:
 *
 *  - the language is the restaurant's booking language;
 *  - the greeting uses the name stored for the guest, not what was typed
 *    into a form just now;
 *  - wallet buttons appear only when this server can produce the pass;
 *  - a blocked card says so.
 */
export async function cardMail(
  cardId: string,
  opts: { selfSignup?: boolean } = {},
): Promise<{ email: string; label: string; message: () => Promise<MailMessage> } | null> {
  const row = await loadCard(cardId);
  if (!row) return null;
  const { card, program, restaurant, guest } = row;

  const origin = await guestOrigin(restaurant.slug);
  const lang = resolveGuestLang(restaurant.bookingLanguage);
  const t = getLoyaltyStrings(lang);
  const wallet = walletAvailability();
  const status = effectiveCardStatus(card);
  const usable = status === "active";

  return {
    email: guest.email,
    label: shortGuestName(guest),
    message: () =>
      loyaltyCardIssuedMail({
        lang,
        // The id gives the mail the restaurant's colour and logo; the address
        // is where an answer goes.
        restaurantId: restaurant.id,
        restaurantEmail: restaurant.email,
        email: guest.email,
        firstName: guestTyped(guest.firstName),
        restaurantName: restaurant.name,
        cardNumber: card.cardNumber,
        cardUrl: cardPageUrl(origin, card.id),
        appleWalletUrl: usable && wallet.apple ? appleWalletUrl(origin, restaurant.slug, card.id) : undefined,
        googleWalletUrl: usable && wallet.google ? googleWalletUrl(origin, restaurant.slug, card.id) : undefined,
        rewardTitle: program.rewardTitle ?? "",
        balance: t.balance(cardBalance(card, program), guestUnitNames(program, lang)),
        validUntil: card.expiresAt ? formatGuestDay(card.expiresAt, lang, DEFAULT_TIMEZONE) : undefined,
        selfSignup: opts.selfSignup,
        blocked: status === "blocked",
      }),
  };
}
