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
  GUEST_SIGNUP_COOKIE_MAX_AGE,
  createGuestSession,
  guestAccountIsVerified,
  guestCookieOptions,
  guestSignupProof,
  issueMagicLinkToken,
} from "@/lib/guest-auth";
import { sendGuestMagicLinkEmail } from "@/lib/email";
import { appBaseUrl, clientIp } from "@/lib/security";
import { accountAttemptLimit, rateLimitDb } from "@/lib/api-rate-limit";
import { claimGuestRecords } from "../../_lib/link-records";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function POST(request: NextRequest) {
  const ip = clientIp(request);
  const rlIp = await rateLimitDb(`my:login:ip:${ip}`, 20, 60_000);
  if (!rlIp.ok) {
    return Response.json(
      { error: "too_many_requests" },
      { status: 429, headers: { "Retry-After": String(rlIp.retryAfter) } }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "invalid_credentials" }, { status: 401 });
  }

  const email = parsed.data.email.trim().toLowerCase();
  // Per address and account; the ceiling per account takes several addresses
  // to reach, so nobody keeps a guest out by typing wrong passwords for
  // their address (VG-08).
  const rlEmail = await accountAttemptLimit("my:login", email, ip, {
    perAddress: [10, 15 * 60_000],
    ceiling: [50, 60 * 60_000],
    share: 5,
  });
  if (!rlEmail.ok) {
    return Response.json(
      { error: "too_many_requests" },
      { status: 429, headers: { "Retry-After": String(rlEmail.retryAfter) } }
    );
  }

  const [account] = await db
    .select({
      id: guestAccounts.id,
      firstName: guestAccounts.firstName,
      locale: guestAccounts.locale,
      passwordHash: guestAccounts.passwordHash,
      emailVerifiedAt: guestAccounts.emailVerifiedAt,
    })
    .from(guestAccounts)
    .where(eq(guestAccounts.email, email))
    .limit(1);

  if (!account || !account.passwordHash) {
    return Response.json({ error: "invalid_credentials" }, { status: 401 });
  }

  const ok = await bcrypt.compare(parsed.data.password, account.passwordHash);
  if (!ok) {
    return Response.json({ error: "invalid_credentials" }, { status: 401 });
  }

  const cookieStore = await cookies();

  // A password alone is not enough while nobody has proven the address:
  // anyone can register an address that is not theirs with a password of
  // their own. The caller knows the password, so saying what is missing
  // reveals nothing new; they get a fresh confirmation link (three an hour).
  if (!guestAccountIsVerified(account)) {
    cookieStore.set(
      GUEST_SIGNUP_COOKIE,
      guestSignupProof(account.id, account.passwordHash),
      guestCookieOptions(GUEST_SIGNUP_COOKIE_MAX_AGE),
    );
    const rlVerify = await rateLimitDb(`my:verify-mail:${email}`, 3, 60 * 60_000);
    if (rlVerify.ok) {
      try {
        const verifyToken = await issueMagicLinkToken(account.id, "verify");
        sendGuestMagicLinkEmail({
          email,
          firstName: account.firstName,
          loginUrl: `${appBaseUrl()}/my/magic/${verifyToken}?purpose=verify`,
          lang: account.locale,
        }).catch((err) =>
          console.error("[guest login] verification mail failed:", err),
        );
      } catch (err) {
        console.error("[guest login] issue verify token failed:", err);
      }
    }
    return Response.json({ error: "email_not_verified" }, { status: 403 });
  }

  // The address is proven: what restaurants hold under it belongs to the
  // account, as after a sign-in by mail link.
  await claimGuestRecords(account.id);

  const userAgent = request.headers.get("user-agent") ?? undefined;
  const sessionToken = await createGuestSession(account.id, userAgent);

  cookieStore.set(
    GUEST_SESSION_COOKIE,
    sessionToken,
    guestCookieOptions(30 * 24 * 60 * 60),
  );

  return Response.json({ ok: true });
}
