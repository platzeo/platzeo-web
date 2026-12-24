/**
 * Backup codes: ten per account, shown once, each good for one sign-in
 * without the authenticator app. Ten characters from an alphabet without
 * look-alikes (0/o, 1/l), so 50 bits; the hash is slow (scrypt) because a
 * copy of the table could otherwise be searched. The salt is the account id:
 * one computation checks a code against all ten.
 */
import { randomInt, scrypt } from "node:crypto";

export const BACKUP_CODE_COUNT = 10;
const LENGTH = 10;
const ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";

/** "k7m2p-9xqrt" */
export function newBackupCodes(): string[] {
  const codes = new Set<string>();
  while (codes.size < BACKUP_CODE_COUNT) {
    const chars = Array.from({ length: LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
    codes.add(`${chars.slice(0, LENGTH / 2)}-${chars.slice(LENGTH / 2)}`);
  }
  return [...codes];
}

/** The code as it is hashed, however it was typed, or null when it cannot be one. */
export function normaliseBackupCode(input: string): string | null {
  const code = input.toLowerCase().replace(/[^a-z0-9]/g, "");
  return code.length === LENGTH && [...code].every((c) => ALPHABET.includes(c)) ? code : null;
}

export function hashBackupCode(userId: string, normalised: string): Promise<string> {
  return new Promise((resolve, reject) => {
    scrypt(normalised, `two-factor-backup:${userId}`, 32, (err, key) =>
      err ? reject(err) : resolve(key.toString("hex")),
    );
  });
}
