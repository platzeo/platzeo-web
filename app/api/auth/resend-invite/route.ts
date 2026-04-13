import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { passwordResetTokens, users } from "@/lib/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import crypto from "crypto";
import { sendUserInviteEmail } from "@/lib/email";

export async function POST() {
  const session = await auth();
  if (!session?.user?.id) {
    return Response.json({ error: "Nicht angemeldet" }, { status: 401 });
  }

  const userId = session.user.id;

  // Invalidate all existing active tokens so they no longer show the banner
  await db
    .update(passwordResetTokens)
    .set({ usedAt: new Date() })
    .where(and(eq(passwordResetTokens.userId, userId), isNull(passwordResetTokens.usedAt)));

  // Issue a fresh 72-hour invite token
  const token = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000);
  await db.insert(passwordResetTokens).values({ userId, token, expiresAt });

  const [user] = await db
    .select({ firstName: users.firstName, email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (user) {
    const baseUrl = process.env.AUTH_URL || "http://localhost:3000";
    sendUserInviteEmail({
      email: user.email,
      firstName: user.firstName,
      inviteUrl: `${baseUrl}/invite?token=${token}`,
    }).catch((err) => console.error("[resend-invite] Email failed:", err));
  }

  return Response.json({ ok: true });
}
