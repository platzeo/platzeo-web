/**
 * Shared by the routes with which a person changes the second step of their
 * own account (app/api/platform/settings/two-factor).
 */
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { apiError } from "@/lib/api-errors";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { consumeLoginCode } from "@/lib/sign-in-links";
import type { AccountUser } from "@/lib/permissions/identity";
import { checkTwoFactorCode, twoFactorSettingsAttempt, type CodeCheck } from "./store";

const TOO_MANY = "Zu viele Versuche. Bitte warten Sie einige Minuten und versuchen Sie es erneut.";

export function tooManyAttempts(retryAfter: number): Response {
  return Response.json(
    { error: TOO_MANY, code: "RATE_LIMITED" },
    { status: 429, headers: { "Retry-After": String(retryAfter) } },
  );
}

/** The answer to a refused code, tied to the field it was typed into. */
export function codeRefused(reason: Extract<CodeCheck, { ok: false }>["reason"]): Response {
  if (reason === "unavailable") {
    return apiError("TWO_FACTOR_UNAVAILABLE", {
      error: "Codes aus der App lassen sich im Moment nicht prüfen. Bitte verwenden Sie einen Ersatzcode.",
    });
  }
  return apiError(reason === "used" ? "TWO_FACTOR_CODE_USED" : "TWO_FACTOR_CODE_WRONG");
}

export async function hasOwnPassword(userId: string): Promise<boolean> {
  const [row] = await db
    .select({ hasPassword: users.hasPassword })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row?.hasPassword ?? true;
}

/** What an account without a password confirms with instead of one. */
type WithoutPassword = "nothing" | "code_by_mail";

/**
 * The password of the account, so a browser left open is not enough for a
 * change. Null when it is right. An account nobody knows a password of
 * (signed up with Google) has none to ask for: `without` says what then.
 */
export async function confirmPassword(
  user: AccountUser,
  body: Record<string, unknown>,
  without: WithoutPassword,
): Promise<Response | null> {
  const [account] = await db
    .select({ hasPassword: users.hasPassword, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, user.id))
    .limit(1);
  if (!account) return apiError("NOT_FOUND", { error: "Nutzer nicht gefunden" });

  if (account.hasPassword) {
    const password = body.currentPassword;
    if (typeof password !== "string" || password.length === 0) {
      return apiError("PASSWORD_REQUIRED", { error: "Bitte geben Sie Ihr Passwort ein." });
    }
    // The same count as for changing the password: one budget for guessing it.
    const limit = await rateLimitDb(`account-password:${user.id}`, 10, 15 * 60 * 1000);
    if (!limit.ok) return tooManyAttempts(limit.retryAfter);
    if (!(await bcrypt.compare(password, account.passwordHash))) {
      return apiError("PASSWORD_WRONG", { error: "Das Passwort ist falsch." });
    }
    return null;
  }
  if (without === "nothing") return null;
  // The code of "Code per E-Mail" on the login page, with the same count.
  const limit = await rateLimitDb(`login-code:try:${user.email}`, 5, 10 * 60_000);
  if (!limit.ok) return tooManyAttempts(limit.retryAfter);
  const code = typeof body.mailCode === "string" ? body.mailCode.replace(/\s+/g, "") : "";
  return (await consumeLoginCode(user.id, code))
    ? null
    : apiError("TWO_FACTOR_CODE_WRONG", { error: "Der Code aus der E-Mail stimmt nicht oder ist abgelaufen." });
}

/**
 * New backup codes and switching off need the password and a code. The
 * password is looked at first: a wrong one does not use the code up. Null
 * when both are right.
 */
export async function confirmOwnChange(
  user: AccountUser,
  body: Record<string, unknown>,
): Promise<Response | null> {
  const refused = await confirmPassword(user, body, "nothing");
  if (refused) return refused;
  const attempt = await twoFactorSettingsAttempt(user.id);
  if (!attempt.ok) return tooManyAttempts(attempt.retryAfter);
  const check = await checkTwoFactorCode(user.id, typeof body.code === "string" ? body.code.slice(0, 64) : "");
  return check.ok ? null : codeRefused(check.reason);
}
