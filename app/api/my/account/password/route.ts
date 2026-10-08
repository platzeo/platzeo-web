import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { guestAccounts } from "@/lib/db/schema";
import { rateLimitDb } from "@/lib/api-rate-limit";
import {
  GUEST_SESSION_COOKIE,
  GUEST_SIGNUP_COOKIE,
  createGuestSession,
  guestCookieOptions,
  requireGuestAuth,
  setGuestPassword,
} from "@/lib/guest-auth";
import { GUEST_PASSWORD_MAX, GUEST_PASSWORD_MIN } from "@/lib/guest-account-texts";
import { recordEvent, shortGuestName } from "@/lib/events";
import { sendGuestPasswordChangedEmail } from "@/lib/email/account-mails";
import { appBaseUrl } from "@/lib/security";
import { refuseForeignOrigin } from "@/lib/guest-origin";

const schema = z.object({
  currentPassword: z.string().min(1).max(GUEST_PASSWORD_MAX),
  newPassword: z.string().min(GUEST_PASSWORD_MIN).max(GUEST_PASSWORD_MAX),
});

/**
 * POST /api/my/account/password
 * Body: { currentPassword, newPassword }
 *
 * The signed-in guest changes the password of the account. Afterwards every
 * other session of the account is over and every open sign-in, confirmation
 * and reset link is void, as after a reset by mail; the browser that made the
 * change gets a new session and stays signed in.
 *
 * `error` is a code the settings page translates:
 *  - 400 `validation` with `field`: a value is missing, or the new password
 *    breaks the rule (8 to 200 characters, as at sign-up and reset);
 *  - 409 `no_password`: the account signs in by link only. There is no
 *    current password to ask for; the first one is set through the reset
 *    mail (POST /api/my/auth/forgot-password), which proves the mailbox;
 *  - 403 `wrong_password`: the current password is not right;
 *  - 400 `password_unchanged`: the new password is the current one. Nothing
 *    would change, but every other device would be signed out for it;
 *  - 429 `too_many_requests`: five tries in 15 minutes per account.
 */
export async function POST(req: Request) {
  const foreign = refuseForeignOrigin(req);
  if (foreign) return foreign;

  const [user, err] = await requireGuestAuth();
  if (err) return err;

  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const currentIsBad = parsed.error.issues.some((issue) => issue.path[0] === "currentPassword");
    return Response.json(
      { error: "validation", field: currentIsBad ? "currentPassword" : "newPassword" },
      { status: 400 },
    );
  }
  const { currentPassword, newPassword } = parsed.data;

  const [account] = await db
    .select({
      passwordHash: guestAccounts.passwordHash,
      firstName: guestAccounts.firstName,
      lastName: guestAccounts.lastName,
      email: guestAccounts.email,
      locale: guestAccounts.locale,
    })
    .from(guestAccounts)
    .where(eq(guestAccounts.id, user.id))
    .limit(1);
  if (!account) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!account.passwordHash) return Response.json({ error: "no_password" }, { status: 409 });

  // A session left open on a shared device, or a stolen one, must not be a
  // way to guess the password. Counted only once the request is well-formed.
  const rl = await rateLimitDb(`my:password:${user.id}`, 5, 15 * 60_000);
  if (!rl.ok) {
    return Response.json(
      { error: "too_many_requests", retryAfter: rl.retryAfter },
      { status: 429, headers: { "Retry-After": String(rl.retryAfter) } },
    );
  }

  if (!(await bcrypt.compare(currentPassword, account.passwordHash))) {
    return Response.json({ error: "wrong_password" }, { status: 403 });
  }
  // Compared against the hash, not the other field: bcrypt reads 72 bytes,
  // so two long passwords can differ as text and still be the same password.
  if (await bcrypt.compare(newPassword, account.passwordHash)) {
    return Response.json({ error: "password_unchanged", field: "newPassword" }, { status: 400 });
  }

  // Ends every session of the account, this one included, and voids the open links.
  await setGuestPassword(user.id, await bcrypt.hash(newPassword, 12));

  // A guest account belongs to no restaurant: the entry goes to the platform's log.
  await recordEvent(
    { guest: { id: user.id, firstName: account.firstName, lastName: account.lastName } },
    {
      action: "auth.password_changed",
      restaurantId: null,
      entity: { type: "guest_account", id: user.id, label: shortGuestName(account) },
      summary: "Passwort des Gästekontos geändert",
    },
  );

  // The owner of the address learns of it, whoever sat at the keyboard.
  // Not awaited: the change stands whether or not the mail goes out.
  sendGuestPasswordChangedEmail({
    email: account.email,
    firstName: account.firstName,
    lang: account.locale,
    resetUrl: `${appBaseUrl()}/my/forgot-password`,
  }).catch((err) => console.error("[guest password] notice failed:", err));

  // Sign this browser in again.
  const cookieStore = await cookies();
  const sessionToken = await createGuestSession(user.id, req.headers.get("user-agent") ?? undefined);
  cookieStore.set(GUEST_SESSION_COOKIE, sessionToken, guestCookieOptions(30 * 24 * 60 * 60));
  if (cookieStore.get(GUEST_SIGNUP_COOKIE)) {
    cookieStore.set(GUEST_SIGNUP_COOKIE, "", guestCookieOptions(0));
  }

  return Response.json({ ok: true });
}
