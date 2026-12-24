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
  email: z.string().email(),
});

/** No mail can be sent right now. Said as it is: "sent" would be a lie. */
function tooMany(retryAfter: number): Response {
  return Response.json(
    { error: "too_many_requests", retryAfter },
    { status: 429, headers: { "Retry-After": String(retryAfter) } },
  );
}

/**
 * POST /api/my/auth/magic-link
 *
 * Always `{ ok: true }` when a mail may be sent, whether or not the address
 * has an account. When the limit is reached the answer is 429, for a known
 * and an unknown address alike: three mails an hour per client address and
 * account, and a ceiling per account that only several addresses together
 * reach. One stranger can no longer use up the links meant for the guest.
 */
export async function POST(request: NextRequest) {
  const foreign = refuseForeignOrigin(request);
  if (foreign) return foreign;

  const ip = clientIp(request);
  const rlIp = await rateLimitDb(`my:magic:ip:${ip}`, 10, 60 * 60_000);
  if (!rlIp.ok) return tooMany(rlIp.retryAfter);

  // From here on every answer takes equally long, whether or not the
  // address has an account (S2CG-1).
  const hold = answerFloor();

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    // Always return ok=true - don't leak whether email parsing failed.
    await hold();
    return Response.json({ ok: true });
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    await hold();
    return Response.json({ ok: true });
  }

  const email = parsed.data.email.trim().toLowerCase();
  const rlEmail = await accountAttemptLimit("my:magic", email, ip, {
    perAddress: [3, 60 * 60_000],
    ceiling: [15, 60 * 60_000],
    share: 3,
  });
  if (!rlEmail.ok) {
    await hold();
    return tooMany(rlEmail.retryAfter);
  }

  const [account] = await db
    .select({ id: guestAccounts.id })
    .from(guestAccounts)
    .where(eq(guestAccounts.email, email))
    .limit(1);

  if (account) {
    try {
      await queueAccountMail(db, "account.link", account.id, { purpose: "magic" });
    } catch (err) {
      console.error("[guest magic-link] failed:", err);
    }
  }

  await hold();
  return Response.json({ ok: true });
}
