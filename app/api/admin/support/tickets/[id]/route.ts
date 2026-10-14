import { apiError, readJson, validationError } from "@/lib/api-errors";
import { closeTicket, getTicket, replyToTicket } from "@/lib/support/tickets";
import {
  SUPPORT_BODY_MAX,
  isProblem,
  readAttachments,
  readText,
  supportCaller,
  ticketId,
  unavailable,
} from "../../_lib/person";

const NOT_FOUND = { error: "Diese Anfrage gibt es nicht, oder sie gehört zu einem anderen Konto." };

type Params = { params: Promise<{ id: string }> };

/** GET /api/admin/support/tickets/[id]: the request with its messages. */
export async function GET(_request: Request, { params }: Params) {
  const caller = await supportCaller();
  if (caller instanceof Response) return caller;
  const id = ticketId((await params).id);
  if (id === null) return apiError("NOT_FOUND", NOT_FOUND);
  try {
    const ticket = await getTicket(caller.person, id);
    if (!ticket) return apiError("NOT_FOUND", NOT_FOUND);
    return Response.json({ ticket }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return unavailable(err);
  }
}

/**
 * POST /api/admin/support/tickets/[id]: a reply.
 * Body: { body, attachments?: [{ name, type, data (base64) }] }
 */
export async function POST(request: Request, { params }: Params) {
  const caller = await supportCaller();
  if (caller instanceof Response) return caller;
  const id = ticketId((await params).id);
  if (id === null) return apiError("NOT_FOUND", NOT_FOUND);
  const input = await readJson(request);
  if (input instanceof Response) return input;

  const body = readText(input.body, "body", SUPPORT_BODY_MAX, "Ihre Nachricht");
  const attachments = readAttachments(input.attachments);
  if (isProblem(body) || isProblem(attachments)) {
    const errors: Record<string, string> = {};
    if (isProblem(body)) errors.body = body.message;
    if (isProblem(attachments)) errors.attachments = attachments.message;
    return validationError(errors);
  }
  try {
    const ticket = await replyToTicket(caller.person, id, { body, attachments });
    if (!ticket) return apiError("NOT_FOUND", NOT_FOUND);
    return Response.json({ ticket });
  } catch (err) {
    return unavailable(err);
  }
}

/** PATCH /api/admin/support/tickets/[id]: { status: "closed" } marks it solved. */
export async function PATCH(request: Request, { params }: Params) {
  const caller = await supportCaller();
  if (caller instanceof Response) return caller;
  const id = ticketId((await params).id);
  if (id === null) return apiError("NOT_FOUND", NOT_FOUND);
  const input = await readJson(request);
  if (input instanceof Response) return input;
  if (input.status !== "closed") return validationError({ status: "Nur „closed“ ist möglich." });
  try {
    const ticket = await closeTicket(caller.person, id);
    if (!ticket) return apiError("NOT_FOUND", NOT_FOUND);
    return Response.json({ ticket });
  } catch (err) {
    return unavailable(err);
  }
}
