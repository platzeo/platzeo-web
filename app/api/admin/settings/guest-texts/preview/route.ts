import { type NextRequest } from "next/server";
import { apiError, readJson, validationError } from "@/lib/api-errors";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { deliverMail } from "@/lib/email/transport";
import { sampleMail } from "@/lib/events/mail/guest-texts/sample";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { readOwnText } from "../input";

/**
 * POST /api/admin/settings/guest-texts/preview
 *
 * `{ mail, lang, above, below }`, saved or not → `{ subject, html }`: the
 * mail a guest would get, with a made-up reservation. With `send: true` it
 * also goes to the person who asks, and to nobody else.
 */
export async function POST(request: NextRequest) {
  const ctx = await authorize("settings.profile");
  if (ctx instanceof Response) return ctx;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const read = readOwnText(body);
  if ("errors" in read) return validationError(read.errors);

  const mail = await sampleMail(ctx.restaurantId, read.text, ctx.user.email);
  if (!mail) return notFound("Restaurant nicht gefunden");
  const { subject, html } = mail;
  if (body.send !== true) return Response.json({ subject, html });

  const limit = await rateLimitDb(`guest-text-test:${ctx.user.id}`, 20, 60 * 60_000);
  if (!limit.ok) {
    return Response.json(
      { error: "Sie haben in der letzten Stunde schon viele Tests gesendet. Bitte versuchen Sie es später erneut.", code: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }
  const sent = await deliverMail({ ...mail, subject: `Test: ${subject}` });
  if (!sent.ok) return apiError("MAIL_FAILED");
  return Response.json({ subject, html, sentTo: ctx.user.email });
}
