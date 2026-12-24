import { type NextRequest } from "next/server";
import { apiError, fieldErrors, validationError } from "@/lib/api-errors";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { authorize } from "@/lib/permissions/authorize";
import { isAboveRestaurantRole, isMembershipRole, roleLabel } from "@/lib/permissions/roles";
import { DEFAULT_MEMBER_ROLE, membershipColumns, resolveRoleChoice } from "@/lib/permissions/team";
import { change, recordEvent, touched } from "@/lib/events";
import { personName } from "@/lib/events/actor";
import { organisationName } from "@/lib/events/billing";
import { userInviteApiSchema } from "@/lib/validations";
import { ADDRESS_HELD_MESSAGE, addressHeldForUndo } from "@/lib/email-change";
import {
  findUserByEmail,
  isUniqueViolation,
  organisationInScope,
  restaurantInScope,
  sendInviteToUser,
} from "@/lib/account";
import {
  accountLevelLabel,
  accountLevelOf,
  type AccountLevel,
} from "@/lib/platform/account-roles";
import { createInvitation, isMemberAddress, mailInvitation } from "@/lib/team-invitations";

/**
 * POST /api/platform/users/invite
 *
 * Two different things, told apart by whether a restaurant is named.
 *
 * **Into a restaurant's team** (`restaurantId`, with `restaurantRole` or
 * `customRoleId`): a team invitation, exactly as from the restaurant's own
 * team page (lib/team-invitations.ts). One pending invitation and one mail,
 * whether or not the address has an account; the answer is the same in both
 * cases, so nobody learns from it who is registered. The membership (and,
 * without an account, the account) exists once the person has accepted.
 * This is the only way an organisation owner invites.
 *   201 `{ kind: "invitation", invitationId, email, expiresAt, emailSent }`
 *   409 `ALREADY_MEMBER` / `ALREADY_INVITED` (both visible in the team list)
 *
 * **An account with a role above the restaurants** (`accountRole`:
 * platform admin, platform support or organisation owner; no restaurant):
 * platform staff only. The account is created at once and gets a 72-hour
 * activation link. Platform staff see every account, so a taken address is
 * said plainly.
 *   201 `{ kind: "account", ...user, emailSent }`
 *   409 `EMAIL_TAKEN` (+ `existingUserId`)
 *
 * The two kinds of role are never copied into each other.
 */
