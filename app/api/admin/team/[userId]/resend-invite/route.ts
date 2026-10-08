import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { passwordResetTokens, users } from "@/lib/db/schema";
import { sendInviteToUser } from "@/lib/account";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { canManageMember, cannotManageMember, loadMember } from "@/lib/permissions/team";
import { recordEvent } from "@/lib/events";
import { personName } from "@/lib/events/actor";

/**
 * POST /api/admin/team/[userId]/resend-invite
 * Mail a fresh invitation link to a member who has not set a password yet.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ userId: string }> }) {
  const ctx = await authorize("staff.manage");
  if (ctx instanceof Response) return ctx;

  const { userId } = await params;
  const member = await loadMember(ctx.restaurantId, userId);
  if (!member) return notFound("Diese Person gehört nicht zum Team.");
  if (!canManageMember(ctx.permissions, member)) return cannotManageMember();

  // Only an account that was never activated has an unused invite token.
  const [pending] = await db
    .select({ id: passwordResetTokens.id })
    .from(passwordResetTokens)
    .where(
      and(
        eq(passwordResetTokens.userId, userId),
        eq(passwordResetTokens.purpose, "invite"),
        isNull(passwordResetTokens.usedAt),
      ),
    )
    .limit(1);
  if (!pending) {
    return Response.json(
      { error: "Dieses Konto ist bereits aktiviert.", code: "ALREADY_ACTIVE" },
      { status: 409 },
    );
  }

  const limit = await rateLimitDb(`team-reinvite:${userId}`, 3, 60 * 60 * 1000);
  if (!limit.ok) {
    return Response.json(
      { error: "Die Einladung wurde gerade erst gesendet. Bitte versuchen Sie es später erneut." },
      { status: 429 },
    );
  }

  const [user] = await db
    .select({ id: users.id, email: users.email, firstName: users.firstName, lastName: users.lastName })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) return notFound("Diese Person gehört nicht zum Team.");

  const emailSent = await sendInviteToUser(user);
  if (!emailSent) {
    return Response.json({ error: "E-Mail konnte nicht gesendet werden" }, { status: 502 });
  }

  await recordEvent(ctx, {
    action: "team.invite.resent",
    entity: { type: "user", id: user.id, label: personName(user) },
  });
  return Response.json({ ok: true });
}
