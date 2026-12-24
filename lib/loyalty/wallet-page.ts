import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { guests, loyaltyCards, loyaltyPrograms, restaurants } from "@/lib/db/schema";
import { effectiveCardStatus, isUuid } from "@/lib/loyalty/card-state";
import { getLoyaltyStrings, resolveGuestLang, type LoyaltyGuestStrings } from "@/lib/loyalty/guest-i18n";
import { guestOrigin } from "@/lib/custom-domain/active";
import { appleWalletUrl, cardPageUrl, googleWalletUrl, restaurantOrigin } from "@/lib/restaurant-url";
import { currentSlugFor } from "@/lib/slug-redirects";
import { escapeHtml } from "@/lib/security";

/**
 * What the wallet links answer when there is no pass to hand out: a small
 * page in the restaurant's booking language that says so and leads back to
 * the card. Never a raw error and never a broken download.
 */

export type WalletName = "Apple Wallet" | "Google Wallet";

/** The restaurant's theme, as far as this page follows it. */
type PageTheme = "light" | "dark" | "auto";

function pageTheme(themeMode: string | null | undefined): PageTheme {
  return themeMode === "dark" || themeMode === "auto" ? themeMode : "light";
}

// The page a guest comes from (the card page) is dark at a restaurant with a
// dark theme; a white page in between is a flash in a dim room. Neutral
// colours: the restaurant's own palette is not loaded here.
const DARK_CSS =
  "html,body{background:#121416;color:#e2e3e6;}p{color:#c3c7cf;}a.btn{background:#e2e3e6;color:#121416;}";

function themeCss(theme: PageTheme): string {
  if (theme === "dark") return DARK_CSS;
  if (theme === "auto") return `@media (prefers-color-scheme: dark){${DARK_CSS}}`;
  return "";
}

