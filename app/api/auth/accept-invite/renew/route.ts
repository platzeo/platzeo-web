import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { passwordResetTokens, users } from "@/lib/db/schema";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { resendInviteToUser } from "@/lib/invite-resend";
import { clientIp, hashToken } from "@/lib/security";

/**
 * POST /api/auth/accept-invite/renew   { token }
 *
 * An activation link that expired or was replaced sends a fresh one to the
 * same account, from the page that showed it (app/invite). The old link
 * proves the person had the mailbox; the new link goes to that mailbox
 * again. Only for an account that was never activated, at most three mails
 * an hour per account.
 */
export async function POST(request: Request) {
  const ipLimit = await rateLimitDb(`invite-renew:ip:${clientIp(request)}`, 10, 15 * 60_000);
  if (!ipLimit.ok) {
    return Response.json({ error: "Zu viele Anfragen. Bitte versuchen Sie es später erneut." }, { status: 429 });
  }

  const body: unknown = await request.json().catch(() => null);
  const token =
    body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>).token : null;
  if (typeof token !== "string" || token.length < 16 || token.length > 256) {
    return Response.json({ error: "Dieser Link ist ungültig.", code: "INVALID" }, { status: 400 });
  }

  const [row] = await db
    .select({ id: users.id, email: users.email, firstName: users.firstName, verifiedAt: users.emailVerifiedAt })
    .from(passwordResetTokens)
    .innerJoin(users, eq(users.id, passwordResetTokens.userId))
    .where(and(eq(passwordResetTokens.token, hashToken(token)), eq(passwordResetTokens.purpose, "invite")))
    .limit(1);
  if (!row) return Response.json({ error: "Dieser Link ist ungültig.", code: "INVALID" }, { status: 400 });
  if (row.verifiedAt) {
    return Response.json(
      { error: "Ihr Konto ist bereits aktiv. Bitte melden Sie sich an.", code: "ALREADY_ACTIVE" },
      { status: 409 },
    );
  }

  const limit = await rateLimitDb(`invite-renew:${row.id}`, 3, 60 * 60_000);
  if (!limit.ok) {
    return Response.json(
      { error: "Ein neuer Link wurde gerade erst gesendet. Bitte prüfen Sie Ihren Posteingang." },
      { status: 429 },
    );
  }

  if (!(await resendInviteToUser(row))) {
    return Response.json({ error: "Die E-Mail konnte nicht gesendet werden." }, { status: 502 });
  }
  return Response.json({ ok: true });
}