export async function POST(request: NextRequest) {
  const scope = await authorize(["platform.users.manage", "org.users.manage"]);
  if (scope instanceof Response) return scope;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage", code: "INVALID_JSON" }, { status: 400 });
  }

  const parsed = userInviteApiSchema.safeParse(body);
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return Response.json(
      { error: Object.values(errors)[0] ?? "Ungültige Eingabe", errors, code: "VALIDATION_FAILED" },
      { status: 400 }
    );
  }
  const data = parsed.data;

  // Older callers name one `role`. Above the restaurant it is the account
  // role; inside it the role in the named restaurant.
  const accountLevel: AccountLevel =
    data.accountRole ?? (isAboveRestaurantRole(data.role) ? accountLevelOf(data.role) : "none");
  const restaurantRole = data.restaurantRole ?? (isMembershipRole(data.role) ? data.role : undefined);

  // A role above the restaurants is the platform's to give.
  if (accountLevel !== "none" && scope.orgId !== null) {
    return Response.json(
      { error: "Diese Rolle dürfen Sie nicht vergeben", code: "FORBIDDEN" },
      { status: 403 }
    );
  }

  // Every invitation mails somebody; keep that from being done in bulk.
  const limit = await rateLimitDb(`team-invite:${scope.user.id}`, 30, 60 * 60 * 1000);
  if (!limit.ok) {
    return apiError("RATE_LIMITED", {
      error: "Zu viele Einladungen in kurzer Zeit. Bitte versuchen Sie es später erneut.",
    });
  }

  // ── Into a restaurant's team ─────────────────────────────────────
  if (data.restaurantId) {
    if (accountLevel !== "none") {
      return validationError({
        accountRole:
          "Eine Rolle auf Konto-Ebene und eine Einladung in ein Restaurant lassen sich nicht in einem Schritt vergeben. Bitte wählen Sie eines von beiden.",
      });
    }
    // Outside the caller's reach a restaurant is "not there".
    const restaurant = await restaurantInScope(scope, data.restaurantId);
    if (!restaurant) {
      return Response.json({ error: "Restaurant nicht gefunden", code: "INVALID_PARAMETER" }, { status: 400 });
    }
    const choice = await resolveRoleChoice(restaurant.id, {
      role: restaurantRole ?? (data.customRoleId ? undefined : DEFAULT_MEMBER_ROLE),
      customRoleId: data.customRoleId,
    });
    if (choice instanceof Response) return choice;
    const columns = membershipColumns(choice);
    const roleName = choice.kind === "custom" ? choice.name : roleLabel(choice.role);

    // The team list shows every member with their address, so this tells
    // the caller nothing new. Whether the address has an account anywhere
    // else is never looked at.
    if (await isMemberAddress(restaurant.id, data.email)) return apiError("ALREADY_MEMBER");

    const invitation = await db.transaction(async (tx) => {
      const created = await createInvitation(tx, {
        restaurantId: restaurant.id,
        email: data.email,
        firstName: data.firstName,
        lastName: data.lastName,
        role: columns.role,
        customRoleId: columns.customRoleId,
        invitedBy: scope.user.id,
      });
      if (!created) return null;
      await recordEvent(
        scope,
        {
          action: "team.invitation.sent",
          restaurantId: restaurant.id,
          organisationId: restaurant.orgId,
          entity: { type: "invitation", id: created.id, label: `${data.firstName} ${data.lastName}` },
          changes: change("role", null, roleName),
        },
        tx,
      );
      return created;
    });
    if (!invitation) return apiError("ALREADY_INVITED");

    const emailSent = await mailInvitation({
      email: data.email,
      firstName: data.firstName,
      restaurantName: restaurant.name,
      roleName,
      inviterName: personName(scope.user),
      url: invitation.url,
    });
    return Response.json(
      {
        kind: "invitation",
        invitationId: invitation.id,
        email: data.email,
        restaurantId: restaurant.id,
        expiresAt: invitation.expiresAt,
        emailSent,
      },
      { status: 201 },
    );
  }

  // ── An account with a role above the restaurants ─────────────────
  // An organisation owner always invites into a restaurant; the answer does
  // not depend on the address.
  if (scope.orgId !== null) return apiError("RESTAURANT_REQUIRED", { errors: { restaurantId: "Bitte wählen Sie ein Restaurant." } });
  if (accountLevel === "none") {
    return validationError({
      restaurantId:
        "Bitte wählen Sie ein Restaurant, in dessen Team die Person kommt, oder eine Rolle auf Konto-Ebene.",
    });
  }

  const orgId: string | null = accountLevel === "org_owner" ? (data.orgId ?? null) : null;
  if (accountLevel === "org_owner") {
    if (!orgId) {
      return validationError({ orgId: "Bitte wählen Sie die Organisation, die die Person besitzen soll." });
    }
    if (!(await organisationInScope(scope, orgId))) {
      return Response.json({ error: "Organisation nicht gefunden", code: "INVALID_PARAMETER" }, { status: 400 });
    }
  }

  const existing = await findUserByEmail(data.email);
  if (existing) return apiError("EMAIL_TAKEN", { existingUserId: existing.id });
  // Kept free for the account that moved away from it (FA-2). Only platform
  // staff get this far, and they may know.
  if (await addressHeldForUndo(data.email)) {
    return apiError("EMAIL_TAKEN", { error: ADDRESS_HELD_MESSAGE, errors: { email: ADDRESS_HELD_MESSAGE } });
  }

  // Seed the account with an unreachable random password - the user sets a
  // real one through the invite link.
  const placeholderHash = await bcrypt.hash(crypto.randomUUID(), 12);

  let user;
  try {
    user = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(users)
        .values({
          firstName: data.firstName,
          lastName: data.lastName,
          email: data.email,
          passwordHash: placeholderHash,
          hasPassword: false,
          role: accountLevel,
          orgId,
        })
        .returning({
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          email: users.email,
          role: users.role,
          orgId: users.orgId,
          createdAt: users.createdAt,
        });
      await recordEvent(
        scope,
        {
          action: "platform.user.invited",
          restaurantId: null,
          organisationId: orgId,
          entity: { type: "user", id: created.id, label: personName(created) },
          changes: [
            ...change("accountRole", null, accountLevelLabel(accountLevel)),
            ...change("organisation", null, await organisationName(orgId, tx)),
            ...touched({}, created, ["email"]),
          ],
        },
        tx,
      );
      return created;
    });
  } catch (err) {
    if (isUniqueViolation(err)) return apiError("EMAIL_TAKEN");
    throw err;
  }

  const emailSent = await sendInviteToUser(user, { inviterName: personName(scope.user) });
  if (!emailSent) {
    console.error("[invite] account created but the invitation mail failed for user", user.id);
  }

  return Response.json(
    { kind: "account", ...user, accountLevel, accountLevelLabel: accountLevelLabel(accountLevel), emailSent },
    { status: 201 },
  );
}
