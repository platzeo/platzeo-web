import { authorize } from "@/lib/permissions/authorize";
import { apiError } from "@/lib/api-errors";
import { recordEvent } from "@/lib/events";
import { personName } from "@/lib/events/actor";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { cancelEmailChange, resendEmailChangeMails } from "@/lib/email-change";

/**
 * POST /api/platform/settings/email-change
 * Send the mails of the waiting change again: the first ones could not be
 * sent (`mailed: false` in the answer of PUT /api/platform/settings), or did
 * not arrive. The links of the earlier mails stop working. Three times an
 * hour; nothing but the mails changes.
 */
export async function POST() {
  const ctx = await authorize("self");
  if (ctx instanceof Response) return ctx;

  const [account] = await db
    .select({ id: users.id, email: users.email, firstName: users.firstName })
    .from(users)
    .where(eq(users.id, ctx.user.id))
    .limit(1);
  if (!account) return apiError("NOT_FOUND", { error: "Nutzer nicht gefunden" });

  const limit = await rateLimitDb(`account-email-resend:${account.id}`, 3, 60 * 60 * 1000);
  if (!limit.ok) {
    return apiError("RATE_LIMITED", {
      error: `Die E-Mail wurde schon mehrmals gesendet. Bitte versuchen Sie es in ${Math.ceil(limit.retryAfter / 60)} Minuten erneut.`,
    });
  }
  const sent = await resendEmailChangeMails(account);
  if (!sent) {
    return apiError("NOT_FOUND", { error: "Es wartet keine Änderung der E-Mail-Adresse auf ihre Bestätigung." });
  }
  await recordEvent(ctx, {
    action: "account.email_change.requested",
    restaurantId: null,
    organisationId: ctx.user.orgId,
    entity: { type: "user", id: ctx.user.id, label: personName(ctx.user) },
    summary: "Bestätigungs-E-Mail für die neue Anmelde-Adresse erneut gesendet",
  });
  return Response.json({ pendingEmail: sent.pending, mailed: sent.mailed });
}

/**
 * DELETE /api/platform/settings/email-change
 * Drop the new login address that is waiting for its confirmation. The link
 * that was sent to it stops working; the login stays as it is.
 */
export async function DELETE() {
  const ctx = await authorize("self");
  if (ctx instanceof Response) return ctx;

  const cancelled = await cancelEmailChange(ctx.user.id);
  if (!cancelled) {
    return apiError("NOT_FOUND", { error: "Es wartet keine Änderung der E-Mail-Adresse auf ihre Bestätigung." });
  }
  await recordEvent(ctx, {
    action: "account.email_change.cancelled",
    restaurantId: null,
    organisationId: ctx.user.orgId,
    entity: { type: "user", id: ctx.user.id, label: personName(ctx.user) },
  });
  return Response.json({ success: true, pendingEmail: null });
}
