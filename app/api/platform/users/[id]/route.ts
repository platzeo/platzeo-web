import { type NextRequest } from "next/server";
import { API_ERRORS, apiError, fieldErrors, validationError } from "@/lib/api-errors";
import { db } from "@/lib/db";
import { users, organisations, staffDevices } from "@/lib/db/schema";
import { eq, inArray } from "drizzle-orm";
import { restaurants } from "@/lib/db/schema";
import { authorize } from "@/lib/permissions/authorize";
import { isAboveRestaurantRole } from "@/lib/permissions/roles";
import {
  accountLevelLabel,
  accountLevelOf,
  storedRoleFor,
  type AccountLevel,
} from "@/lib/platform/account-roles";
import { change, recordEvent, touched } from "@/lib/events";
import { personName } from "@/lib/events/actor";
import { organisationName } from "@/lib/events/billing";
import { restaurantsWhereLastOwner } from "@/lib/permissions/team";
import { noteDeviceSessionsOfLeaver } from "@/lib/permissions/ended-device-sessions";
import { userUpdateApiSchema } from "@/lib/validations";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { pendingEmailChange, requestEmailChange } from "@/lib/email-change";
import {
  isLastPlatformAdmin,
  isUniqueViolation,
  loadManagedUser,
  organisationInScope,
} from "@/lib/account";

const userColumns = {
  id: users.id,
  firstName: users.firstName,
  lastName: users.lastName,
  email: users.email,
  role: users.role,
  orgId: users.orgId,
  lastLoginAt: users.lastLoginAt,
  createdAt: users.createdAt,
} as const;

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const scope = await authorize(["platform.users.read", "org.users.read"]);
  if (scope instanceof Response) return scope;

  const { id } = await params;
  const [target, targetErr] = await loadManagedUser(scope, id, "read");
  if (targetErr) return targetErr;

  const [row] = await db
    .select({ ...userColumns, orgName: organisations.name })
    .from(users)
    .leftJoin(organisations, eq(users.orgId, organisations.id))
    .where(eq(users.id, target.id))
    .limit(1);

  const accountLevel = accountLevelOf(row.role);
  return Response.json({
    ...row,
    accountLevel,
    accountLevelLabel: accountLevelLabel(accountLevel),
    // A new login address that waits for the person's confirmation.
    pendingEmail: await pendingEmailChange(target.id),
  });
}

