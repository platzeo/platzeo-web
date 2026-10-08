/**
 * Team invitations: adding somebody to a restaurant's team is a question the
 * person answers.
 *
 *  - The inviter names an address and a role. That creates a pending
 *    invitation and one mail, whether or not the address has an account; the
 *    inviter's answer is the same in both cases.
 *  - The person opens the link. Without an account they set a password, which
 *    creates the account and the membership in one step. With an account they
 *    sign in and accept. Either can decline with the link alone.
 *  - The membership exists only after acceptance.
 *  - An invitation is good for 72 hours and can be sent again or withdrawn.
 *
 * The guard rails of the roles model are applied by the routes with the
 * helpers of lib/permissions/team.ts: nobody hands out, re-sends or withdraws
 * an invitation for a role whose permissions they do not hold.
 */
import { and, eq, inArray, lt, ne, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  customRoles,
  restaurants,
  teamInvitations,
  userRestaurants,
  users,
  type TeamInvitationStatus,
} from "@/lib/db/schema";
import { INVITE_TTL_MS } from "@/lib/account";
import { appBaseUrl, generateSecureToken, hashToken } from "@/lib/security";
import { membershipPermissions } from "@/lib/permissions/access";
import type { Permission } from "@/lib/permissions/catalogue";
import { roleLabel } from "@/lib/permissions/roles";
import { sendTeamInvitationEmail } from "@/lib/email/account-mails";

/** How long the link in the mail works (KONZEPT: 72 hours). */
export const TEAM_INVITATION_TTL_MS = INVITE_TTL_MS;

/** Answered, withdrawn and long-expired invitations are deleted after this. */
const KEEP_CLOSED_MS = 30 * 24 * 60 * 60 * 1000;

/** What an invitation is right now. "expired" is pending past its date. */
export type InvitationState = TeamInvitationStatus | "expired";

export function invitationState(
  row: { status: string; expiresAt: Date },
  now: Date = new Date(),
): InvitationState {
  if (row.status === "pending") {
    return row.expiresAt.getTime() <= now.getTime() ? "expired" : "pending";
  }
  return row.status as TeamInvitationStatus;
}

export type InvitationRow = {
  id: string;
  restaurantId: string;
  email: string;
  firstName: string;
  lastName: string;
  role: string;
  customRoleId: string | null;
  customRoleName: string | null;
  customRolePermissions: unknown;
  status: string;
  invitedBy: string | null;
  expiresAt: Date;
  sentAt: Date;
  respondedAt: Date | null;
  createdAt: Date;
};

const invitationColumns = {
  id: teamInvitations.id,
  restaurantId: teamInvitations.restaurantId,
  email: teamInvitations.email,
  firstName: teamInvitations.firstName,
  lastName: teamInvitations.lastName,
  role: teamInvitations.role,
  // Through the join, so a custom role of another restaurant never applies.
  customRoleId: customRoles.id,
  customRoleName: customRoles.name,
  customRolePermissions: customRoles.permissions,
  status: teamInvitations.status,
  invitedBy: teamInvitations.invitedBy,
  expiresAt: teamInvitations.expiresAt,
  sentAt: teamInvitations.sentAt,
  respondedAt: teamInvitations.respondedAt,
  createdAt: teamInvitations.createdAt,
};

function invitationQuery() {
  return db
    .select(invitationColumns)
    .from(teamInvitations)
    .leftJoin(
      customRoles,
      and(
        eq(customRoles.id, teamInvitations.customRoleId),
        eq(customRoles.restaurantId, teamInvitations.restaurantId),
      ),
    );
}

/** The role an invitation carries, as the screens name it. */
export function invitationRoleLabel(row: Pick<InvitationRow, "role" | "customRoleId" | "customRoleName">): string {
  return row.customRoleId ? (row.customRoleName ?? "") : roleLabel(row.role);
}

