import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { sendLoginCodeEmail } from "@/lib/email";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { answerFloor } from "@/lib/answer-floor";
import { clientIp } from "@/lib/security";
import { LOGIN_CODE_TTL_MINUTES, issueLoginCode } from "@/lib/sign-in-links";

/**
 * POST /api/auth/login-code   { email }
 *
 * "Code per E-Mail" on the login page: mails a six-digit code that signs in
 * through the "email-code" provider (lib/auth.ts). The answer is the same
 * for an address with and without an account, and takes equally long
 * (S2CG-1). At most three codes per address in ten minutes.
 */
export async function POST(request: Request) {
  const ip = clientIp(request);
  const rlIp = await rateLimitDb(`login-code:ip:${ip}`, 20, 15 * 60_000);
  if (!rlIp.ok) {
    return Response.json(
      { error: "Zu viele Anfragen. Bitte versuchen Sie es später erneut.", code: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(rlIp.retryAfter) } },
    );
  }

  const hold = answerFloor();
  const answer = async () => {
    await hold();
    return Response.json({ ok: true, minutes: LOGIN_CODE_TTL_MINUTES });
  };

  const body: unknown = await request.json().catch(() => null);
  const raw = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>).email : null;
  const email = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (!email || email.length > 255 || /[\u0000-\u001f\u007f]/.test(email)) return answer();

  // A fourth request within ten minutes sends nothing; the code from the
  // last mail still works.
  if (!(await rateLimitDb(`login-code:email:${email}`, 3, 10 * 60_000)).ok) return answer();

  const [user] = await db
    .select({ id: users.id, firstName: users.firstName, email: users.email })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);
  if (!user) return answer();

  const code = await issueLoginCode(user.id);
  // Not awaited: only an address with an account would make the answer wait
  // for the mail server.
  sendLoginCodeEmail({ email: user.email, firstName: user.firstName, code, minutes: LOGIN_CODE_TTL_MINUTES }).catch(
    (err) => console.error("[login-code] could not send the code:", err),
  );
  return answer();
}
