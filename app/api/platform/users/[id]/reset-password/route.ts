import { type NextRequest } from "next/server";
import { authorize } from "@/lib/permissions/authorize";
import { loadManagedUser, sendResetToUser } from "@/lib/account";
import { recordEvent } from "@/lib/events";
import { personName } from "@/lib/events/actor";

/**
 * POST /api/platform/users/[id]/reset-password
 *
 * Admin triggers a password-reset email for a user. Mirrors the
 * self-service forgot-password flow (single-use token, 1h expiry, stored
 * hashed) but is not rate-limited per e-mail and reports real errors -
 * including a failed mail delivery - so the admin gets actionable feedback.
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

  const sent = await sendResetToUser(target);
  if (!sent) {
    return Response.json(
      { error: "Reset-Link konnte nicht gesendet werden (E-Mail-Versand fehlgeschlagen)", code: "MAIL_FAILED" },
      { status: 502 }
    );
  }

  await recordEvent(scope, {
    action: "platform.user.reset_sent",
    restaurantId: null,
    organisationId: target.orgId,
    entity: { type: "user", id: target.id, label: personName(target) },
  });

  return Response.json({ success: true, email: target.email });
}
