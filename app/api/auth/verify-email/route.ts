import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { sendVerificationMail } from "@/lib/email-verification";
import { authorize } from "@/lib/permissions/authorize";
import { clientIp } from "@/lib/security";
import { consumeVerifyToken, markEmailVerified } from "@/lib/sign-in-links";

/**
 * POST /api/auth/verify-email
 *
 *   { token }  confirms the address the link was sent to (page /invite/verify).
 *              Needs nothing but the link.
 *   {}         sends the link again to the signed-in account (banner in the
 *              admin). At most three mails an hour.
 */
export async function POST(request: Request) {
  const body: unknown = await request.json().catch(() => ({}));
  const token =
    body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>).token : undefined;

  if (token !== undefined) {
    const limit = await rateLimitDb(`verify-email:ip:${clientIp(request)}`, 30, 15 * 60_000);
    if (!limit.ok) {
      return Response.json({ error: "Zu viele Versuche. Bitte versuchen Sie es später erneut." }, { status: 429 });
    }
    const userId = typeof token === "string" ? await consumeVerifyToken(token) : null;
    if (!userId) {
      return Response.json(
        {
          error: "Dieser Link ist abgelaufen, wurde schon verwendet oder durch einen neueren ersetzt.",
          code: "INVALID_LINK",
        },
        { status: 400 },
      );
    }
    await markEmailVerified(userId);
    return Response.json({ ok: true });
  }

  const ctx = await authorize("self");
  if (ctx instanceof Response) return ctx;

  const [user] = await db
    .select({ id: users.id, email: users.email, firstName: users.firstName, verifiedAt: users.emailVerifiedAt })
    .from(users)
    .where(eq(users.id, ctx.user.id))
    .limit(1);
  if (!user) return Response.json({ error: "Nutzer nicht gefunden" }, { status: 404 });
  if (user.verifiedAt) {
    return Response.json(
      { error: "Ihre E-Mail-Adresse ist bereits bestätigt.", code: "ALREADY_VERIFIED" },
      { status: 409 },
    );
  }

  const limit = await rateLimitDb(`verify-email:resend:${user.id}`, 3, 60 * 60_000);
  if (!limit.ok) {
    return Response.json(
      { error: "Der Link wurde gerade erst gesendet. Bitte prüfen Sie Ihren Posteingang." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }

  if (!(await sendVerificationMail(user))) {
    return Response.json({ error: "Die E-Mail konnte nicht gesendet werden." }, { status: 502 });
  }
  return Response.json({ ok: true });
}
