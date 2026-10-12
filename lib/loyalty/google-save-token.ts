/**
 * The token that lets a link send a loyalty card to Google Wallet (S3CI-01).
 *
 * MF-01 (owner, 2026-10-12): a card goes to Google only when the guest taps
 * "Zu Google Wallet hinzufügen". The card mail links the google-save route,
 * and mail security scanners open links in incoming mail on their own, so a
 * plain GET of that address must not send anything. It answers a page with
 * the button instead; the button's address carries a token that only a page
 * rendered for the guest hands out (that page and the two card pages), and
 * only a GET with a valid, unused token sends the card and goes on to Google.
 *
 * A link and not a form: the site-wide policy `form-action 'self'`
 * (next.config.ts) also covers the redirect after a form post, so a form
 * could not lead on to Google, and the card page of /my lives on another
 * origin than the route.
 *
 * The token is signed with AUTH_SECRET and names the card, so it is of no use
 * for another card. It is valid for an hour and is used up by its first use
 * (a row in rate_limits, which the nightly prune clears); a second tap on the
 * same button gets the page with a fresh button.
 */
import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { googleWalletUrl } from "@/lib/restaurant-url";

export const GOOGLE_SAVE_TOKEN_MS = 60 * 60 * 1000;
/** The query parameter that carries the token. */
export const GOOGLE_SAVE_PARAM = "go";

function signature(cardId: string, expiresAt: number, nonce: string): string | null {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) return null;
  return createHmac("sha256", secret)
    .update(`google-save:${cardId.toLowerCase()}:${expiresAt}:${nonce}`)
    .digest("base64url");
}

/** A fresh token for this card, or null when the server has no secret to sign with. */
export function issueGoogleSaveToken(cardId: string, now: number = Date.now()): string | null {
  const expiresAt = now + GOOGLE_SAVE_TOKEN_MS;
  const nonce = randomBytes(9).toString("base64url");
  const sig = signature(cardId, expiresAt, nonce);
  return sig ? `${expiresAt}.${nonce}.${sig}` : null;
}

/** True for a genuine token of this card that has not expired. Does not use it up. */
export function googleSaveTokenValid(cardId: string, token: string | null | undefined, now: number = Date.now()): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [exp, nonce, sig] = parts;
  if (!/^\d{1,15}$/.test(exp) || !/^[A-Za-z0-9_-]{1,32}$/.test(nonce)) return false;
  const expiresAt = Number(exp);
  if (expiresAt <= now || expiresAt > now + GOOGLE_SAVE_TOKEN_MS) return false;
  const expected = signature(cardId, expiresAt, nonce);
  if (!expected) return false;
  const given = Buffer.from(sig);
  const wanted = Buffer.from(expected);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

/**
 * Checks the token and uses it up. True exactly once per genuine token; a
 * token that was used, has expired, or is not one of ours is false.
 */
export async function spendGoogleSaveToken(cardId: string, token: string | null | undefined): Promise<boolean> {
  if (!googleSaveTokenValid(cardId, token)) return false;
  const used = await rateLimitDb(`google-save:${token}`, 1, GOOGLE_SAVE_TOKEN_MS);
  return used.ok;
}

/**
 * The address of a "Zu Google Wallet hinzufügen" button: the google-save
 * route with a fresh token. Without a secret, the plain route, which answers
 * the page with the button.
 */
export function googleSaveButtonUrl(slug: string, cardId: string, opts: { relative?: boolean } = {}): string {
  const token = issueGoogleSaveToken(cardId);
  const base = opts.relative
    ? `/api/${slug}/loyalty/cards/${cardId}/google-save`
    : googleWalletUrl(slug, cardId);
  return token ? `${base}?${GOOGLE_SAVE_PARAM}=${encodeURIComponent(token)}` : base;
}
