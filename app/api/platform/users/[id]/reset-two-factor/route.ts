import { type NextRequest } from "next/server";
import { loadManagedUser, resetTwoFactor } from "@/lib/account";
import { apiError, readJson, validationError } from "@/lib/api-errors";
import { sendTwoFactorMail } from "@/lib/email/two-factor";
import { recordEvent } from "@/lib/events";
import { personName } from "@/lib/events/actor";
import { authorize } from "@/lib/permissions/authorize";
import { hasVisibleCharacter } from "@/lib/visible-text";

const MAX_REASON = 500;

/**
 * POST /api/platform/users/[id]/reset-two-factor { reason }
 *
 * For a person who lost phone and backup codes: takes the second step off
 * the account. Platform admins only, an organisation owner cannot. Needs a
 * reason, which goes into the activity log; ends every session of the
 * account (browsers, staff devices, connected apps) and mails the person.
 *
 * Not for the own account: switching that off needs the password and a code.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const scope = await authorize("platform.users.manage");
  if (scope instanceof Response) return scope;

  const { id } = await params;
  const [target, targetErr] = await loadManagedUser(scope, id);
  if (targetErr) return targetErr;

  const body = await readJson(request);
  if (body instanceof Response) return body;
  const reason = typeof body.reason === "string" ? body.reason.replace(/\s+/g, " ").trim() : "";
  if (!hasVisibleCharacter(reason)) return validationError({ reason: "Bitte geben Sie einen Grund an." });
  if (reason.length > MAX_REASON) {
    return validationError({ reason: `Der Grund darf höchstens ${MAX_REASON} Zeichen lang sein.` });
  }
  if (target.id === scope.user.id) {
    return apiError("FORBIDDEN", {
      error: "Ihre eigene Zwei-Faktor-Anmeldung setzt ein anderer Plattform-Admin zurück.",
    });
  }

  if (!(await resetTwoFactor(target.id))) return apiError("TWO_FACTOR_NOT_ON");

  await recordEvent(scope, {
    action: "platform.user.two_factor_reset",
    restaurantId: null,
    organisationId: target.orgId,
    entity: { type: "user", id: target.id, label: personName(target) },
    summary: `Zwei-Faktor-Anmeldung zurückgesetzt: ${personName(target)}. Grund: ${reason}`,
    meta: { reason },
    reauthorize: { userId: target.id },
  });
  const mailed = await sendTwoFactorMail(target, { kind: "reset" });
  return Response.json({ success: true, mailed });
}
