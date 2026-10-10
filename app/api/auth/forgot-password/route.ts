import { db } from "@/lib/db";
import { users, passwordResetTokens } from "@/lib/db/schema";
import { eq, and, gt, isNull } from "drizzle-orm";
import { sendPasswordResetEmail } from "@/lib/email";
import {
  appBaseUrl,
  clientIp,
  generateSecureToken,
  hashToken,
} from "@/lib/security";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { answerFloor } from "@/lib/answer-floor";

export async function POST(request: Request) {
  // Per-IP and per-email throttle to blunt account-enumeration and
  // resource exhaustion on the SMTP path.
  const ip = clientIp(request);
  const rlIp = await rateLimitDb(`forgot:${ip}`, 20, 60_000);
  if (!rlIp.ok) {
    return Response.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(rlIp.retryAfter) } }
    );
  }

  // From here on every answer takes equally long, whether or not the
  // address has an account (S2CG-1).
  const hold = answerFloor();

  // Anything that is not `{ "email": "<address>" }` gets the same answer as
  // an unknown address: nothing to look up, nothing revealed.
  const body: unknown = await request.json().catch(() => null);
  const rawEmail =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>).email
      : null;
  const email = typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";

  const successMessage =
    "Falls ein Konto mit dieser E-Mail existiert, haben wir Ihnen einen Link zum Zurücksetzen gesendet.";

  if (!email || email.length > 255 || /[\u0000-\u001f\u007f]/.test(email)) {
    await hold();
    return Response.json({ message: successMessage });
  }

  const rlEmail = await rateLimitDb(`forgot:email:${email}`, 5, 60 * 60_000);
  if (!rlEmail.ok) {
    await hold();
    return Response.json({ message: successMessage });
  }

  const [user] = await db
    .select({ id: users.id, firstName: users.firstName, email: users.email })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (!user) {
    await hold();
    return Response.json({ message: successMessage });
  }

  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const recentTokens = await db
    .select({ id: passwordResetTokens.id })
    .from(passwordResetTokens)
    .where(
      and(
        eq(passwordResetTokens.userId, user.id),
        // Reset links only: a login code or a verify link is no reason to refuse one.
        eq(passwordResetTokens.purpose, "reset"),
        gt(passwordResetTokens.createdAt, oneHourAgo),
        isNull(passwordResetTokens.usedAt)
      )
    );

  if (recentTokens.length >= 3) {
    await hold();
    return Response.json({ message: successMessage });
  }

  const token = generateSecureToken(32);
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

  await db.insert(passwordResetTokens).values({
    userId: user.id,
    token: hashToken(token),
    purpose: "reset",
    expiresAt,
  });

  // Always derive the reset URL from the trusted app base URL so a
  // Host-header injection cannot redirect users to an attacker.
  const resetUrl = `${appBaseUrl()}/reset-password?token=${encodeURIComponent(token)}`;

  // Not awaited: the answer must not wait for the mail server, which only
  // an address with an account would make it do.
  sendPasswordResetEmail({
    email: user.email,
    firstName: user.firstName,
    resetUrl,
  }).catch((err) => console.error("[forgot-password] Failed to send email:", err));

  await hold();
  return Response.json({ message: successMessage });
}
