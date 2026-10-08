/**
 * Team invitations as the platform area sees them: across the restaurants in
 * the caller's reach (every restaurant for platform staff, the own
 * organisation's for an organisation owner). The invitations themselves and
 * their rules live in lib/team-invitations.ts; this file only adds the reach.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { customRoles, organisations, restaurants, teamInvitations, users } from "@/lib/db/schema";
import { isUuid } from "@/lib/api-errors";
import type { PlatformScope } from "@/lib/account";
import { roleLabel } from "@/lib/permissions/roles";
import { invitationState, type InvitationState } from "@/lib/team-invitations";

export type PlatformInvitation = {
  id: string;
  restaurantId: string;
  restaurantName: string;
  orgId: string | null;
  orgName: string | null;
  firstName: string;
  lastName: string;
  email: string;
  role: string;
  roleLabel: string;
  /** "pending", "expired" or "declined". */
  state: InvitationState;
  sentAt: string;
  expiresAt: string;
  respondedAt: string | null;
  invitedBy: string | null;
};

const columns = {
  id: teamInvitations.id,
  restaurantId: teamInvitations.restaurantId,
  restaurantName: restaurants.name,
  orgId: restaurants.orgId,
  orgName: organisations.name,
  firstName: teamInvitations.firstName,
  lastName: teamInvitations.lastName,
  email: teamInvitations.email,
  role: teamInvitations.role,
  customRoleId: customRoles.id,
  customRoleName: customRoles.name,
  status: teamInvitations.status,
  sentAt: teamInvitations.sentAt,
  expiresAt: teamInvitations.expiresAt,
  respondedAt: teamInvitations.respondedAt,
  inviterFirstName: users.firstName,
  inviterLastName: users.lastName,
  inviterEmail: users.email,
};

function query() {
  return db
    .select(columns)
    .from(teamInvitations)
    .innerJoin(restaurants, eq(restaurants.id, teamInvitations.restaurantId))
    .leftJoin(organisations, eq(organisations.id, restaurants.orgId))
    .leftJoin(
      customRoles,
      and(
        eq(customRoles.id, teamInvitations.customRoleId),
        eq(customRoles.restaurantId, teamInvitations.restaurantId),
      ),
    )
    .leftJoin(users, eq(users.id, teamInvitations.invitedBy));
}

type Row = Awaited<ReturnType<typeof query>>[number];

function shape(row: Row): PlatformInvitation {
  return {
    id: row.id,
    restaurantId: row.restaurantId,
    restaurantName: row.restaurantName,
    orgId: row.orgId,
    orgName: row.orgName,
    firstName: row.firstName,
    lastName: row.lastName,
    email: row.email,
    role: row.customRoleId ? "custom" : row.role,
    roleLabel: row.customRoleId ? (row.customRoleName ?? "") : roleLabel(row.role),
    state: invitationState(row),
    sentAt: row.sentAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    respondedAt: row.respondedAt ? row.respondedAt.toISOString() : null,
    invitedBy:
      row.inviterEmail != null
        ? `${row.inviterFirstName ?? ""} ${row.inviterLastName ?? ""}`.trim() || row.inviterEmail
        : null,
  };
}

/**
 * The invitations a list shows: open, expired and declined ones. Accepted
 * invitations are members by then; withdrawn ones are gone.
 */
export async function listPlatformInvitations(
  scope: PlatformScope,
  restaurantId?: string | null,
): Promise<PlatformInvitation[]> {
  if (restaurantId && !isUuid(restaurantId)) return [];
  const rows = await query()
    .where(
      and(
        inArray(teamInvitations.status, ["pending", "declined"]),
        scope.orgId !== null ? eq(restaurants.orgId, scope.orgId) : undefined,
        restaurantId ? eq(teamInvitations.restaurantId, restaurantId) : undefined,
      ),
    )
    .orderBy(asc(teamInvitations.createdAt), asc(teamInvitations.id));
  return rows.map(shape);
}

/** One invitation, if it lies inside the caller's reach; null otherwise. */
export async function loadPlatformInvitation(
  scope: PlatformScope,
  id: string,
): Promise<PlatformInvitation | null> {
  if (!isUuid(id)) return null;
  const [row] = await query()
    .where(
      and(
        eq(teamInvitations.id, id),
        scope.orgId !== null ? eq(restaurants.orgId, scope.orgId) : undefined,
      ),
    )
    .limit(1);
  return row ? shape(row) : null;
}
