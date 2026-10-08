import { type NextRequest } from "next/server";
import { fieldErrors } from "@/lib/api-errors";
import bcrypt from "bcryptjs";
import { authorize } from "@/lib/permissions/authorize";
import { setPasswordApiSchema } from "@/lib/validations";
import { loadManagedUser, setAccountPassword } from "@/lib/account";
import { recordEvent } from "@/lib/events";
import { personName } from "@/lib/events/actor";

/**
 * PUT /api/platform/users/[id]/password
 *
 * Admin sets a user's password directly (no current-password check, no
 * email round-trip). Any outstanding reset/invite tokens are burned so a
 * stale link cannot override the freshly set password, and every session of
 * that user ends (browsers, staff-app devices, connected apps).
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const scope = await authorize(["platform.users.set_password", "org.users.set_password"]);
  if (scope instanceof Response) return scope;

  const { id } = await params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage", code: "INVALID_JSON" }, { status: 400 });
  }
  const parsed = setPasswordApiSchema.safeParse(body);
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return Response.json(
      { error: errors.newPassword ?? "Passwort ist erforderlich", errors, code: "VALIDATION_FAILED" },
      { status: 400 }
    );
  }

  const [target, targetErr] = await loadManagedUser(scope, id);
  if (targetErr) return targetErr;

  const passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);

  await setAccountPassword(target.id, passwordHash);

  await recordEvent(scope, {
    action: "platform.user.password_set",
    restaurantId: null,
    organisationId: target.orgId,
    entity: { type: "user", id: target.id, label: personName(target) },
  });

  return Response.json({ success: true });
}
