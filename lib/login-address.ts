/**
 * Confirming a login by mail while an account's login ceiling is reached
 * (the rule is described at `loginAttemptLimit` in lib/api-rate-limit.ts).
 *
 * The link carries a signed statement "this account, with this password
 * version, signed in from this client address", valid for 30 minutes. Nothing
 * is stored for it. Pressing the button on the page behind it
 * (app/invite/login) makes that address known for the account; it does not
 * sign anybody in, so the link is of no use to somebody who merely reads it.
 */
import { createHmac, timingSafeEqual } from "crypto";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { appBaseUrl, isClientAddressKnown } from "@/lib/security";

/** The limiter's scope of the staff login (keys `login:…` in rate_limits). */
export const STAFF_LOGIN_SCOPE = "login";

export const LOGIN_ADDRESS_LINK_MS = 30 * 60 * 1000;

export type LoginAddressClaim = {
  userId: string;
  /** Password version of the account when the login happened. */
  sessionVersion: number;
  address: string;
  expiresAt: number;
};

function signature(payload: string): string | null {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) return null;
  return createHmac("sha256", secret).update(`login-address:${payload}`).digest("base64url");
}

export function issueLoginAddressToken(
  user: { id: string; sessionVersion: number },
  address: string,
  now: number = Date.now(),
): string | null {
  const payload = Buffer.from(
    JSON.stringify([user.id, user.sessionVersion, address, now + LOGIN_ADDRESS_LINK_MS]),
  ).toString("base64url");
  const sig = signature(payload);
  return sig ? `${payload}.${sig}` : null;
}

/** The claim of a link, "expired" for a genuine one that is too old, null for anything else. */
export function readLoginAddressToken(token: string, now: number = Date.now()): LoginAddressClaim | "expired" | null {
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const expected = signature(payload);
  if (!expected) return null;
  const given = Buffer.from(token.slice(dot + 1));
  const wanted = Buffer.from(expected);
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!Array.isArray(parsed) || parsed.length !== 4) return null;
    const [userId, sessionVersion, address, expiresAt] = parsed as unknown[];
    if (
      typeof userId !== "string" ||
      typeof sessionVersion !== "number" ||
      typeof address !== "string" ||
      typeof expiresAt !== "number" ||
      !isClientAddressKnown(address)
    ) {
      return null;
    }
    if (expiresAt <= now) return "expired";
    return { userId, sessionVersion, address, expiresAt };
  } catch {
    return null;
  }
}

/**
 * Sends the confirmation link to the account. Call it only after the right
 * password. At most three mails an hour for one address of one account and
 * ten an hour for the account, so somebody who knows the password cannot
 * fill the mailbox either.
 */
export async function requestLoginAddressConfirmation(
  user: { id: string; email: string; firstName: string; sessionVersion: number },
  address: string,
): Promise<void> {
  if (!isClientAddressKnown(address)) return;
  const perAddress = await rateLimitDb(`login:confirm-mail:${user.id}:${address}`, 3, 60 * 60_000);
  if (!perAddress.ok) return;
  const perAccount = await rateLimitDb(`login:confirm-mail:${user.id}`, 10, 60 * 60_000);
  if (!perAccount.ok) return;
  const token = issueLoginAddressToken(user, address);
  if (!token) {
    console.error("[auth] no secret to sign a login confirmation with");
    return;
  }
  // Loaded here so the mail code is not part of everything that imports the
  // session helpers.
  const { sendLoginAddressConfirmEmail } = await import("@/lib/email/login-address");
  await sendLoginAddressConfirmEmail({
    email: user.email,
    firstName: user.firstName,
    address,
    confirmUrl: `${appBaseUrl()}/invite/login?token=${encodeURIComponent(token)}`,
  });
}
