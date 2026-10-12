import { type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import {
  GUEST_SESSION_COOKIE,
  GUEST_SIGNUP_COOKIE,
  consumeAuthTokenFor,
  createGuestSession,
  guestCookieOptions,
} from "@/lib/guest-auth";
import { clientIp } from "@/lib/security";
import { rateLimitDb, rememberLoginAddress } from "@/lib/api-rate-limit";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { guestAccounts } from "@/lib/db/schema";
import { refuseForeignOrigin } from "@/lib/guest-origin";

const schema = z.object({
  token: z.string().min(1).max(256),
  // A reset link is not a login link: it only works at
  // /api/my/auth/reset-password, where a new password is set with it.
  purpose: z.enum(["magic", "verify"]).optional(),
});

export async function POST(request: NextRequest) {
  const foreign = refuseForeignOrigin(request);
  if (foreign) return foreign;

  const ip = clientIp(request);
  const rl = await rateLimitDb(`my:magic-consume:ip:${ip}`, 30, 60_000);
  if (!rl.ok) {
    return Response.json(
      { error: "too_many_requests" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfter) } }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "invalid_token" }, { status: 400 });
  }

  const cookieStore = await cookies();
  const signupProof = cookieStore.get(GUEST_SIGNUP_COOKIE)?.value ?? null;

  const requestedPurpose = parsed.data.purpose ?? "magic";
  let consumed = await consumeAuthTokenFor(parsed.data.token, requestedPurpose, {
    signupProof,
  });
  // A verify token should also work for first-time log-in.
  if (!consumed && requestedPurpose === "magic") {
    consumed = await consumeAuthTokenFor(parsed.data.token, "verify", {
      signupProof,
    });
  }
  if (!consumed) {
    return Response.json({ error: "invalid_token" }, { status: 400 });
  }
  const { accountId, passwordDropped } = consumed;
  if (signupProof) {
    cookieStore.set(GUEST_SIGNUP_COOKIE, "", guestCookieOptions(0));
  }

  // Whoever opens a link from the mailbox is the guest: this address counts
  // as known for the account from now on, as after a login with the
  // password. Otherwise a guest who was asked to confirm by mail while the
  // account was under attack would be asked again at the next login.
  const [account] = await db
    .select({ email: guestAccounts.email })
    .from(guestAccounts)
    .where(eq(guestAccounts.id, accountId))
    .limit(1);
  if (account) await rememberLoginAddress("my:login", account.email.toLowerCase(), ip);

  const userAgent = request.headers.get("user-agent") ?? undefined;
  const sessionToken = await createGuestSession(accountId, userAgent);

  cookieStore.set(
    GUEST_SESSION_COOKIE,
    sessionToken,
    guestCookieOptions(30 * 24 * 60 * 60),
  );

  // passwordDropped: the password chosen before the address was proven no
  // longer works; the page says so and shows how to set one (S2LO-2).
  return Response.json({ ok: true, passwordDropped });
}
