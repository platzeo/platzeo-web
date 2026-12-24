/**
 * The second step of an account in the database: setting it up, checking a
 * code, new backup codes, switching it off.
 *
 * Every change bumps the account's session version, so all browser sessions
 * end; the route that made the change carries its own session over
 * (`keepCurrentSession` in lib/auth.ts). Paired staff devices stay signed in,
 * except after a reset by the platform (`resetTwoFactor` in lib/account.ts):
 * the lost phone may be one of them.
 */
import { and, eq, isNull, isNotNull, lt, or, sql } from "drizzle-orm";
import { db, type Database } from "@/lib/db";
import { passwordResetTokens, twoFactorBackupCodes, userTwoFactor, users } from "@/lib/db/schema";
import { clearRateLimits, isLoginAddressKnown, rateLimitDb } from "@/lib/api-rate-limit";
import { isClientAddressKnown } from "@/lib/security";
import { hashBackupCode, newBackupCodes, normaliseBackupCode } from "./backup-codes";
import { decryptSecret, encryptSecret, twoFactorKey } from "./key";
import { matchTotp, newTotpSecret } from "./totp";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** Purpose of the challenge rows in password_reset_tokens (challenge.ts). */
export const CHALLENGE_PURPOSE = "two_factor";

/** Whether signing in to the account needs a second step. */
export async function hasTwoFactor(userId: string): Promise<boolean> {
  const [row] = await db
    .select({ userId: userTwoFactor.userId })
    .from(userTwoFactor)
    .where(and(eq(userTwoFactor.userId, userId), isNotNull(userTwoFactor.enabledAt)))
    .limit(1);
  return !!row;
}

export type TwoFactorState = { enabledAt: Date | null; backupCodesLeft: number };

export async function twoFactorState(userId: string): Promise<TwoFactorState> {
  const [row] = await db
    .select({ enabledAt: userTwoFactor.enabledAt })
    .from(userTwoFactor)
    .where(eq(userTwoFactor.userId, userId))
    .limit(1);
  if (!row?.enabledAt) return { enabledAt: null, backupCodesLeft: 0 };
  return { enabledAt: row.enabledAt, backupCodesLeft: await backupCodesLeft(userId) };
}

async function backupCodesLeft(userId: string): Promise<number> {
  return db.$count(
    twoFactorBackupCodes,
    and(eq(twoFactorBackupCodes.userId, userId), isNull(twoFactorBackupCodes.usedAt)),
  );
}

// ── Attempts ────────────────────────────────────────────────────────

/** Scope of the addresses an account gave a right code from (`rememberLoginAddress`). */
export const TWO_FACTOR_SCOPE = "two-factor";

const QUARTER_HOUR = 15 * 60_000;
const DAY = 24 * 60 * 60_000;
type Limit = { ok: boolean; retryAfter: number };

/** Checks the limits in order and stops at the first that is used up. */
async function within(limits: [key: string, attempts: number, windowMs: number][]): Promise<Limit> {
  for (const [key, attempts, windowMs] of limits) {
    const limit = await rateLimitDb(key, attempts, windowMs);
    if (!limit.ok) return limit;
  }
  return { ok: true, retryAfter: 0 };
}

/**
 * Counts one attempt at the second step of a login. Whoever knows the
 * password can try codes, so they must not be able to use up the owner's
 * attempts:
 *
 *  - an address the account gave a right code from in the last 90 days has
 *    an allowance of its own, 50 a day, that nobody else can touch;
 *  - every other address has 10 a day, and all of them together 50. A new
 *    password starts these again (`forgetTwoFactorAttempts`): the stranger
 *    no longer knows it, the owner goes on at once;
 *  - what a new password does not start again: the 50 of a known address and
 *    100 a day for all others together. Otherwise somebody who reads the
 *    account's mail could set one password after the other and guess on. At
 *    100 a day a right guess takes nine years on average.
 *
 * On top 10 in 15 minutes per account and address, and 30 per address
 * whatever the account.
 */
