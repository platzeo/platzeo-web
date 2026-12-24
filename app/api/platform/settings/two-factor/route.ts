import { apiError, readJson } from "@/lib/api-errors";
import { rateLimitDb, rememberLoginAddress } from "@/lib/api-rate-limit";
import { keepCurrentSession } from "@/lib/auth";
import { sendTwoFactorMail } from "@/lib/email/two-factor";
import { recordEvent } from "@/lib/events";
import { personName } from "@/lib/events/actor";
import { authorize } from "@/lib/permissions/authorize";
import { clientIp } from "@/lib/security";
import { twoFactorKey } from "@/lib/two-factor/key";
import { codeRefused, confirmOwnChange, confirmPassword, hasOwnPassword, tooManyAttempts } from "@/lib/two-factor/own-account";
import { isTwoFactorRequired } from "@/lib/two-factor/people";
import {
  TWO_FACTOR_SCOPE,
  beginTwoFactorSetup,
  confirmTwoFactorSetup,
  hasTwoFactor,
  removeTwoFactor,
  twoFactorState,
} from "@/lib/two-factor/store";
import { toBase32, totpUri } from "@/lib/two-factor/totp";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * The two-factor login of the caller's own account.
 *
 *   GET     { available, enabledAt, backupCodesLeft, requiredBy, hasPassword, email }
 *   POST    { currentPassword } begin the setup  { key, uri }
 *           An account without a password sends { mailCode } instead, the
 *           code of POST /api/auth/login-code.
 *   PUT     { code } confirm it        { backupCodes }  (shown once)
 *   DELETE  { currentPassword, code }  switch it off
 *
 * The first three also work for a session that has to set the second step up
 * before it may do anything else. PUT and DELETE end every other browser
 * session of the account and mail the person.
 */
export async function GET() {
  const ctx = await authorize("self", { duringTwoFactorSetup: true });
  if (ctx instanceof Response) return ctx;
  const [state, requiredBy, hasPassword] = await Promise.all([
    twoFactorState(ctx.user.id),
    isTwoFactorRequired(ctx.user),
    hasOwnPassword(ctx.user.id),
  ]);
  return Response.json({ available: twoFactorKey() !== null, ...state, requiredBy, hasPassword, email: ctx.user.email }, { headers: NO_STORE });
}

export async function POST(request: Request) {
  const ctx = await authorize("self", { duringTwoFactorSetup: true });
  if (ctx instanceof Response) return ctx;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  // Whoever finds a browser left open must not be able to lock the owner out.
  const refused = await confirmPassword(ctx.user, body, "code_by_mail");
  if (refused) return refused;
  const setup = await beginTwoFactorSetup(ctx.user.id);
  if (!setup.ok) return apiError(setup.reason === "unavailable" ? "TWO_FACTOR_UNAVAILABLE" : "TWO_FACTOR_ALREADY_ON");
  return Response.json(
    { key: toBase32(setup.secret), uri: totpUri(setup.secret, ctx.user.email) },
    { headers: NO_STORE },
  );
}

export async function PUT(request: Request) {
  const ctx = await authorize("self", { duringTwoFactorSetup: true });
  if (ctx instanceof Response) return ctx;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const limit = await rateLimitDb(`two-factor:confirm:${ctx.user.id}`, 20, 15 * 60_000);
  if (!limit.ok) return tooManyAttempts(limit.retryAfter);

  const done = await confirmTwoFactorSetup(ctx.user.id, typeof body.code === "string" ? body.code.slice(0, 64) : "");
  if (!done.ok) {
    if (done.reason === "unavailable") return apiError("TWO_FACTOR_UNAVAILABLE");
    if (done.reason === "wrong") return codeRefused("wrong");
    return apiError((await hasTwoFactor(ctx.user.id)) ? "TWO_FACTOR_ALREADY_ON" : "TWO_FACTOR_NOT_STARTED");
  }
  await keepCurrentSession(ctx.user.id, done.sessionVersion, { secondStep: true });
  // The first right code came from here.
  await rememberLoginAddress(TWO_FACTOR_SCOPE, ctx.user.id, clientIp(request));
  await recordEvent(ctx, {
    action: "account.two_factor.enabled",
    restaurantId: null,
    organisationId: ctx.user.orgId,
    entity: { type: "user", id: ctx.user.id, label: personName(ctx.user) },
    reauthorize: { userId: ctx.user.id },
  });
  void sendTwoFactorMail(ctx.user, { kind: "enabled" });
  return Response.json({ backupCodes: done.backupCodes }, { headers: NO_STORE });
}

export async function DELETE(request: Request) {
  const ctx = await authorize("self");
  if (ctx instanceof Response) return ctx;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  if (!(await hasTwoFactor(ctx.user.id))) return apiError("TWO_FACTOR_NOT_ON");
  const requiredBy = await isTwoFactorRequired(ctx.user);
  if (requiredBy) {
    return apiError("TWO_FACTOR_REQUIRED", requiredBy === "organisation"
      ? { error: "Ihre Organisation verlangt die Zwei-Faktor-Anmeldung. Sie lässt sich nicht ausschalten." }
      : {});
  }
  const refused = await confirmOwnChange(ctx.user, body);
  if (refused) return refused;

  const sessionVersion = await removeTwoFactor(ctx.user.id);
  if (sessionVersion === null) return apiError("TWO_FACTOR_NOT_ON");
  await keepCurrentSession(ctx.user.id, sessionVersion);
  await recordEvent(ctx, {
    action: "account.two_factor.disabled",
    restaurantId: null,
    organisationId: ctx.user.orgId,
    entity: { type: "user", id: ctx.user.id, label: personName(ctx.user) },
    reauthorize: { userId: ctx.user.id },
  });
  void sendTwoFactorMail(ctx.user, { kind: "disabled" });
  return Response.json({ success: true });
}
