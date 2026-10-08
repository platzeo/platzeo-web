import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { teamInvitations } from "@/lib/db/schema";
import { apiError } from "@/lib/api-errors";
import { recordEvent } from "@/lib/events";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { loadPlatformInvitation } from "@/lib/platform/invitations";

const NOT_FOUND = "Diese Einladung gibt es nicht mehr.";

/**
 * DELETE /api/platform/invitations/[id]
 * Withdraw a team invitation from the platform area, as the restaurant's own
 * team page does: an open or expired one stops working and its link says
 * that it was withdrawn; a declined one is removed from the list.
 */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const scope = await authorize(["platform.users.manage", "org.users.manage"]);
  if (scope instanceof Response) return scope;

  const { id } = await params;
  // An invitation of a restaurant outside the caller's reach is "not there".
  const invitation = await loadPlatformInvitation(scope, id);
  if (!invitation) return notFound(NOT_FOUND);

  const label = `${invitation.firstName} ${invitation.lastName}`.trim();
  const where = { restaurantId: invitation.restaurantId, organisationId: invitation.orgId };

  if (invitation.state === "declined") {
    await db
      .delete(teamInvitations)
      .where(and(eq(teamInvitations.id, invitation.id), eq(teamInvitations.status, "declined")));
    await recordEvent(scope, {
      action: "team.invitation.withdrawn",
      ...where,
      entity: { type: "invitation", id: invitation.id, label },
      summary: `Abgelehnte Einladung entfernt: ${label}`,
    });
    return Response.json({ success: true, removed: true });
  }

  if (invitation.state !== "pending" && invitation.state !== "expired") return apiError("INVITATION_CLOSED");

  const [withdrawn] = await db
    .update(teamInvitations)
    .set({ status: "withdrawn", respondedAt: new Date() })
    .where(and(eq(teamInvitations.id, invitation.id), eq(teamInvitations.status, "pending")))
    .returning({ id: teamInvitations.id });
  // Answered in the same moment: the list is out of date.
  if (!withdrawn) return apiError("INVITATION_CLOSED");

  await recordEvent(scope, {
    action: "team.invitation.withdrawn",
    ...where,
    entity: { type: "invitation", id: invitation.id, label },
  });
  return Response.json({ success: true, removed: false });
}