export async function twoFactorAttempt(userId: string, address: string): Promise<Limit> {
  const open = `two-factor:${userId}:open`;
  const day = `two-factor:${userId}:day`;
  const everybodyElse: Parameters<typeof within>[0] = [
    [`${open}:total`, 50, DAY],
    [`${day}:total`, 100, DAY],
  ];
  if (!isClientAddressKnown(address)) return within(everybodyElse);
  const perAddress = await within([
    [`two-factor:ip:${address}`, 30, QUARTER_HOUR],
    [`${open}:pair:${address}`, 10, QUARTER_HOUR],
  ]);
  if (!perAddress.ok) return perAddress;
  return (await isLoginAddressKnown(TWO_FACTOR_SCOPE, userId, address))
    ? within([[`${day}:known:${address}`, 50, DAY]])
    : within([[`${open}:share:${address}`, 10, DAY], ...everybodyElse]);
}

/** The same for the account's own settings, counted apart from the logins. */
export function twoFactorSettingsAttempt(userId: string): Promise<Limit> {
  return within([
    [`two-factor:${userId}:settings:short`, 10, QUARTER_HOUR],
    [`two-factor:${userId}:settings:day`, 50, DAY],
  ]);
}

/**
 * Starts the counts of an account again: after a new password the ones a
 * stranger can fill, after a reset by the platform all of them.
 */
export function forgetTwoFactorAttempts(userId: string, which: "after_password" | "all"): Promise<void> {
  return clearRateLimits(`two-factor:${userId}:${which === "all" ? "" : "open:"}`);
}

// ── Checking a code ─────────────────────────────────────────────────

export type CodeCheck =
  | { ok: true; via: "app" }
  | { ok: true; via: "backup"; left: number }
  /**
   * "used": the code was right but signed somebody in already.
   * "unavailable": the secret cannot be read (TWO_FACTOR_KEY is missing or
   * is another one). Backup codes still work then.
   */
  | { ok: false; reason: "wrong" | "used" | "unavailable" };

/** Whether `input` looks like a code from the app, as opposed to a backup code. */
function appCode(input: string): string | null {
  const digits = input.replace(/[\s-]/g, "");
  return /^\d{6}$/.test(digits) ? digits : null;
}

/** Checks a code of an account whose second step is on. A right code is used up. */
export async function checkTwoFactorCode(userId: string, input: string): Promise<CodeCheck> {
  const code = appCode(input);
  if (code) return checkAppCode(userId, code);

  const backup = normaliseBackupCode(input);
  if (!backup) return { ok: false, reason: "wrong" };
  const hash = await hashBackupCode(userId, backup);
  // One statement, so of two requests with the same code only one gets in.
  const [used] = await db
    .update(twoFactorBackupCodes)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(twoFactorBackupCodes.userId, userId),
        eq(twoFactorBackupCodes.codeHash, hash),
        isNull(twoFactorBackupCodes.usedAt),
      ),
    )
    .returning({ id: twoFactorBackupCodes.id });
  if (used) return { ok: true, via: "backup", left: await backupCodesLeft(userId) };
  const [known] = await db
    .select({ id: twoFactorBackupCodes.id })
    .from(twoFactorBackupCodes)
    .where(and(eq(twoFactorBackupCodes.userId, userId), eq(twoFactorBackupCodes.codeHash, hash)))
    .limit(1);
  return { ok: false, reason: known ? "used" : "wrong" };
}

async function checkAppCode(userId: string, code: string): Promise<CodeCheck> {
  const [row] = await db
    .select({ secret: userTwoFactor.secret })
    .from(userTwoFactor)
    .where(and(eq(userTwoFactor.userId, userId), isNotNull(userTwoFactor.enabledAt)))
    .limit(1);
  if (!row) return { ok: false, reason: "wrong" };
  const secret = readSecret(row.secret, userId);
  if (!secret) return { ok: false, reason: "unavailable" };
  const step = matchTotp(secret, code);
  if (step === null) return { ok: false, reason: "wrong" };
  // A code works once: the step must be later than the last accepted one.
  // One statement, so two requests with the same code cannot both pass.
  const [accepted] = await db
    .update(userTwoFactor)
    .set({ lastStep: step })
    .where(
      and(
        eq(userTwoFactor.userId, userId),
        isNotNull(userTwoFactor.enabledAt),
        or(isNull(userTwoFactor.lastStep), lt(userTwoFactor.lastStep, step)),
      ),
    )
    .returning({ userId: userTwoFactor.userId });
  return accepted ? { ok: true, via: "app" } : { ok: false, reason: "used" };
}

function readSecret(stored: string, userId: string): Buffer | null {
  const key = twoFactorKey();
  if (!key) return null;
  const secret = decryptSecret(stored, userId, key);
  if (!secret) console.error("[two-factor] a stored secret does not decrypt: is TWO_FACTOR_KEY the one it was made with?");
  return secret;
}

