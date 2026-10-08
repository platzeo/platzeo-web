import { type NextRequest } from "next/server";
import { cookies } from "next/headers";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { guestAccounts } from "@/lib/db/schema";
import {
  GUEST_SESSION_COOKIE,
  GUEST_SIGNUP_COOKIE,
  consumeAuthToken,
  createGuestSession,
  guestCookieOptions,
  setGuestPassword,
} from "@/lib/guest-auth";
import { GUEST_PASSWORD_MAX, GUEST_PASSWORD_MIN } from "@/lib/guest-account-texts";
import { recordEvent, shortGuestName } from "@/lib/events";
import { appBaseUrl, clientIp } from "@/lib/security";
import { sendGuestPasswordChangedEmail } from "@/lib/email/account-mails";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { refuseForeignOrigin } from "@/lib/guest-origin";

const schema = z.object({
  token: z.string().min(16).max(256),
  password: z.string().min(GUEST_PASSWORD_MIN).max(GUEST_PASSWORD_MAX),
});

/**
 * POST /api/my/auth/reset-password
 * Body: { token, password }
 *
 * Sets a new password for a guest account with the link from the reset mail
 * (POST /api/my/auth/forgot-password). The link works once. Afterwards every
 * other session of the account is over, every other open link of the account
 * is void, and this browser is signed in.
 *
 * 400 `validation_failed`: the password is too short or too long; the link is
 *     still good. 400 `invalid_token`: unknown, expired or used link.
 */
export async function POST(request: NextRequest) {
  const foreign = refuseForeignOrigin(request);
  if (foreign) return foreign;

  const ip = clientIp(request);
  const rl = await rateLimitDb(`my:reset:ip:${ip}`, 30, 60_000);
  if (!rl.ok) {
    return Response.json(
      { error: "too_many_requests", retryAfter: rl.retryAfter },
      { status: 429, headers: { "Retry-After": String(rl.retryAfter) } },
    );
  }

  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    // A bad password must not cost the guest the link, so say which it was.
    const tokenIsBad = parsed.error.issues.some((issue) => issue.path[0] === "token");
    return Response.json({ error: tokenIsBad ? "invalid_token" : "validation_failed" }, { status: 400 });
  }

  // Claims the link (one request wins) and marks the address as proven; a
  // password that was chosen before anybody proved the address is dropped.
  const accountId = await consumeAuthToken(parsed.data.token, "reset");
  if (!accountId) {
    return Response.json({ error: "invalid_token" }, { status: 400 });
  }

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  await setGuestPassword(accountId, passwordHash);

  const [account] = await db
    .select({
      id: guestAccounts.id,
      firstName: guestAccounts.firstName,
      lastName: guestAccounts.lastName,
      email: guestAccounts.email,
      locale: guestAccounts.locale,
    })
    .from(guestAccounts)
    .where(eq(guestAccounts.id, accountId))
    .limit(1);

  // A guest account belongs to no restaurant: the entry goes to the platform's log.
  await recordEvent(
    { guest: account ?? null },
    {
      action: "auth.password_reset",
      restaurantId: null,
      entity: { type: "guest_account", id: accountId, label: account ? shortGuestName(account) : null },
      summary: "Passwort des Gästekontos zurückgesetzt",
    },
  );

  // The owner of the address learns of it: a reset link can be opened by
  // whoever reads the mailbox. Not awaited.
  if (account) {
    sendGuestPasswordChangedEmail({
      email: account.email,
      firstName: account.firstName,
      lang: account.locale,
      resetUrl: `${appBaseUrl()}/my/forgot-password`,
      byResetLink: true,
    }).catch((err) => console.error("[guest reset-password] notice failed:", err));
  }

  const cookieStore = await cookies();
  const sessionToken = await createGuestSession(accountId, request.headers.get("user-agent") ?? undefined);
  cookieStore.set(GUEST_SESSION_COOKIE, sessionToken, guestCookieOptions(30 * 24 * 60 * 60));
  if (cookieStore.get(GUEST_SIGNUP_COOKIE)) {
    cookieStore.set(GUEST_SIGNUP_COOKIE, "", guestCookieOptions(0));
  }

  return Response.json({ ok: true });
}
