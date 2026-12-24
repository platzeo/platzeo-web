import { type NextRequest } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { guestAccounts } from "@/lib/db/schema";
import { queueAccountMail } from "@/lib/events/mail/guest-queue";
import { clientIp } from "@/lib/security";
import { accountAttemptLimit, rateLimitDb } from "@/lib/api-rate-limit";
import { refuseForeignOrigin } from "@/lib/guest-origin";
import { answerFloor } from "@/lib/answer-floor";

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
 * Limits: ten requests an hour per client address, three mails an hour per
 * client address and account, and a ceiling per account that only several
 * addresses together reach. Beyond any of them the answer is 429, for a known
 * and an unknown address alike: the page never says "sent" when nothing was.
 */
export async function POST(request: NextRequest) {
  const foreign = refuseForeignOrigin(request);
  if (foreign) return foreign;

  const ip = clientIp(request);
  const rlIp = await rateLimitDb(`my:forgot:ip:${ip}`, 10, 60 * 60_000);
  if (!rlIp.ok) {
    return Response.json(
      { error: "too_many_requests", retryAfter: rlIp.retryAfter },
      { status: 429, headers: { "Retry-After": String(rlIp.retryAfter) } },
    );
  }

  // From here on every answer takes equally long: with an account there is
  // a mail to queue, without one nothing (S2CG-1).
  const hold = answerFloor();

  // Whatever is wrong with the body: the same answer as for a real request.
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    await hold();
    return Response.json({ ok: true });
  }

  const email = parsed.data.email.toLowerCase();
  const rlEmail = await accountAttemptLimit("my:forgot", email, ip, {
    perAddress: [3, 60 * 60_000],
    ceiling: [15, 60 * 60_000],
    share: 3,
  });
  if (!rlEmail.ok) {
    await hold();
    return Response.json(
      { error: "too_many_requests", retryAfter: rlEmail.retryAfter },
      { status: 429, headers: { "Retry-After": String(rlEmail.retryAfter) } },
    );
  }

  try {
    const [account] = await db
      .select({ id: guestAccounts.id })
      .from(guestAccounts)
      .where(eq(guestAccounts.email, email))
      .limit(1);

    if (account) await queueAccountMail(db, "account.password", account.id);
  } catch (err) {
    console.error("[guest forgot-password] failed:", err);
  }

  await hold();
  return Response.json({ ok: true });
}