/**
 * PUT /api/platform/users/[id] - name, organisation, role above the
 * restaurants, and a new login address.
 *
 * Nobody changes somebody else's login address directly (V2M-A3). An
 * `email` that differs from the account's starts the same confirmed change
 * the person would start in their own account (lib/email-change.ts): a link
 * goes to the new address and takes effect when the person confirms it, the
 * old address is told who asked and can undo it for seven days. Until then
 * the answer carries the old address and `pendingEmail`. The answer is the
 * same whether or not the new address belongs to another account, so the
 * route does not tell which addresses are registered. Platform staff go the
 * same way; for a person who lost mailbox and password that is the reset
 * path: staff start the change, the person confirms it from the new mailbox
 * and then sets a password through "Passwort vergessen".
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const scope = await authorize(["platform.users.manage", "org.users.manage"]);
  if (scope instanceof Response) return scope;

  const { id } = await params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage", code: "INVALID_JSON" }, { status: 400 });
  }
  const parsed = userUpdateApiSchema.safeParse(body);
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return Response.json(
      { error: Object.values(errors)[0] ?? "Ungültige Eingabe", errors, code: "VALIDATION_FAILED" },
      { status: 400 }
    );
  }
  const data = parsed.data;

  const [target, targetErr] = await loadManagedUser(scope, id);
  if (targetErr) return targetErr;

  const updates: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };

  if (data.firstName !== undefined) updates.firstName = data.firstName;
  if (data.lastName !== undefined) updates.lastName = data.lastName;

  const newEmail = data.email !== undefined && data.email !== target.email ? data.email : null;
  if (newEmail) {
    // The own address is changed in the own account, where it needs the
    // password; this route must not be a way around that.
    if (target.id === scope.user.id) {
      return apiError("OWN_ACCOUNT", {
        error: "Ihre eigene Anmelde-Adresse ändern Sie unter „Mein Konto“. Dort bestätigen Sie die Änderung mit Ihrem Passwort.",
        errors: { email: "Bitte ändern Sie Ihre eigene Adresse unter „Mein Konto“." },
      });
    }
    const attempts = await rateLimitDb(`platform-email-change:${scope.user.id}`, 20, 60 * 60 * 1000);
    if (!attempts.ok) {
      return apiError("RATE_LIMITED", { error: "Zu viele Versuche. Bitte versuchen Sie es später erneut." });
    }
    // Refused before anything is saved, the name included.
    const waiting = await pendingEmailChange(target.id);
    if (waiting) return apiError("EMAIL_CHANGE_PENDING", { pendingEmail: waiting });
  }

  if (data.orgId !== undefined) {
    if (scope.orgId !== null) {
      // Org owners cannot move accounts between organisations.
      if (data.orgId !== scope.orgId) {
        return Response.json(
          { error: "Sie können die Organisation nicht ändern", code: "FORBIDDEN" },
          { status: 403 }
        );
      }
    } else if (data.orgId && !(await organisationInScope(scope, data.orgId))) {
      return Response.json({ error: "Organisation nicht gefunden", code: "INVALID_PARAMETER" }, { status: 400 });
    }
    updates.orgId = data.orgId;
  }

  // The role on this route is the one above the restaurants. A role inside
  // a restaurant belongs to the membership and is changed there
  // (PATCH /api/platform/users/[id]/restaurants/[restaurantId]): writing it
  // here would change the label of the account and nothing the person can do.
  if (
    data.role !== undefined &&
    data.accountRole === undefined &&
    !isAboveRestaurantRole(data.role) &&
    data.role !== target.role
  ) {
    return apiError("ROLE_IS_PER_RESTAURANT", {
      errors: { role: API_ERRORS.ROLE_IS_PER_RESTAURANT.error },
    });
  }
  const wanted: AccountLevel | undefined =
    data.accountRole ??
    (data.role !== undefined && isAboveRestaurantRole(data.role) ? accountLevelOf(data.role) : undefined);
  const levelBefore = accountLevelOf(target.role);
  if (wanted !== undefined && wanted !== levelBefore) {
    // Only the platform hands out or takes away a role above the restaurants.
    if (scope.orgId !== null) {
      return Response.json(
        { error: "Diese Rolle dürfen Sie nicht vergeben", code: "FORBIDDEN" },
        { status: 403 }
      );
    }
    // Never let the last platform admin be demoted out of the role.
    if (await isLastPlatformAdmin(id)) {
      return Response.json(
        { error: "Der letzte Plattform-Administrator kann nicht herabgestuft werden", code: "LAST_PLATFORM_ADMIN" },
        { status: 409 }
      );
    }
    // An organisation owner owns an organisation: the one of the account.
    const orgAfter = data.orgId !== undefined ? data.orgId : target.orgId;
    if (wanted === "org_owner" && !orgAfter) {
      return validationError({
        accountRole:
          "Ein Organisationsinhaber braucht eine Organisation. Bitte wählen Sie zuerst die Organisation des Kontos.",
      });
    }
    updates.role = storedRoleFor(wanted, target.role) as (typeof users.$inferInsert)["role"];
  }
  // Without an organisation there is nothing to own.
  if (data.orgId === null && accountLevelOf(updates.role ?? target.role) === "org_owner") {
    return validationError({
      orgId:
        "Ein Organisationsinhaber braucht eine Organisation. Bitte ändern Sie zuerst die Rolle auf Konto-Ebene.",
    });
  }

  try {
    const [updated] = await db
      .update(users)
      .set(updates)
      .where(eq(users.id, id))
      .returning(userColumns);
    if (updated) {
      await recordEvent(scope, {
        action: "platform.user.updated",
        restaurantId: null,
        organisationId: updated.orgId,
        entity: { type: "user", id: updated.id, label: personName(updated) },
        // A role above the restaurants decides what the person may open.
        ...(accountLevelOf(target.role) !== accountLevelOf(updated.role) || target.orgId !== updated.orgId
          ? { reauthorize: { userId: updated.id } }
          : {}),
        changes: [
          ...change(
            "accountRole",
            accountLevelLabel(accountLevelOf(target.role)),
            accountLevelLabel(accountLevelOf(updated.role)),
          ),
          ...(target.orgId !== updated.orgId
            ? change(
                "organisation",
                await organisationName(target.orgId),
                await organisationName(updated.orgId),
              )
            : []),
          ...touched(target, updated, ["firstName", "lastName", "email"]),
        ],
      });
    }
    if (!updated) return Response.json(updated);
    const accountLevel = accountLevelOf(updated.role);
    const answer = { ...updated, accountLevel, accountLevelLabel: accountLevelLabel(accountLevel) };
    if (!newEmail) return Response.json({ ...answer, pendingEmail: await pendingEmailChange(updated.id) });

    const started = await requestEmailChange(
      { id: updated.id, email: updated.email, firstName: updated.firstName },
      newEmail,
      new Date(),
      { name: personName(scope.user) },
    );
    if (!started.ok) return apiError("EMAIL_CHANGE_PENDING", { pendingEmail: started.pending });
    // The entry says that a change was asked for and by whom, never to
    // which address.
    await recordEvent(scope, {
      action: "account.email_change.requested",
      restaurantId: null,
      organisationId: updated.orgId,
      entity: { type: "user", id: updated.id, label: personName(updated) },
    });
    return Response.json({
      ...answer,
      pendingEmail: started.pending,
      emailChangeRequested: true,
      mailed: started.mailed,
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      return Response.json(
        { error: "Diese E-Mail-Adresse wird bereits verwendet", code: "EMAIL_TAKEN" },
        { status: 409 }
      );
    }
    throw err;
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const scope = await authorize(["platform.users.manage", "org.users.manage"]);
  if (scope instanceof Response) return scope;

  const { id } = await params;

  if (id === scope.user.id) {
    return Response.json(
      { error: "Sie können Ihr eigenes Konto nicht löschen", code: "OWN_ACCOUNT" },
      { status: 409 }
    );
  }

  const [target, targetErr] = await loadManagedUser(scope, id);
  if (targetErr) return targetErr;

  if (await isLastPlatformAdmin(id)) {
    return Response.json(
      { error: "Der letzte Plattform-Administrator kann nicht gelöscht werden", code: "LAST_PLATFORM_ADMIN" },
      { status: 409 }
    );
  }

  // A restaurant must not lose its only owner this way either.
  const orphaned = await restaurantsWhereLastOwner(target.id);
  if (orphaned.length > 0) {
    const names = await db
      .select({ name: restaurants.name })
      .from(restaurants)
      .where(inArray(restaurants.id, orphaned));
    return Response.json(
      {
        error: `Dieses Konto ist die einzige Inhaberin bzw. der einzige Inhaber von: ${names
          .map((r) => r.name)
          .join(", ")}. Bitte geben Sie dort zuerst einer anderen Person die Inhaberrolle.`,
        code: "LAST_OWNER",
        restaurantIds: orphaned,
      },
      { status: 409 }
    );
  }

  // Memberships, devices and tokens cascade via FK. API keys the account
  // created stay with their restaurant. The sessions of the person's
  // staff-app devices are noted first, so that a tablet which asks for its
  // session afterwards hears that its person left the team and not that
  // somebody unpaired the tablet (MA-19).
  await db.transaction(async (tx) => {
    const devices = await tx
      .select({ id: staffDevices.id })
      .from(staffDevices)
      .where(eq(staffDevices.userId, id));
    await noteDeviceSessionsOfLeaver(tx, devices.map((d) => d.id));
    await tx.delete(users).where(eq(users.id, id));
  });

  await recordEvent(scope, {
    action: "platform.user.deleted",
    restaurantId: null,
    organisationId: target.orgId,
    entity: { type: "user", id: target.id, label: personName(target) },
  });

  return Response.json({ success: true });
}
