import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { webhooks } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { deliverTest, WEBHOOK_EVENTS, type WebhookEvent } from "@/lib/webhooks";
import { apiError, isUuid } from "@/lib/api-errors";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("webhooks.manage");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const webhookNotFound = () => apiError("NOT_FOUND", { error: "Diesen Webhook gibt es nicht (mehr)." });
  if (!isUuid(id)) return webhookNotFound();

  // The body is optional: without one the test sends the first event the
  // webhook listens to. A body that is there has to be JSON, and an event it
  // names has to exist.
  let event: WebhookEvent | undefined;
  const text = await request.text();
  if (text.trim() !== "") {
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return apiError("INVALID_JSON");
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) return apiError("INVALID_JSON");
    const named = (body as { event?: unknown }).event;
    if (named !== undefined && named !== null) {
      if (typeof named !== "string" || !(WEBHOOK_EVENTS as readonly string[]).includes(named)) {
        return apiError("WEBHOOK_EVENT_UNKNOWN", { errors: { event: "Dieses Ereignis gibt es nicht." } });
      }
      event = named as WebhookEvent;
    }
  }

  const [hook] = await db
    .select()
    .from(webhooks)
    .where(and(eq(webhooks.id, id), eq(webhooks.restaurantId, ctx.restaurantId)))
    .limit(1);

  if (!hook) return webhookNotFound();

  const result = await deliverTest(hook, event);
  // Do not return the remote response body: whoever can set the hook URL
  // would otherwise read through the admin what that address answers to a
  // request from this server. Status and reason only. `error` is the stored
  // reason (`HTTP 405`, `private_ip`, …); the page turns it into a sentence
  // with lib/webhook-delivery-text.ts.
  return Response.json({
    success: result.success,
    statusCode: result.statusCode,
    error: result.error,
    durationMs: result.durationMs,
    // Which event the sample was of.
    event: result.event,
  });
}
