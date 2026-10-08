import { authorize } from "@/lib/permissions/authorize";
import { apiError } from "@/lib/api-errors";
import { recordEvent } from "@/lib/events";
import { personName } from "@/lib/events/actor";
import { cancelEmailChange } from "@/lib/email-change";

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