/** What accepting the invitation would give the person. */
export function invitationPermissions(
  row: Pick<InvitationRow, "role" | "customRoleId" | "customRolePermissions">,
): Set<Permission> {
  return membershipPermissions(row);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function loadInvitation(restaurantId: string, id: string): Promise<InvitationRow | null> {
  if (!UUID.test(id)) return null;
  const [row] = await invitationQuery()
    .where(and(eq(teamInvitations.id, id), eq(teamInvitations.restaurantId, restaurantId)))
    .limit(1);
  return row ?? null;
}

/**
 * The invitations a team page shows: open, expired and declined ones.
 * Accepted invitations are members by then; withdrawn ones are gone for the
 * restaurant (the link still says what happened).
 */
export async function listInvitations(restaurantId: string): Promise<InvitationRow[]> {
  return invitationQuery()
    .where(
      and(
        eq(teamInvitations.restaurantId, restaurantId),
        inArray(teamInvitations.status, ["pending", "declined"]),
      ),
    )
    .orderBy(teamInvitations.createdAt, teamInvitations.id);
}

/**
 * Delete what nobody needs any more: invitations answered or withdrawn more
 * than 30 days ago and ones that ran out more than 30 days ago. They hold the
 * name and address of people who may never have had anything to do with the
 * restaurant.
 */
export async function pruneInvitations(restaurantId: string, now: Date = new Date()): Promise<void> {
  const cutoff = new Date(now.getTime() - KEEP_CLOSED_MS);
  await db
    .delete(teamInvitations)
    .where(
      and(
        eq(teamInvitations.restaurantId, restaurantId),
        or(
          and(ne(teamInvitations.status, "pending"), lt(teamInvitations.respondedAt, cutoff)),
          and(eq(teamInvitations.status, "pending"), lt(teamInvitations.expiresAt, cutoff)),
        ),
      ),
    );
}

/** True when the address already belongs to a member of the restaurant. */
export async function isMemberAddress(restaurantId: string, email: string): Promise<boolean> {
  const [row] = await db
    .select({ userId: userRestaurants.userId })
    .from(userRestaurants)
    .innerJoin(users, eq(users.id, userRestaurants.userId))
    .where(and(eq(userRestaurants.restaurantId, restaurantId), eq(users.email, email)))
    .limit(1);
  return !!row;
}

function newToken(now: Date) {
  const token = generateSecureToken(32);
  return {
    token,
    hash: hashToken(token),
    expiresAt: new Date(now.getTime() + TEAM_INVITATION_TTL_MS),
    url: `${appBaseUrl()}/invite/team?token=${encodeURIComponent(token)}`,
  };
}

export type NewInvitation = {
  restaurantId: string;
  email: string;
  firstName: string;
  lastName: string;
  role: string;
  customRoleId: string | null;
  invitedBy: string | null;
};

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Store a new invitation. Closed invitations for the same address in the
 * same restaurant are replaced, so the team page lists an address once.
 * Returns null when an open invitation for the address exists already (also
 * when a parallel request created it first).
 */
export async function createInvitation(
  tx: Tx,
  input: NewInvitation,
  now: Date = new Date(),
): Promise<{ id: string; url: string; expiresAt: Date } | null> {
  await tx
    .delete(teamInvitations)
    .where(
      and(
        eq(teamInvitations.restaurantId, input.restaurantId),
        eq(teamInvitations.email, input.email),
        ne(teamInvitations.status, "pending"),
      ),
    );
  const fresh = newToken(now);
  const [row] = await tx
    .insert(teamInvitations)
    .values({
      restaurantId: input.restaurantId,
      email: input.email,
      firstName: input.firstName,
      lastName: input.lastName,
      role: input.role as (typeof teamInvitations.$inferInsert)["role"],
      customRoleId: input.customRoleId,
      invitedBy: input.invitedBy,
      token: fresh.hash,
      expiresAt: fresh.expiresAt,
      sentAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: teamInvitations.id });
  return row ? { id: row.id, url: fresh.url, expiresAt: fresh.expiresAt } : null;
}

/**
 * Give an invitation a fresh link and 72 more hours. Works for an open, an
 * expired and a declined one; the old link stops working.
 */
export async function renewInvitation(
  id: string,
  now: Date = new Date(),
): Promise<{ url: string; expiresAt: Date } | null> {
  const fresh = newToken(now);
  const [row] = await db
    .update(teamInvitations)
    .set({
      token: fresh.hash,
      expiresAt: fresh.expiresAt,
      status: "pending",
      sentAt: now,
      respondedAt: null,
    })
    .where(and(eq(teamInvitations.id, id), inArray(teamInvitations.status, ["pending", "declined"])))
    .returning({ id: teamInvitations.id });
  return row ? { url: fresh.url, expiresAt: fresh.expiresAt } : null;
}

type MailFacts = {
  email: string;
  firstName: string;
  restaurantName: string;
  roleName: string;
  inviterName: string | null;
  url: string;
};

/** Mails the link. Resolves to whether the mail went out; never throws. */
export async function mailInvitation(facts: MailFacts): Promise<boolean> {
  try {
    return await sendTeamInvitationEmail({
      email: facts.email,
      firstName: facts.firstName,
      restaurantName: facts.restaurantName,
      roleName: facts.roleName,
      inviterName: facts.inviterName,
      inviteUrl: facts.url,
    });
  } catch (err) {
    console.error("[team] invitation mail failed:", err instanceof Error ? err.message : err);
    return false;
  }
}

// ── The invited person's side (app/api/auth/team-invitation) ────────

export type InvitationByToken = InvitationRow & {
  restaurantName: string;
  organisationId: string | null;
  inviterFirstName: string | null;
  inviterLastName: string | null;
};

/** Looks an invitation up by the token of its link. */
export async function findInvitationByToken(token: string): Promise<InvitationByToken | null> {
  if (token.length < 16 || token.length > 256) return null;
  const [row] = await db
    .select({
      ...invitationColumns,
      restaurantName: restaurants.name,
      organisationId: restaurants.orgId,
      inviterFirstName: users.firstName,
      inviterLastName: users.lastName,
    })
    .from(teamInvitations)
    .innerJoin(restaurants, eq(restaurants.id, teamInvitations.restaurantId))
    .leftJoin(
      customRoles,
      and(
        eq(customRoles.id, teamInvitations.customRoleId),
        eq(customRoles.restaurantId, teamInvitations.restaurantId),
      ),
    )
    .leftJoin(users, eq(users.id, teamInvitations.invitedBy))
    .where(eq(teamInvitations.token, hashToken(token)))
    .limit(1);
  return row ?? null;
}

/**
 * Close an open invitation with the person's answer. Of two requests with
 * the same link only one gets the row back.
 */
export async function answerInvitation(
  tx: Tx,
  id: string,
  answer: "accepted" | "declined",
  acceptedUserId: string | null,
  now: Date = new Date(),
): Promise<boolean> {
  const [row] = await tx
    .update(teamInvitations)
    .set({ status: answer, respondedAt: now, acceptedUserId })
    .where(
      and(
        eq(teamInvitations.id, id),
        eq(teamInvitations.status, "pending"),
        sql`${teamInvitations.expiresAt} > ${now.toISOString()}::timestamptz`,
      ),
    )
    .returning({ id: teamInvitations.id });
  return !!row;
}
