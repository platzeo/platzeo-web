import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { teamInvitations } from "@/lib/db/schema";
import { apiError } from "@/lib/api-errors";
import { recordEvent } from "@/lib/events";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { grantCheck } from "@/lib/permissions/team";
import {
  invitationPermissions,
  invitationState,
  loadInvitation,
} from "@/lib/team-invitations";

const NOT_FOUND = "Diese Einladung gibt es nicht mehr.";

/**
 * DELETE /api/admin/team/invitations/[id]
 * Withdraw an invitation that is open or has run out: its link stops working
 * and tells the person that the invitation was withdrawn. A declined
 * invitation is removed from the list. An accepted one is a membership by
 * now and is ended on the team list, not here.
 */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("staff.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  const invitation = await loadInvitation(ctx.restaurantId, id);
  // An invitation of another restaurant is "not there", like an unknown id.
  if (!invitation) return notFound(NOT_FOUND);

  // Nobody takes back an offer for more than they hold themselves.
  const denied = grantCheck(ctx.permissions, invitationPermissions(invitation));
  if (denied) return denied;

  const state = invitationState(invitation);
  const label = `${invitation.firstName} ${invitation.lastName}`.trim();

  if (state === "declined") {
    await db
      .delete(teamInvitations)
      .where(and(eq(teamInvitations.id, invitation.id), eq(teamInvitations.status, "declined")));
    await recordEvent(ctx, {
      action: "team.invitation.withdrawn",
      entity: { type: "invitation", id: invitation.id, label },
      summary: `Abgelehnte Einladung entfernt: ${label}`,
    });
    return Response.json({ success: true, removed: true });
  }

  if (state !== "pending" && state !== "expired") return apiError("INVITATION_CLOSED");

  const [withdrawn] = await db
    .update(teamInvitations)
    .set({ status: "withdrawn", respondedAt: new Date() })
    .where(and(eq(teamInvitations.id, invitation.id), eq(teamInvitations.status, "pending")))
    .returning({ id: teamInvitations.id });
  // Answered in the same moment: the list is out of date.
  if (!withdrawn) return apiError("INVITATION_CLOSED");

  await recordEvent(ctx, {
    action: "team.invitation.withdrawn",
    entity: { type: "invitation", id: invitation.id, label },
  });
  return Response.json({ success: true, removed: false });
}
