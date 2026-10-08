import { apiError } from "@/lib/api-errors";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { recordEvent } from "@/lib/events";
import { personName } from "@/lib/events/actor";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { grantCheck } from "@/lib/permissions/team";
import {
  invitationPermissions,
  invitationRoleLabel,
  invitationState,
  isMemberAddress,
  loadInvitation,
  mailInvitation,
  renewInvitation,
} from "@/lib/team-invitations";

/**
 * POST /api/admin/team/invitations/[id]/resend
 * Mail a fresh link for an invitation that is open, has run out or was
 * declined. The link is good for 72 hours again; the old one stops working.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("staff.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  const invitation = await loadInvitation(ctx.restaurantId, id);
  if (!invitation) return notFound("Diese Einladung gibt es nicht mehr.");

  // Sending it again offers the role again: the caller must hold it.
  const denied = grantCheck(ctx.permissions, invitationPermissions(invitation));
  if (denied) return denied;

  const state = invitationState(invitation);
  if (state !== "pending" && state !== "expired" && state !== "declined") {
    return apiError("INVITATION_CLOSED");
  }
  // The person joined some other way in the meantime (the platform added them).
  if (await isMemberAddress(ctx.restaurantId, invitation.email)) return apiError("ALREADY_MEMBER");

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
    restaurantName: ctx.restaurant.name,
    roleName: invitationRoleLabel(invitation),
    inviterName: personName(ctx.user),
    url: renewed.url,
  });
  if (!emailSent) return apiError("MAIL_FAILED");

  await recordEvent(ctx, {
    action: "team.invite.resent",
    entity: {
      type: "invitation",
      id: invitation.id,
      label: `${invitation.firstName} ${invitation.lastName}`.trim(),
    },
  });
  return Response.json({ ok: true, expiresAt: renewed.expiresAt });
}
