import { type NextRequest } from "next/server";
import { apiError } from "@/lib/api-errors";
import { authorize } from "@/lib/permissions/authorize";
import { recordEvent } from "@/lib/events";
import { personName } from "@/lib/events/actor";
import { cancelEmailChange } from "@/lib/email-change";
import { loadManagedUser } from "@/lib/account";

/**
 * DELETE /api/platform/users/[id]/email
 * Withdraw the new login address that waits for the person's confirmation
 * (started with PUT /api/platform/users/[id], or by the person). The link
 * that was sent to the new address stops working and the login stays as it
 * is. The notice that went to the current address keeps its "that was not
 * me" link, as after every cancelled change (lib/email-change.ts).
 *
 * For whoever may manage the account: without this a mistyped address
 * blocked a correction for 24 hours, because a second change is refused
 * while one waits.
 */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const scope = await authorize(["platform.users.manage", "org.users.manage"]);
  if (scope instanceof Response) return scope;

  const { id } = await params;
  const [target, targetErr] = await loadManagedUser(scope, id);
  if (targetErr) return targetErr;

  const cancelled = await cancelEmailChange(target.id);
  if (!cancelled) {
    return apiError("NOT_FOUND", { error: "Es wartet keine Änderung der E-Mail-Adresse auf ihre Bestätigung." });
  }
  // Like the entry of the request: that it happened and who did it, never
  // which address.
  await recordEvent(scope, {
    action: "account.email_change.cancelled",
    restaurantId: null,
    organisationId: target.orgId,
    entity: { type: "user", id: target.id, label: personName(target) },
  });
  return Response.json({ success: true, pendingEmail: null });
}
