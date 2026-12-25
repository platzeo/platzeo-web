import { hasIllFormedText, readJson, validationError } from "@/lib/api-errors";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { FOUNDING_PARTNER_EMAIL } from "@/lib/billing/plan-texts";
import { CONTACT_TOPICS, contactSchema } from "@/lib/contact/rules";
import { layout, paragraph } from "@/lib/email/templates";
import { sendMail } from "@/lib/email/transport";
import { clientIp, escapeHtml } from "@/lib/security";

/**
 * POST /api/contact   { topic, name, email, message }
 *
 * The contact form of the public site. The message goes to our mailbox, an
 * answer goes to the person. Nothing is sent to the address that was typed:
 * anybody could type somebody else's. Nothing is stored.
 */
export async function POST(request: Request) {
  const limit = await rateLimitDb(`contact:ip:${clientIp(request)}`, 5, 60 * 60_000);
  if (!limit.ok) {
    return Response.json(
      { error: "Sie haben uns gerade mehrmals geschrieben. Bitte versuchen Sie es später erneut.", code: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }

  const input = await readJson(request);
  if (input instanceof Response) return input;
  if (hasIllFormedText(input)) return validationError({ message: "Bitte prüfen Sie Ihre Nachricht." });
  const parsed = contactSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { topic, name, email, message } = parsed.data;

  const sent = await sendMail({
    to: FOUNDING_PARTNER_EMAIL,
    replyTo: email,
    subject: `${CONTACT_TOPICS[topic]}: ${name}`,
    html: layout(
      `${paragraph(`${escapeHtml(name)}, ${escapeHtml(email)}`)}
      ${paragraph(escapeHtml(message).replaceAll("\n", "<br>"))}`,
      "platform",
      "de",
      "Diese Nachricht kommt aus dem Kontaktformular auf platzeo.de. Eine Antwort geht an die Person.",
    ),
  });
  if (!sent) {
    return Response.json(
      { error: `Die Nachricht konnte nicht gesendet werden. Bitte schreiben Sie an ${FOUNDING_PARTNER_EMAIL}.`, code: "MAIL_FAILED" },
      { status: 502 },
    );
  }
  return Response.json({ ok: true });
}
