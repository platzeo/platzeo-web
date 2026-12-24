import { apiError, readJson } from "@/lib/api-errors";
import { keepCurrentSession } from "@/lib/auth";
import { sendTwoFactorMail } from "@/lib/email/two-factor";
import { recordEvent } from "@/lib/events";
import { personName } from "@/lib/events/actor";
import { authorize } from "@/lib/permissions/authorize";
import { confirmOwnChange } from "@/lib/two-factor/own-account";
import { hasTwoFactor, renewBackupCodes } from "@/lib/two-factor/store";

/**
 * POST /api/platform/settings/two-factor/backup-codes { currentPassword, code }
 * Ten new backup codes for the caller's own account, shown once. The old
 * ones stop working, every other browser session ends, the person gets a
 * mail.
 */
export async function POST(request: Request) {
  const ctx = await authorize("self");
  if (ctx instanceof Response) return ctx;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  if (!(await hasTwoFactor(ctx.user.id))) return apiError("TWO_FACTOR_NOT_ON");
  const refused = await confirmOwnChange(ctx.user, body);
  if (refused) return refused;

  const { backupCodes, sessionVersion } = await renewBackupCodes(ctx.user.id);
  await keepCurrentSession(ctx.user.id, sessionVersion);
  await recordEvent(ctx, {
    action: "account.two_factor.backup_codes_renewed",
    restaurantId: null,
    organisationId: ctx.user.orgId,
    entity: { type: "user", id: ctx.user.id, label: personName(ctx.user) },
    reauthorize: { userId: ctx.user.id },
  });
  void sendTwoFactorMail(ctx.user, { kind: "backup_codes_renewed" });
  return Response.json({ backupCodes }, { headers: { "Cache-Control": "no-store" } });
}
