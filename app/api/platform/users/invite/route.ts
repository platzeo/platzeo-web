import { type NextRequest } from "next/server";
import { fieldErrors } from "@/lib/api-errors";
import { db } from "@/lib/db";
import { users, userRestaurants } from "@/lib/db/schema";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { authorize } from "@/lib/permissions/authorize";
import { roleLabel } from "@/lib/permissions/roles";
import { change, recordEvent, touched } from "@/lib/events";
import { personName } from "@/lib/events/actor";
import { organisationName } from "@/lib/events/billing";
import { userInviteApiSchema } from "@/lib/validations";
import {
  assignableMembershipRoles,
  assignableRoles,
  canManageUser,
  defaultMembershipRole,
  findUserByEmail,
  isUniqueViolation,
  organisationInScope,
  restaurantInScope,
  sendInviteToUser,
} from "@/lib/account";

/**
 * POST /api/platform/users/invite
 *
 * Creates a staff account and mails a 72h activation link. Optionally
 * attaches the account to a restaurant in the same transaction
 * (`restaurantId` + `restaurantRole`) so the invitee lands in a working
 * admin, not on "No restaurant assigned".
 *
 * Responses:
 *  201 user + `emailSent` (false = account exists, mail failed; use
 *      "Einladung erneut senden")
 *  409 `code: "email_exists"` (+ `existingUserId` when the caller may
 *      manage that account, so the UI can offer to assign it instead)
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

  const allowedRoles = assignableRoles(scope);
  if (!allowedRoles.includes(data.role)) {
    return Response.json(
      { error: "Diese Rolle dürfen Sie nicht vergeben", code: "FORBIDDEN" },
      { status: 403 }
    );
  }

  // Restaurant membership (optional) - must be inside the caller's scope.
  let restaurant: { id: string; orgId: string | null } | null = null;
  if (data.restaurantId) {
    restaurant = await restaurantInScope(scope, data.restaurantId);
    if (!restaurant) {
      return Response.json({ error: "Restaurant nicht gefunden", code: "INVALID_PARAMETER" }, { status: 400 });
    }
  }
  const restaurantRole = data.restaurantRole ?? defaultMembershipRole(data.role);
  // A membership never carries a role above the restaurant.
  if (restaurant && !assignableMembershipRoles().includes(restaurantRole)) {
    return Response.json(
      { error: "Diese Restaurant-Rolle dürfen Sie nicht vergeben", code: "FORBIDDEN" },
      { status: 403 }
    );
  }

  // Organisation: org owners always invite into their own org; platform
  // admins may pick one (or inherit it from the chosen restaurant).
  let orgId: string | null = data.orgId ?? null;
  if (scope.orgId) {
    orgId = scope.orgId;
  } else if (orgId) {
    if (!(await organisationInScope(scope, orgId))) {
      return Response.json({ error: "Organisation nicht gefunden", code: "INVALID_PARAMETER" }, { status: 400 });
    }
  } else if (restaurant?.orgId) {
    orgId = restaurant.orgId;
  }

  const existing = await findUserByEmail(data.email);
  if (existing) {
    return Response.json(
      {
        error: "Ein Nutzer mit dieser E-Mail-Adresse existiert bereits",
        code: "email_exists",
        existingUserId: canManageUser(scope, existing) ? existing.id : undefined,
      },
      { status: 409 }
    );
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
          role: data.role,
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

      if (restaurant) {
        await tx.insert(userRestaurants).values({
          userId: created.id,
          restaurantId: restaurant.id,
          role: restaurantRole as typeof created.role,
        });
      }
      await recordEvent(
        scope,
        {
          action: "platform.user.invited",
          restaurantId: restaurant?.id ?? null,
          organisationId: orgId,
          entity: { type: "user", id: created.id, label: personName(created) },
          changes: [
            ...change("role", null, roleLabel(created.role)),
            ...change("organisation", null, await organisationName(orgId, tx)),
            ...(restaurant ? change("restaurantRole", null, roleLabel(restaurantRole)) : []),
            ...touched({}, created, ["email"]),
          ],
        },
        tx,
      );
      return created;
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      return Response.json(
        { error: "Ein Nutzer mit dieser E-Mail-Adresse existiert bereits", code: "email_exists" },
        { status: 409 }
      );
    }
    throw err;
  }

  const emailSent = await sendInviteToUser(user);
  if (!emailSent) {
    console.error("[invite] account created but invite mail failed:", user.email);
  }

  return Response.json({ ...user, emailSent }, { status: 201 });
}
