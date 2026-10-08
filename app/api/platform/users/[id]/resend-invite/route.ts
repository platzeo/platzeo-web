import { type NextRequest } from "next/server";
import { authorize } from "@/lib/permissions/authorize";
import { loadManagedUser } from "@/lib/account";
import { resendInviteToUser } from "@/lib/invite-resend";
import { recordEvent } from "@/lib/events";
import { personName } from "@/lib/events/actor";

/**
 * POST /api/platform/users/[id]/resend-invite
 *
 * Re-issues the 72h activation link for a user who has not (or cannot)
 * set a password yet. Older invite links are burned. Unlike the reset
 * flow this keeps the "activate your account" wording in the mail.
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const scope = await authorize(["platform.users.manage", "org.users.manage"]);
  if (scope instanceof Response) return scope;

  const { id } = await params;
  const [target, targetErr] = await loadManagedUser(scope, id);
  if (targetErr) return targetErr;

  const sent = await resendInviteToUser(target);
  if (!sent) {
    return Response.json(
      { error: "Einladung konnte nicht gesendet werden (E-Mail-Versand fehlgeschlagen)", code: "MAIL_FAILED" },
      { status: 502 }
    );
  }

  await recordEvent(scope, {
    action: "platform.user.invite_resent",
    restaurantId: null,
    organisationId: target.orgId,
    entity: { type: "user", id: target.id, label: personName(target) },
  });

  return Response.json({ success: true, email: target.email });
}
