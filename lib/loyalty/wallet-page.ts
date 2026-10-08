import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { guests, loyaltyCards, loyaltyPrograms, restaurants } from "@/lib/db/schema";
import { effectiveCardStatus, isUuid } from "@/lib/loyalty/card-state";
import { getLoyaltyStrings, resolveGuestLang, type LoyaltyGuestStrings } from "@/lib/loyalty/guest-i18n";
import { cardPageUrl } from "@/lib/restaurant-url";
import { escapeHtml } from "@/lib/security";

/**
 * What the wallet links answer when there is no pass to hand out: a small
 * page in the restaurant's booking language that says so and leads back to
 * the card. Never a raw error and never a broken download.
 */

export type WalletName = "Apple Wallet" | "Google Wallet";

export function walletMessagePage(opts: {
  status: number;
  lang: string | null | undefined;
  title: string;
  message: string;
  /** Address of the guest's card page, when the card exists. */
  cardUrl?: string;
}): Response {
  const t = getLoyaltyStrings(opts.lang);
  const link = opts.cardUrl
    ? `<p><a class="btn" href="${escapeHtml(opts.cardUrl)}">${escapeHtml(t.walletBackToCard)}</a></p>`
    : "";
  const html = `<!DOCTYPE html>
<html lang="${t.htmlLang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${escapeHtml(opts.title)}</title>
<style>
  html,body{margin:0;padding:0;background:#f7f9fb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#191c1e;}
  main{max-width:32rem;margin:0 auto;padding:48px 24px;}
  h1{margin:0 0 12px;font-size:22px;font-weight:600;line-height:1.3;}
  p{margin:0 0 16px;font-size:16px;line-height:1.6;color:#43474e;}
  a.btn{display:inline-block;margin-top:8px;padding:12px 22px;background:#14422b;color:#fff;text-decoration:none;border-radius:6px;font-size:15px;font-weight:600;}
</style>
</head>
<body>
<main>
  <h1>${escapeHtml(opts.title)}</h1>
  <p>${escapeHtml(opts.message)}</p>
  ${link}
</main>
</body>
</html>`;
  return new Response(html, {
    status: opts.status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

/** The card a wallet link is about, with what the pass needs. */
export async function loadWalletCard(slug: string, id: string) {
  const [restaurant] = await db
    .select({ id: restaurants.id, bookingLanguage: restaurants.bookingLanguage })
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);
  const lang = resolveGuestLang(restaurant?.bookingLanguage);
  if (!restaurant || !isUuid(id)) return { lang, row: null };

  const [row] = await db
    .select({ card: loyaltyCards, program: loyaltyPrograms, restaurant: restaurants, guest: guests })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .innerJoin(restaurants, eq(loyaltyPrograms.restaurantId, restaurants.id))
    .innerJoin(guests, eq(loyaltyCards.guestId, guests.id))
    .where(and(eq(loyaltyCards.id, id), eq(restaurants.id, restaurant.id)))
    .limit(1);
  return { lang, row: row ?? null };
}

/**
 * The checks both wallet routes share, in the order a guest should hear
 * about them: is there a card, is it usable, can this server make the pass.
 * Returns the page to answer with, or null when the pass may be produced.
 */
export function walletRefusal(opts: {
  wallet: WalletName;
  configured: boolean;
  slug: string;
  lang: string;
  row: { card: { id: string; status: string; expiresAt: Date | null } } | null;
}): Response | null {
  const t: LoyaltyGuestStrings = getLoyaltyStrings(opts.lang);
  if (!opts.row) {
    return walletMessagePage({
      status: 404,
      lang: opts.lang,
      title: t.walletCardMissingTitle,
      message: t.walletCardMissingBody,
    });
  }
  const cardUrl = cardPageUrl(opts.slug, opts.row.card.id);
  // A blocked card, and one whose date has passed whatever its status says.
  if (effectiveCardStatus(opts.row.card) !== "active") {
    return walletMessagePage({
      status: 403,
      lang: opts.lang,
      title: t.walletCardInactiveTitle,
      message: t.walletCardInactiveBody(opts.wallet),
      cardUrl,
    });
  }
  if (!opts.configured) {
    return walletMessagePage({
      status: 404,
      lang: opts.lang,
      title: t.walletUnavailableTitle(opts.wallet),
      message: t.walletUnavailableBody(opts.wallet),
      cardUrl,
    });
  }
  return null;
}

export function walletFailedPage(wallet: WalletName, lang: string, slug: string, cardId?: string): Response {
  const t = getLoyaltyStrings(lang);
  return walletMessagePage({
    status: 502,
    lang,
    title: t.walletFailedTitle(wallet),
    message: t.walletFailedBody,
    cardUrl: cardId ? cardPageUrl(slug, cardId) : undefined,
  });
}
