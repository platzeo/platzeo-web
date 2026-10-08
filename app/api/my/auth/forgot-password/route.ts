import { type NextRequest } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { guestAccounts } from "@/lib/db/schema";
import { issueMagicLinkToken } from "@/lib/guest-auth";
import { guestAccountLang } from "@/lib/guest-account-texts";
import { sendGuestPasswordResetEmail } from "@/lib/email";
import { appBaseUrl, clientIp } from "@/lib/security";
import { rateLimitDb } from "@/lib/api-rate-limit";

const schema = z.object({
  email: z.string().trim().email().max(255),
});

/**
 * POST /api/my/auth/forgot-password
 * Body: { email }
 *
 * Mails a link for setting a new password to the guest account with that
 * address. The answer is `{ ok: true }` whether or not such an account
 * exists, so the route cannot be used to find out who has one.
 *
 * Any account gets the mail, also one that never had a password (it can set
 * one this way) and one whose address is not confirmed yet (opening the link
 * confirms it and drops a password somebody else may have chosen).
 *
 * Limits: ten requests an hour per client address (429 beyond that), three
 * mails an hour per address (silently none beyond that).
 */
export async function POST(request: NextRequest) {
  const ip = clientIp(request);
  const rlIp = await rateLimitDb(`my:forgot:ip:${ip}`, 10, 60 * 60_000);
  if (!rlIp.ok) {
    return Response.json(
      { error: "too_many_requests", retryAfter: rlIp.retryAfter },
      { status: 429, headers: { "Retry-After": String(rlIp.retryAfter) } },
    );
  }

  // Whatever is wrong with the body: the same answer as for a real request.
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ ok: true });
  }

  const email = parsed.data.email.toLowerCase();
  const rlEmail = await rateLimitDb(`my:forgot:email:${email}`, 3, 60 * 60_000);
  if (!rlEmail.ok) {
    return Response.json({ ok: true });
  }

  try {
    const [account] = await db
      .select({
        id: guestAccounts.id,
        firstName: guestAccounts.firstName,
        email: guestAccounts.email,
        locale: guestAccounts.locale,
      })
      .from(guestAccounts)
      .where(eq(guestAccounts.email, email))
      .limit(1);

    if (account) {
      const lang = guestAccountLang(account.locale);
      const token = await issueMagicLinkToken(account.id, "reset");
      // Built from the configured base URL, never from the Host header.
      const resetUrl = `${appBaseUrl()}/my/reset-password?token=${encodeURIComponent(token)}`;
      // Not awaited: a known and an unknown address answer equally fast.
      sendGuestPasswordResetEmail({
        email: account.email,
        firstName: account.firstName,
        resetUrl,
        lang,
      }).catch((err) => console.error("[guest forgot-password] mail failed:", err));
    }
  } catch (err) {
    console.error("[guest forgot-password] failed:", err);
  }

  return Response.json({ ok: true });
}
