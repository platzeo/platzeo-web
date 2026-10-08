import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { passwordResetTokens, users } from "@/lib/db/schema";
import { resendInviteToUser } from "@/lib/invite-resend";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { authorize } from "@/lib/permissions/authorize";

/**
 * POST /api/auth/resend-invite
 * Logged-in user re-requests their own activation link (banner button).
 * Only pending *invite* links are replaced; reset links are untouched.
 *
 * Only an account that has not been activated yet has something to resend:
 * it still holds an unused invite link (possibly expired). An active account
 * gets 409 and no mail, and nobody gets more than three mails an hour.
 */
export async function POST() {
  const ctx = await authorize("self");
  if (ctx instanceof Response) return ctx;

  const [pending] = await db
    .select({ id: passwordResetTokens.id })
    .from(passwordResetTokens)
    .where(
      and(
        eq(passwordResetTokens.userId, ctx.user.id),
        eq(passwordResetTokens.purpose, "invite"),
        isNull(passwordResetTokens.usedAt),
      ),
    )
    .limit(1);
  if (!pending) {
    return Response.json(
      { error: "Ihr Konto ist bereits aktiviert.", code: "ALREADY_ACTIVE" },
      { status: 409 },
    );
  }

  const limit = await rateLimitDb(`resend-invite:${ctx.user.id}`, 3, 60 * 60 * 1000);
  if (!limit.ok) {
    return Response.json(
      { error: "Der Link wurde gerade erst gesendet. Bitte prüfen Sie Ihren Posteingang." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }

  const [user] = await db
    .select({ id: users.id, firstName: users.firstName, email: users.email })
    .from(users)
    .where(eq(users.id, ctx.user.id))
    .limit(1);

  if (!user) {
    return Response.json({ error: "Nutzer nicht gefunden" }, { status: 404 });
  }

  const sent = await resendInviteToUser(user);
  if (!sent) {
    return Response.json(
      { error: "E-Mail konnte nicht gesendet werden" },
      { status: 502 }
    );
  }

  return Response.json({ ok: true });
}
