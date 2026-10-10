/**
 * Short-lived credentials besides the password, all in password_reset_tokens
 * and told apart by `purpose`:
 *
 *  - "login":  a ticket for exactly one sign-in, handed to the browser that
 *              just set a password (signup, activation link, team
 *              invitation, reset). The page signs in with it instead of
 *              sending the person to the login form to type the password a
 *              second time. Two minutes, single use.
 *  - "code":   the six digits of "Code per E-Mail" on the login page.
 *              Ten minutes, single use, five tries per address.
 *  - "verify": the link that confirms the address of an account that signed
 *              in before confirming it (signup). 72 hours.
 *
 * Only hashes are stored. A code is hashed together with the account id,
 * so two accounts with the same six digits do not collide.
 */
import { randomInt } from "crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { passwordResetTokens, users } from "@/lib/db/schema";
import { generateSecureToken, hashToken } from "@/lib/security";

const TICKET_TTL_MS = 2 * 60 * 1000;
export const LOGIN_CODE_TTL_MINUTES = 10;
export const VERIFY_TTL_HOURS = 72;

/** Marks the account's unused tokens of one purpose as used. */
async function burn(userId: string, purpose: "code" | "verify") {
  await db
    .update(passwordResetTokens)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(passwordResetTokens.userId, userId),
        eq(passwordResetTokens.purpose, purpose),
        isNull(passwordResetTokens.usedAt),
      ),
    );
}

async function issue(userId: string, purpose: "login" | "code" | "verify", hash: string, ttlMs: number) {
  await db.insert(passwordResetTokens).values({
    userId,
    token: hash,
    purpose,
    expiresAt: new Date(Date.now() + ttlMs),
  });
}

/**
 * Marks the unused, unexpired token with this hash and purpose as used and
 * returns its account, or null. One statement, so of two requests with the
 * same token only one gets the account.
 */
async function claim(hash: string, purpose: "login" | "code" | "verify"): Promise<string | null> {
  const [row] = await db
    .update(passwordResetTokens)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(passwordResetTokens.token, hash),
        eq(passwordResetTokens.purpose, purpose),
        isNull(passwordResetTokens.usedAt),
        gt(passwordResetTokens.expiresAt, new Date()),
      ),
    )
    .returning({ userId: passwordResetTokens.userId });
  return row?.userId ?? null;
}

/** A ticket for one sign-in of `userId`, to hand to the browser that earned it. */
export async function issueLoginTicket(userId: string): Promise<string> {
  const ticket = generateSecureToken(32);
  await issue(userId, "login", hashToken(ticket), TICKET_TTL_MS);
  return ticket;
}

/** The account the ticket signs in, or null. The ticket is used up. */
export async function consumeLoginTicket(ticket: string): Promise<string | null> {
  if (ticket.length < 16 || ticket.length > 256) return null;
  return claim(hashToken(ticket), "login");
}

const codeHash = (userId: string, code: string) => hashToken(`code:${userId}:${code}`);

/** A fresh six-digit login code; earlier codes of the account stop working. */
export async function issueLoginCode(userId: string): Promise<string> {
  await burn(userId, "code");
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await issue(userId, "code", codeHash(userId, code), LOGIN_CODE_TTL_MINUTES * 60 * 1000);
  return code;
}

/** Whether `code` is the account's live login code. A right code is used up. */
export async function consumeLoginCode(userId: string, code: string): Promise<boolean> {
  if (!/^\d{6}$/.test(code)) return false;
  return (await claim(codeHash(userId, code), "code")) === userId;
}

/** A link token that confirms the account's address; earlier ones stop working. */
export async function issueVerifyToken(userId: string): Promise<string> {
  await burn(userId, "verify");
  const token = generateSecureToken(32);
  await issue(userId, "verify", hashToken(token), VERIFY_TTL_HOURS * 60 * 60 * 1000);
  return token;
}

/** The account whose address the link confirms, or null. The link is used up. */
export async function consumeVerifyToken(token: string): Promise<string | null> {
  if (token.length < 16 || token.length > 256) return null;
  return claim(hashToken(token), "verify");
}

/**
 * Records that the account's address is confirmed. Anything that proves the
 * person reads the mailbox counts: the verify link, a login code, an
 * activation or reset link, a team invitation, a Google account with that
 * address. Keeps the first date.
 */
export async function markEmailVerified(userId: string): Promise<void> {
  await db
    .update(users)
    .set({ emailVerifiedAt: new Date() })
    .where(and(eq(users.id, userId), isNull(users.emailVerifiedAt)));
  await burn(userId, "verify");
}

/** Whether the account's address is confirmed. */
export async function isEmailVerified(userId: string): Promise<boolean> {
  const [row] = await db
    .select({ at: users.emailVerifiedAt })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return !!row?.at;
}
