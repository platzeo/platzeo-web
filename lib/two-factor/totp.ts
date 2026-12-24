/**
 * Time-based one-time passwords (RFC 6238) as every authenticator app
 * computes them: HMAC-SHA-1, 30 seconds, six digits. Only `node:crypto`.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const TOTP_PERIOD_S = 30;
export const TOTP_DIGITS = 6;
/** Steps accepted before and after the current one, for a clock that is off. */
export const TOTP_WINDOW = 1;

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** A fresh secret: 160 bits, the length RFC 4226 recommends. */
export function newTotpSecret(): Buffer {
  return randomBytes(20);
}

export function toBase32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function fromBase32(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of text.toUpperCase().replace(/[\s=-]/g, "")) {
    const index = BASE32.indexOf(char);
    if (index < 0) throw new Error("Not a base32 value");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
    value &= (1 << bits) - 1;
  }
  return Buffer.from(out);
}

/** The code of one 30-second step (RFC 4226, section 5.3). */
export function totpCode(
  secret: Buffer,
  step: number,
  { digits = TOTP_DIGITS, algorithm = "sha1" }: { digits?: number; algorithm?: "sha1" | "sha256" | "sha512" } = {},
): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac(algorithm, secret).update(counter).digest();
  const offset = mac[mac.length - 1] & 15;
  const number = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(number % 10 ** digits).padStart(digits, "0");
}

/** The step a moment lies in. */
export function totpStep(at: Date | number = Date.now()): number {
  return Math.floor(Number(at) / 1000 / TOTP_PERIOD_S);
}

/**
 * The step `code` belongs to, looking one step back and one ahead, or null.
 * Compares against every candidate, so the time taken says nothing.
 */
export function matchTotp(secret: Buffer, code: string, at: Date | number = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const given = Buffer.from(code);
  const now = totpStep(at);
  let match: number | null = null;
  for (let step = now - TOTP_WINDOW; step <= now + TOTP_WINDOW; step++) {
    if (step >= 0 && timingSafeEqual(given, Buffer.from(totpCode(secret, step)))) match = step;
  }
  return match;
}

/** What the QR code holds. The app shows issuer and account in its list. */
export function totpUri(secret: Buffer, account: string): string {
  const issuer = "Platzeo";
  const query = new URLSearchParams({
    secret: toBase32(secret),
    issuer,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_S),
  });
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?${query}`;
}
