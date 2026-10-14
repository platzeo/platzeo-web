import { readJson, validationError } from "@/lib/api-errors";
import { createTicket, listTickets } from "@/lib/support/tickets";
import { SUPPORT_SUBJECT_MAX, supportTopic } from "@/lib/support/topics";
import {
  SUPPORT_BODY_MAX,
  isProblem,
  readAttachments,
  readText,
  requestContext,
  supportCaller,
  unavailable,
} from "../_lib/person";

/** GET /api/admin/support/tickets: the person's requests, newest activity first. */
export async function GET() {
  const caller = await supportCaller();
  if (caller instanceof Response) return caller;
  try {
    return Response.json({ tickets: await listTickets(caller.person) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return unavailable(err);
  }
}

/**
 * POST /api/admin/support/tickets: a new request.
 * Body: { topic, subject, body, attachments?: [{ name, type, data (base64) }], page? }
 */
export async function POST(request: Request) {
  const caller = await supportCaller();
  if (caller instanceof Response) return caller;
  const input = await readJson(request);
  if (input instanceof Response) return input;

  const errors: Record<string, string> = {};
  const topic = supportTopic(typeof input.topic === "string" ? input.topic : null);
  if (!topic) errors.topic = "Bitte wählen Sie ein Thema.";
  const subject = readText(input.subject, "subject", SUPPORT_SUBJECT_MAX, "einen Betreff");
  if (isProblem(subject)) errors.subject = subject.message;
  const body = readText(input.body, "body", SUPPORT_BODY_MAX, "Ihre Nachricht");
  if (isProblem(body)) errors.body = body.message;
  const attachments = readAttachments(input.attachments);
  if (isProblem(attachments)) errors.attachments = attachments.message;
  if (Object.keys(errors).length > 0 || !topic || isProblem(subject) || isProblem(body) || isProblem(attachments)) {
    return validationError(errors);
  }

  const context = await requestContext(caller, request, input.page);
  try {
    const created = await createTicket(
      caller.person,
      {
        topic: topic.id,
        subject,
        body,
        attachments,
      },
      context,
    );
    return Response.json(created, { status: 201 });
  } catch (err) {
    return unavailable(err);
  }
}
