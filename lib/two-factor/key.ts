/**
 * The TOTP secrets are stored encrypted with AES-256-GCM under
 * TWO_FACTOR_KEY: 32 random bytes as base64 or 64 hex digits
 * (`openssl rand -base64 32`). It is a key of its own and not derived from
 * AUTH_SECRET, because that one gets rotated and every authenticator app
 * would have to be set up again.
 *
 * Without a usable key nobody can set up the second step, and accounts that
 * have it only get in with a backup code. The step is never skipped.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const VERSION = "v1";
let warnedAbout: string | null = null;

/** The key, or null when it is missing or not 32 bytes long. */
export function twoFactorKey(): Buffer | null {
  const raw = process.env.TWO_FACTOR_KEY?.trim() ?? "";
  const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (key.length === 32) return key;
  const problem = raw ? "TWO_FACTOR_KEY is not 32 bytes long" : "TWO_FACTOR_KEY is not set";
  if (warnedAbout !== problem) {
    warnedAbout = problem;
    console.error(
      `[two-factor] ${problem}: nobody can set up the two-factor login, and accounts that have it need a backup code.`,
    );
  }
  return null;
}

/** Bound to the account: a row copied to another account does not decrypt. */
export function encryptSecret(secret: Buffer, userId: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(`two-factor:${userId}`));
  const data = Buffer.concat([cipher.update(secret), cipher.final()]);
  return [VERSION, iv, cipher.getAuthTag(), data]
    .map((part) => (typeof part === "string" ? part : part.toString("base64url")))
    .join(".");
}

/** The secret, or null when the value was not made with this key for this account. */
export function decryptSecret(stored: string, userId: string, key: Buffer): Buffer | null {
  const [version, iv, tag, data] = stored.split(".");
  if (version !== VERSION || !iv || !tag || !data) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(`two-factor:${userId}`));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]);
  } catch {
    return null;
  }
}
