import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { guestAccounts } from "@/lib/db/schema";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { GUEST_SESSION_COOKIE, guestCookieOptions, requireGuestAuth } from "@/lib/guest-auth";
import { sendGuestAccountDeletedEmail } from "@/lib/email/account-mails";
import { FRESH_SESSION_MS, currentSessionCreatedAt, deleteAccount } from "../../_lib/account-data";
import { refuseForeignOrigin } from "@/lib/guest-origin";

const schema = z.object({
  /** Needed when the account has a password. */
  password: z.string().max(200).optional(),
  /** Also delete the loyalty cards the account holds (default: keep them). */
  deleteCards: z.boolean().optional().default(false),
});

/**
 * POST /api/my/account/delete
 *
 * Deletes the signed-in guest's account. A session cookie alone is not
 * enough for something that cannot be undone, so the request has to prove
 * the person once more:
 *
 *  - an account with a password sends the password;
 *  - an account without one (sign-in by link only) must have signed in
 *    within the last 15 minutes, which means a link from the mailbox was
 *    opened just now. Otherwise the answer is 403 `fresh_login_required`
 *    and the page offers to send a new link.
 *
 * `error` is a code the settings page translates.
 */
export async function POST(req: Request) {
  const foreign = refuseForeignOrigin(req);
  if (foreign) return foreign;

  const [user, err] = await requireGuestAuth();
  if (err) return err;

  const body: unknown = await req.json().catch(() => null);
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) return Response.json({ error: "validation" }, { status: 400 });

  // Guessing the password of a stolen session must not be free.
  const rl = await rateLimitDb(`my:delete:${user.id}`, 5, 15 * 60_000);
  if (!rl.ok) {
    return Response.json(
      { error: "too_many_requests" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfter) } },
    );
  }

  const [account] = await db
    .select({
      passwordHash: guestAccounts.passwordHash,
      email: guestAccounts.email,
      firstName: guestAccounts.firstName,
      locale: guestAccounts.locale,
    })
    .from(guestAccounts)
    .where(eq(guestAccounts.id, user.id))
    .limit(1);
  if (!account) return Response.json({ error: "unauthorized" }, { status: 401 });

  if (account.passwordHash) {
    const ok = parsed.data.password ? await bcrypt.compare(parsed.data.password, account.passwordHash) : false;
    if (!ok) return Response.json({ error: "wrong_password" }, { status: 403 });
  } else {
    const createdAt = await currentSessionCreatedAt(user.id);
    if (!createdAt || Date.now() - createdAt.getTime() > FRESH_SESSION_MS) {
      return Response.json({ error: "fresh_login_required" }, { status: 403 });
    }
  }

  const result = await deleteAccount(user.id, { deleteCards: parsed.data.deleteCards });
  // One last mail to the address, in the account's language: the owner
  // learns of it also when somebody else sat at an open session. Not awaited.
  if (result.deleted) {
    sendGuestAccountDeletedEmail({
      email: account.email,
      firstName: account.firstName,
      lang: account.locale,
      cardsDeleted: result.cardsDeleted,
    }).catch((err) => console.error("[guest delete] notice failed:", err));
  }
  // The session rows went with the account; the cookie goes too.
  (await cookies()).set(GUEST_SESSION_COOKIE, "", guestCookieOptions(0));
  return Response.json({ ok: true, cardsDeleted: result.cardsDeleted });
}
