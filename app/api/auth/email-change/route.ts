import { z } from "zod";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { recordEvent } from "@/lib/events";
import { personName } from "@/lib/events/actor";
import { clientIp } from "@/lib/security";
import { confirmEmailChange, findEmailLink, objectToEmailChange } from "@/lib/email-change";

/**
 * The two links of a changed login address (page: app/invite/email).
 *
 *  - the link sent to the NEW address ("confirm"): pressing the button on the
 *    page makes the new address the login;
 *  - the link sent to the OLD address ("object"): "that was not me" discards
 *    the change and every change made after it, puts that address back and
 *    secures the account. It works until it was used or seven days passed,
 *    whatever happened to the change in between (lib/email-change.ts).
 *
 * Opening a link (GET) changes nothing: mail scanners follow links. Only the
 * POST the page sends after a click does.
 *
 *   GET  ?token=…      { kind, state, newEmail, oldEmail?, changed?, changedAgain? }
 *   POST { token }     carries the link's own action out
 */

const MESSAGES = {
  invalid: "Dieser Link ist ungültig.",
  missing: "Dieser Link ist unvollständig.",
  expired: "Dieser Link ist abgelaufen.",
  gone: "Diese Änderung ist nicht mehr offen.",
  taken: "Diese Adresse kann nicht als Anmelde-Adresse verwendet werden. Bitte wählen Sie in Ihrem Konto eine andere.",
  address_taken:
    "Ihre bisherige Adresse gehört inzwischen zu einem anderen Konto und konnte nicht wiederhergestellt werden. Das Konto ist gesichert: Alle Sitzungen wurden beendet und das Passwort gilt nicht mehr. Bitte schreiben Sie an support@platzeo.de.",
} as const;

function refused(state: keyof typeof MESSAGES, status: number): Response {
  return Response.json(
    { state, error: MESSAGES[state], code: `EMAIL_CHANGE_${state.toUpperCase()}` },
    { status },
  );
}

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token");
  if (!token) return refused("missing", 200);
  const link = await findEmailLink(token);
  if (!link) return refused("invalid", 200);
  // Whoever holds one of the two links got it by mail at one of the two
  // addresses, and each mail names the new address.
  return Response.json({
    kind: link.kind,
    state: link.state,
    newEmail: link.request.newEmail,
    // The notice went to the old address, so its holder knows it already.
    ...(link.kind === "object"
      ? { oldEmail: link.request.oldEmail, changed: link.changed, changedAgain: link.changedAgain }
      : {}),
  });
}

const bodySchema = z.object({ token: z.string().min(16).max(256) });

export async function POST(request: Request) {
  const limit = await rateLimitDb(`email-change:ip:${clientIp(request)}`, 30, 15 * 60 * 1000);
  if (!limit.ok) {
    return Response.json(
      { error: "Zu viele Versuche. Bitte versuchen Sie es später erneut.", code: "RATE_LIMITED" },
      { status: 429 },
    );
  }
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return refused("invalid", 400);

  const link = await findEmailLink(parsed.data.token);
  if (!link) return refused("invalid", 404);

  if (link.kind === "confirm") {
    if (link.state === "expired") return refused("expired", 410);
    if (link.state !== "pending") {
      return Response.json(
        { kind: "confirm", state: link.state, error: MESSAGES.gone, code: "EMAIL_CHANGE_GONE" },
        { status: 409 },
      );
    }
    const result = await confirmEmailChange(link.request);
    if (!result.ok) return refused(result.reason, 409);
    await recordEvent(
      { user: result.user, via: "email_link" },
      {
        action: "account.email_change.confirmed",
        restaurantId: null,
        organisationId: result.user.orgId,
        entity: { type: "user", id: result.user.id, label: personName(result.user) },
      },
    );
    return Response.json({ kind: "confirm", state: "confirmed", newEmail: result.user.email });
  }

  if (link.state === "expired") return refused("expired", 410);
  if (link.state === "done") {
    return Response.json(
      { kind: "object", state: "done", error: MESSAGES.gone, code: "EMAIL_CHANGE_GONE" },
      { status: 409 },
    );
  }
  const result = await objectToEmailChange(link.request);
  if (!result.ok && result.reason === "gone") return refused("gone", 409);
  await recordEvent(
    { user: result.user, via: "email_link" },
    {
      action: "account.email_change.objected",
      restaurantId: null,
      organisationId: result.user.orgId,
      entity: { type: "user", id: result.user.id, label: personName(result.user) },
      meta: { reverted: result.ok && result.reverted, ...(result.ok ? {} : { addressTaken: true }) },
      // Their sessions ended: open streams close and are authorised afresh.
      reauthorize: { userId: result.user.id },
    },
  );
  if (!result.ok) return refused("address_taken", 409);
  return Response.json({
    kind: "object",
    state: "secured",
    reverted: result.reverted,
    loginEmail: result.user.email,
    resetMailed: result.resetMailed,
  });
}
