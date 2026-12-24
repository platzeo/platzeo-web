/**
 * Between the first and the second step of a login the person has no
 * session, only a challenge: a random value in a cookie that opens nothing
 * but the second step ("two-factor" in lib/auth.ts). It lives ten minutes and
 * is used up by the sign-in. Its hash is a row in password_reset_tokens, so
 * a new password (which burns all of the account's rows) ends it, and so
 * does every change of the second step.
 */
import { cookies } from "next/headers";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { passwordResetTokens } from "@/lib/db/schema";
import { COOKIE_SECURE } from "@/lib/cookie-scope";
import { generateSecureToken, hashToken } from "@/lib/security";
import { CHALLENGE_PURPOSE } from "./store";

/** proxy.ts looks whether it is there; only this file reads what is in it. */
export const SECOND_STEP_COOKIE = "platzeo_second_step";
const COOKIE_PATH = "/";
export const CHALLENGE_TTL_MS = 10 * 60 * 1000;

/** After the first step: remember in this browser whose second step is due. */
export async function issueChallenge(userId: string): Promise<void> {
  const token = generateSecureToken(32);
  await db.insert(passwordResetTokens).values({
    userId,
    token: hashToken(token),
    purpose: CHALLENGE_PURPOSE,
    expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
  });
  (await cookies()).set(SECOND_STEP_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: COOKIE_SECURE,
    path: COOKIE_PATH,
    maxAge: CHALLENGE_TTL_MS / 1000,
  });
}

function live(token: string) {
  return and(
    eq(passwordResetTokens.token, hashToken(token)),
    eq(passwordResetTokens.purpose, CHALLENGE_PURPOSE),
    isNull(passwordResetTokens.usedAt),
    gt(passwordResetTokens.expiresAt, new Date()),
  );
}

export type Challenge = { token: string; userId: string };

/** The challenge of this browser while it is open, or null. */
export async function openChallenge(): Promise<Challenge | null> {
  const token = (await cookies()).get(SECOND_STEP_COOKIE)?.value;
  if (!token || token.length < 16 || token.length > 256) return null;
  const [row] = await db
    .select({ userId: passwordResetTokens.userId })
    .from(passwordResetTokens)
    .where(live(token))
    .limit(1);
  return row ? { token, userId: row.userId } : null;
}

/** Uses the challenge up. False when another request did so first. */
export async function closeChallenge(challenge: Challenge): Promise<boolean> {
  const [row] = await db
    .update(passwordResetTokens)
    .set({ usedAt: new Date() })
    .where(live(challenge.token))
    .returning({ id: passwordResetTokens.id });
  (await cookies()).delete({ name: SECOND_STEP_COOKIE, path: COOKIE_PATH });
  return !!row;
}
