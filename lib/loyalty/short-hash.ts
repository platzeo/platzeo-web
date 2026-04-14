import crypto from "node:crypto";

// Crockford Base32 alphabet - omits I, L, O, U to avoid ambiguity.
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

function toCrockford(bytes: Buffer, length: number): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += CROCKFORD[(value >>> (bits - 5)) & 0x1f];
      bits -= 5;
    }
    if (out.length >= length) break;
  }
  return out.slice(0, length);
}

function cleanName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ß/g, "ss")
    .replace(/[^a-zA-Z0-9]/g, "")
    .toUpperCase();
}

/**
 * Deterministically derive a 6-char [A-Z0-9] code from a restaurant.
 *
 * First 3 chars: letters from the restaurant name (padded from hash if name
 * is too short). Last 3 chars: Crockford-Base32 HMAC of the id keyed with
 * the platform secret, so the suffix isn't guessable without the secret.
 *
 * Deterministic - calling with the same (name, id) always returns the same
 * code. Callers should still collision-check against existing stored slugs
 * and walk forward on the hash if they find a conflict.
 */
export function restaurantShortHash(name: string, restaurantId: string, secret: string): string {
  const cleaned = cleanName(name);
  const hmac = crypto.createHmac("sha256", secret).update(restaurantId).digest();
  const suffix = toCrockford(hmac, 6);

  let prefix = cleaned.slice(0, 3);
  if (prefix.length < 3) {
    prefix = (prefix + suffix).slice(0, 3);
  }
  return (prefix + suffix).slice(0, 6);
}

/**
 * Walk forward through the HMAC output until we land on a slug that passes
 * `isUnique`. Used on first activation of a loyalty program to resolve the
 * (very unlikely) collision with another restaurant's slug.
 */
export async function findUniqueShortHash(
  name: string,
  restaurantId: string,
  secret: string,
  isUnique: (candidate: string) => Promise<boolean>
): Promise<string> {
  const cleaned = cleanName(name);
  const prefix = cleaned.slice(0, 3).padEnd(3, "X");

  const seed = crypto.createHmac("sha256", secret).update(restaurantId).digest();
  for (let attempt = 0; attempt < 32; attempt++) {
    const round = crypto.createHash("sha256").update(seed).update(Buffer.from([attempt])).digest();
    const suffix = toCrockford(round, 6);
    const candidate = (prefix + suffix).slice(0, 6);
    if (await isUnique(candidate)) return candidate;
  }
  throw new Error(`Could not find unique short hash for ${name} (${restaurantId})`);
}

/**
 * Random Crockford-Base32 chunk used as the checksum component of a card
 * number. Not cryptographic - purely for human-readable disambiguation.
 */
export function cardNumberSuffix(length = 4): string {
  const bytes = crypto.randomBytes(Math.ceil(length * 5 / 8));
  return toCrockford(bytes, length);
}

/**
 * Opaque token for the QR code / URL. ~43 chars, URL-safe.
 */
export function loyaltyQrToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}