// ── Changing it ─────────────────────────────────────────────────────

/** Ends every browser session of the account and every sign-in that waits for its code. */
async function endSessions(tx: Tx, userId: string): Promise<number> {
  const [row] = await tx
    .update(users)
    .set({ sessionVersion: sql`${users.sessionVersion} + 1`, updatedAt: new Date() })
    .where(eq(users.id, userId))
    .returning({ sessionVersion: users.sessionVersion });
  await tx
    .update(passwordResetTokens)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(passwordResetTokens.userId, userId),
        eq(passwordResetTokens.purpose, CHALLENGE_PURPOSE),
        isNull(passwordResetTokens.usedAt),
      ),
    );
  return row?.sessionVersion ?? 0;
}

async function replaceBackupCodes(tx: Tx, userId: string): Promise<string[]> {
  const codes = newBackupCodes();
  const hashes = await Promise.all(codes.map((code) => hashBackupCode(userId, normaliseBackupCode(code)!)));
  await tx.delete(twoFactorBackupCodes).where(eq(twoFactorBackupCodes.userId, userId));
  await tx.insert(twoFactorBackupCodes).values(hashes.map((codeHash) => ({ userId, codeHash })));
  return codes;
}

/**
 * Starts the setup: a fresh secret that asks for nothing until its first
 * code was confirmed. Replaces one that was never confirmed.
 */
export async function beginTwoFactorSetup(
  userId: string,
): Promise<{ ok: true; secret: Buffer } | { ok: false; reason: "unavailable" | "already_on" }> {
  const key = twoFactorKey();
  if (!key) return { ok: false, reason: "unavailable" };
  const secret = newTotpSecret();
  const values = { secret: encryptSecret(secret, userId, key), lastStep: null, updatedAt: new Date() };
  const [row] = await db
    .insert(userTwoFactor)
    .values({ userId, ...values })
    .onConflictDoUpdate({
      target: userTwoFactor.userId,
      set: values,
      setWhere: isNull(userTwoFactor.enabledAt),
    })
    .returning({ userId: userTwoFactor.userId });
  return row ? { ok: true, secret } : { ok: false, reason: "already_on" };
}

/** Switches the second step on with the first code of the app. */
export async function confirmTwoFactorSetup(
  userId: string,
  input: string,
): Promise<
  | { ok: true; backupCodes: string[]; sessionVersion: number }
  | { ok: false; reason: "wrong" | "unavailable" | "not_started" }
> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ secret: userTwoFactor.secret })
      .from(userTwoFactor)
      .where(and(eq(userTwoFactor.userId, userId), isNull(userTwoFactor.enabledAt)))
      .for("update")
      .limit(1);
    if (!row) return { ok: false, reason: "not_started" };
    const secret = readSecret(row.secret, userId);
    if (!secret) return { ok: false, reason: "unavailable" };
    const step = matchTotp(secret, appCode(input) ?? "");
    if (step === null) return { ok: false, reason: "wrong" };
    const now = new Date();
    await tx
      .update(userTwoFactor)
      .set({ enabledAt: now, lastStep: step, updatedAt: now })
      .where(eq(userTwoFactor.userId, userId));
    const backupCodes = await replaceBackupCodes(tx, userId);
    return { ok: true, backupCodes, sessionVersion: await endSessions(tx, userId) };
  });
}

/** Ten new backup codes; the old ones stop working. */
export async function renewBackupCodes(userId: string): Promise<{ backupCodes: string[]; sessionVersion: number }> {
  return db.transaction(async (tx) => ({
    backupCodes: await replaceBackupCodes(tx, userId),
    sessionVersion: await endSessions(tx, userId),
  }));
}

/**
 * Switches the second step off. Resolves to the new session version, or null
 * when it was not on. `also` runs in the same transaction.
 */
export async function removeTwoFactor(userId: string, also?: (tx: Tx) => Promise<void>): Promise<number | null> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .delete(userTwoFactor)
      .where(and(eq(userTwoFactor.userId, userId), isNotNull(userTwoFactor.enabledAt)))
      .returning({ userId: userTwoFactor.userId });
    if (!row) return null;
    await tx.delete(twoFactorBackupCodes).where(eq(twoFactorBackupCodes.userId, userId));
    await also?.(tx);
    return endSessions(tx, userId);
  });
}
