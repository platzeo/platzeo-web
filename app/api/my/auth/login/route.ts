import { type NextRequest } from "next/server";
import { cookies } from "next/headers";
import bcrypt from "bcryptjs";
import { randomUUID } from "crypto";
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
import { loginAttemptLimit, rateLimitDb, rememberLoginAddress } from "@/lib/api-rate-limit";
import { claimGuestRecords } from "../../_lib/link-records";
import { refuseForeignOrigin } from "@/lib/guest-origin";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

/** The limiter's scope of the guest login (keys `my:login:…` in rate_limits). */
const LOGIN_SCOPE = "my:login";

/** A hash nobody knows the password of, made once per process. */
let decoyHash: Promise<string> | null = null;
function decoyPasswordHash(): Promise<string> {
  decoyHash ??= bcrypt.hash(randomUUID(), 12);
  return decoyHash;
}

/**
 * The login link for a guest whose right password was held up at the
 * account's ceiling: the ordinary link (15 minutes), or the confirmation
 * link while the address was never proven. At most three an hour for one
 * client address of one account and ten an hour for the account.
 */
async function mailLoginLink(
  account: { id: string; firstName: string; locale: string | null; emailVerifiedAt: Date | null; passwordHash: string | null },
  email: string,
  ip: string,
): Promise<void> {
  try {
    if (!(await rateLimitDb(`my:login:proof-mail:${account.id}:${ip}`, 3, 60 * 60_000)).ok) return;
    if (!(await rateLimitDb(`my:login:proof-mail:${account.id}`, 10, 60 * 60_000)).ok) return;
    const verified = guestAccountIsVerified(account);
    const token = await issueMagicLinkToken(account.id, verified ? "magic" : "verify");
    await sendGuestMagicLinkEmail({
      email,
      firstName: account.firstName,
      loginUrl: `${appBaseUrl()}/my/magic/${token}${verified ? "" : "?purpose=verify"}`,
      lang: account.locale,
    });
  } catch (err) {
    console.error("[guest login] login link for a held-up login failed:", err);
  }
}

export async function POST(request: NextRequest) {
  const foreign = refuseForeignOrigin(request);
  if (foreign) return foreign;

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
  // their address (VG-08). When it is reached, an address the guest signed
  // in from before still gets in; any other is not told whether its password
  // is right and, when it is, gets a login link by mail (V2M-D2).
  const attempt = await loginAttemptLimit(LOGIN_SCOPE, email, ip, {
    perAddress: [10, 15 * 60_000],
    ceiling: [50, 60 * 60_000],
    share: 5,
  });
  if (attempt.state === "wait") {
    return Response.json(
      { error: "too_many_requests" },
      { status: 429, headers: { "Retry-After": String(attempt.retryAfter) } }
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

  if (attempt.state === "confirm") {
    // The same answer, taking the same time, with no cookie, whatever the
    // password and whether or not there is an account. The mail is the
    // proof: its link signs the guest in.
    const right = await bcrypt.compare(parsed.data.password, account?.passwordHash ?? (await decoyPasswordHash()));
    if (right && account?.passwordHash) void mailLoginLink(account, email, ip);
    return Response.json({ error: "confirm_by_mail" }, { status: 403 });
  }

  if (!account || !account.passwordHash) {
    // Compare against a decoy, so that an address without an account (or
    // without a password) takes as long to refuse as a wrong password (S2LO-3).
    await bcrypt.compare(parsed.data.password, await decoyPasswordHash());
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

  // From here on this address is known for the account for 90 days.
  await rememberLoginAddress(LOGIN_SCOPE, email, ip);

  const userAgent = request.headers.get("user-agent") ?? undefined;
  const sessionToken = await createGuestSession(account.id, userAgent);

  cookieStore.set(
    GUEST_SESSION_COOKIE,
    sessionToken,
    guestCookieOptions(30 * 24 * 60 * 60),
  );

  return Response.json({ ok: true });
}
