import { apiError } from "@/lib/api-errors";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { recordEvent } from "@/lib/events";
import { personName } from "@/lib/events/actor";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { loadPlatformInvitation } from "@/lib/platform/invitations";
import { isMemberAddress, mailInvitation, renewInvitation } from "@/lib/team-invitations";

/**
 * POST /api/platform/invitations/[id]/resend
 * Mail a fresh link for a team invitation that is open, has run out or was
 * declined. The link is good for 72 hours again; the old one stops working.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const scope = await authorize(["platform.users.manage", "org.users.manage"]);
  if (scope instanceof Response) return scope;

  const { id } = await params;
  const invitation = await loadPlatformInvitation(scope, id);
  if (!invitation) return notFound("Diese Einladung gibt es nicht mehr.");

  if (invitation.state !== "pending" && invitation.state !== "expired" && invitation.state !== "declined") {
    return apiError("INVITATION_CLOSED");
  }
  // The person joined some other way in the meantime.
  if (await isMemberAddress(invitation.restaurantId, invitation.email)) return apiError("ALREADY_MEMBER");

  const limit = await rateLimitDb(`team-reinvite:${invitation.id}`, 3, 60 * 60 * 1000);
  if (!limit.ok) {
    return apiError("RATE_LIMITED", {
      error: "Die Einladung wurde gerade erst gesendet. Bitte versuchen Sie es später erneut.",
    });
  }

  const renewed = await renewInvitation(invitation.id);
  if (!renewed) return apiError("INVITATION_CLOSED");

  const emailSent = await mailInvitation({
    email: invitation.email,
    firstName: invitation.firstName,
    restaurantName: invitation.restaurantName,
    roleName: invitation.roleLabel,
    inviterName: personName(scope.user),
    url: renewed.url,
  });
  if (!emailSent) return apiError("MAIL_FAILED");

  await recordEvent(scope, {
    action: "team.invite.resent",
    restaurantId: invitation.restaurantId,
    organisationId: invitation.orgId,
    entity: {
      type: "invitation",
      id: invitation.id,
      label: `${invitation.firstName} ${invitation.lastName}`.trim(),
    },
  });
  return Response.json({ ok: true, expiresAt: renewed.expiresAt });
}