export function walletMessagePage(opts: {
  status: number;
  lang: string | null | undefined;
  title: string;
  message: string;
  /** Address of the guest's card page, when the card exists. */
  cardUrl?: string;
  /** `restaurants.theme_mode`; light when not given. */
  themeMode?: string | null;
  /**
   * A main action above the way back to the card: the Google Wallet badge as
   * a button that posts `token` to `endpoint` by script and then opens the
   * address the answer names. Never a link (S3CJ-01).
   */
  action?: { endpoint: string; token: string; img: string; alt: string; width: number; height: number };
}): Response {
  const t = getLoyaltyStrings(opts.lang);
  const theme = pageTheme(opts.themeMode);
  const action = opts.action ? postButton(opts.action, t) : "";
  const link = opts.cardUrl
    ? `<p><a class="${opts.action ? "back" : "btn"}" href="${escapeHtml(opts.cardUrl)}">${escapeHtml(t.walletBackToCard)}</a></p>`
    : "";
  const html = `<!DOCTYPE html>
<html lang="${t.htmlLang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="color-scheme" content="${theme === "auto" ? "light dark" : theme}">
<title>${escapeHtml(opts.title)}</title>
<style>
  html,body{margin:0;padding:0;background:#f7f9fb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#191c1e;}
  main{max-width:32rem;margin:0 auto;padding:48px 24px;}
  h1{margin:0 0 12px;font-size:22px;font-weight:600;line-height:1.3;}
  p{margin:0 0 16px;font-size:16px;line-height:1.6;color:#43474e;}
  a.btn{display:inline-block;margin-top:8px;padding:12px 22px;background:#14422b;color:#fff;text-decoration:none;border-radius:6px;font-size:15px;font-weight:600;}
  button.badge{display:inline-block;margin:8px 0 0;padding:0;border:0;background:none;cursor:pointer;}
  button.badge:disabled{opacity:.6;cursor:progress;}
  button.badge img{display:block;height:54px;width:auto;}
  a.back{display:inline-block;padding:12px 0;color:inherit;font-size:16px;}
  ${themeCss(theme)}
</style>
</head>
<body>
<main>
  <h1>${escapeHtml(opts.title)}</h1>
  <p>${escapeHtml(opts.message)}</p>
  ${action}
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

/** JSON for a script inside the page: no `<` that could close the script element. */
function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

/**
 * The Google Wallet badge as a button. A click posts the token to the
 * route; on success the answer names Google's save address and the page
 * goes there (a top-level navigation, which `form-action` does not cover).
 * A used token comes back with a fresh one and a sentence; a refusal names
 * the page that says why.
 */
function postButton(
  action: NonNullable<Parameters<typeof walletMessagePage>[0]["action"]>,
  t: LoyaltyGuestStrings,
): string {
  const config = scriptJson({
    endpoint: action.endpoint,
    token: action.token,
    tapAgain: t.walletGoogleTapAgain,
    offline: t.walletGoogleOffline,
  });
  return `<p><button type="button" class="badge" id="wallet-save"><img src="${escapeHtml(action.img)}" alt="${escapeHtml(action.alt)}" width="${action.width}" height="${action.height}"></button></p>
  <p id="wallet-save-note" role="alert" hidden></p>
  <noscript><p>${escapeHtml(t.walletGoogleNoScript)}</p></noscript>
  <script>
  (function () {
    var c = ${config};
    var button = document.getElementById("wallet-save");
    var note = document.getElementById("wallet-save-note");
    function say(text) { note.textContent = text; note.hidden = false; button.disabled = false; }
    button.addEventListener("click", function () {
      if (button.disabled) return;
      button.disabled = true;
      note.hidden = true;
      fetch(c.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: c.token }),
        credentials: "same-origin",
      }).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (body) {
          if (res.ok && body.url) { window.location.assign(body.url); return; }
          if (body.page) { window.location.assign(body.page); return; }
          // 409 (used token) and 502 (failed send) both carry a fresh token,
          // so the next tap goes through (S3CK-02).
          if (body.token) c.token = body.token;
          say(body.error || (body.token ? c.tapAgain : c.offline));
        });
      }).catch(function () { say(c.offline); });
    });
  })();
  </script>`;
}

/** The card a wallet link is about, with what the pass needs. */
export async function loadWalletCard(slug: string, id: string) {
  const [restaurant] = await db
    .select({
      id: restaurants.id,
      bookingLanguage: restaurants.bookingLanguage,
      themeMode: restaurants.themeMode,
    })
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);
  const lang = resolveGuestLang(restaurant?.bookingLanguage);
  // The restaurant's theme, also when there is no card: the pages for an
  // unknown card and for a pass that could not be made follow it too.
  const themeMode = restaurant?.themeMode ?? null;
  if (!restaurant || !isUuid(id)) return { lang, themeMode, row: null };

  const [row] = await db
    .select({ card: loyaltyCards, program: loyaltyPrograms, restaurant: restaurants, guest: guests })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .innerJoin(restaurants, eq(loyaltyPrograms.restaurantId, restaurants.id))
    .innerJoin(guests, eq(loyaltyCards.guestId, guests.id))
    .where(and(eq(loyaltyCards.id, id), eq(restaurants.id, restaurant.id)))
    .limit(1);
  return { lang, themeMode, row: row ?? null };
}

/**
 * A wallet button of a card mail sent before the restaurant changed its
 * address: the same button under the new address while the old one still
 * redirects (lib/slug-redirects.ts), temporary like the page redirects. Only
 * for a slug that is no restaurant's any more; the new address checks the
 * card as usual. Null when there is nothing to redirect to (ACF-04).
 */
export async function walletLinkOfOldSlug(
  slug: string,
  id: string,
  wallet: "apple" | "google",
): Promise<Response | null> {
  if (!isUuid(id)) return null;
  const current = await currentSlugFor(slug);
  if (!current) return null;
  const origin = await guestOrigin(current);
  const location = wallet === "apple" ? appleWalletUrl(origin, current, id) : googleWalletUrl(origin, current, id);
  return new Response(null, { status: 307, headers: { Location: location, "Cache-Control": "no-store" } });
}

/**
 * The checks both wallet routes share, in the order a guest should hear
 * about them: is there a card, is it usable, can this server make the pass.
 * Returns the page to answer with, or null when the pass may be produced.
 */
export async function walletRefusal(opts: {
  wallet: WalletName;
  configured: boolean;
  slug: string;
  lang: string;
  /** `themeMode` of `loadWalletCard`: the restaurant's theme, with or without a card. */
  themeMode?: string | null;
  row: {
    card: { id: string; status: string; expiresAt: Date | null };
    /** Present on what `loadWalletCard` returns; gives the page its theme. */
    restaurant?: { themeMode: string | null };
  } | null;
}): Promise<Response | null> {
  const t: LoyaltyGuestStrings = getLoyaltyStrings(opts.lang);
  if (!opts.row) {
    return walletMessagePage({
      status: 404,
      lang: opts.lang,
      title: t.walletCardMissingTitle,
      message: t.walletCardMissingBody,
      themeMode: opts.themeMode,
    });
  }
  const cardId = opts.row.card.id;
  const cardUrl = async () => cardPageUrl(await guestOrigin(opts.slug), cardId);
  const themeMode = opts.row.restaurant?.themeMode ?? opts.themeMode;
  // A blocked card, and one whose date has passed whatever its status says.
  if (effectiveCardStatus(opts.row.card) !== "active") {
    return walletMessagePage({
      status: 403,
      lang: opts.lang,
      title: t.walletCardInactiveTitle,
      message: t.walletCardInactiveBody(opts.wallet),
      cardUrl: await cardUrl(),
      themeMode,
    });
  }
  if (!opts.configured) {
    return walletMessagePage({
      status: 404,
      lang: opts.lang,
      title: t.walletUnavailableTitle(opts.wallet),
      message: t.walletUnavailableBody(opts.wallet),
      cardUrl: await cardUrl(),
      themeMode,
    });
  }
  return null;
}

/**
 * What every GET of a google-save address answers (the link in the card
 * mail, opened by the guest or by a mail scanner): the "Zu Google Wallet
 * hinzufügen" button and the way back to the card. Nothing has gone to
 * Google; only the button's post does that (MF-01, S3CI-01, S3CJ-01).
 * Status 200 so that a mail scanner sees an ordinary page.
 */
export async function googleSaveConfirmPage(opts: {
  lang: string;
  slug: string;
  cardId: string;
  /** Where the button posts (googleSaveEndpoint). */
  endpoint: string;
  /** A fresh token for the button (lib/loyalty/google-save-token.ts). */
  token: string;
  themeMode?: string | null;
}): Promise<Response> {
  const t = getLoyaltyStrings(opts.lang);
  return walletMessagePage({
    status: 200,
    lang: opts.lang,
    title: t.walletGoogleConfirmTitle,
    message: t.walletGoogleConfirmBody,
    cardUrl: cardPageUrl(await guestOrigin(opts.slug), opts.cardId),
    themeMode: opts.themeMode,
    action: {
      endpoint: opts.endpoint,
      token: opts.token,
      img: "/logos/wallet-badges/add-to-google-wallet.svg",
      alt: t.googleAlt,
      width: 195,
      height: 54,
    },
  });
}

export async function walletFailedPage(
  wallet: WalletName,
  lang: string,
  slug: string,
  cardId?: string,
  /** `restaurants.theme_mode`, when the restaurant was read before the failure. */
  themeMode?: string | null,
): Promise<Response> {
  const t = getLoyaltyStrings(lang);
  // This page answers a failure, so it must not be the next one.
  const origin = await guestOrigin(slug).catch(() => restaurantOrigin(slug));
  return walletMessagePage({
    status: 502,
    lang,
    title: t.walletFailedTitle(wallet),
    message: t.walletFailedBody,
    cardUrl: cardId ? cardPageUrl(origin, cardId) : undefined,
    themeMode,
  });
}
