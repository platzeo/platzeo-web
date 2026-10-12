/**
 * The token that lets the "Zu Google Wallet hinzufügen" button send a
 * loyalty card to Google Wallet (S3CI-01, S3CJ-01).
 *
 * MF-01 (owner, 2026-10-12): a card goes to Google only when the guest taps
 * the button. The card mail links the google-save route, and mail security
 * scanners open links in incoming mail on their own, and some follow the
 * links of the page they land on too. So no GET sends anything: every GET of
 * the route answers a page with the button. The button is no link: a script
 * posts the token to the route, which sends the card and answers Google's
 * save address, and the script then opens that address. A scanner that only
 * follows links never reaches the send.
 *
 * The token is handed out by a page rendered for the guest (that page and
 * the two card pages), is signed with AUTH_SECRET and names the card, so it
 * is of no use for another card. It is valid for an hour and is used up by
 * its first use (a row in rate_limits, which the nightly prune clears); a
 * post with a used or expired token gets a fresh one back and the guest taps
 * once more.
 */
import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { rateLimitDb } from "@/lib/api-rate-limit";

export const GOOGLE_SAVE_TOKEN_MS = 60 * 60 * 1000;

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
 * Where the button posts its token: the google-save route, as a path, so
 * that the post stays on the page's own origin (the card page of /my lives
 * on the root host, the route answers there as well).
 */
export function googleSaveEndpoint(slug: string, cardId: string): string {
  return `/api/${slug}/loyalty/cards/${cardId}/google-save`;
}
