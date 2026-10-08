import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { webhooks } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { deliverTest, WEBHOOK_EVENTS, type WebhookEvent } from "@/lib/webhooks";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("webhooks.manage");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;

  const [hook] = await db
    .select()
    .from(webhooks)
    .where(and(eq(webhooks.id, id), eq(webhooks.restaurantId, ctx.restaurantId)))
    .limit(1);

  if (!hook) return notFound("Webhook not found");

  let event: WebhookEvent = "reservation.created";
  try {
    const body = await request.json();
    if (body?.event && WEBHOOK_EVENTS.includes(body.event)) {
      event = body.event as WebhookEvent;
    }
  } catch {
    // body is optional
  }

  const result = await deliverTest(hook, event);
  // Do not return the remote response body: an attacker who can set the hook
  // URL would otherwise get a blind-SSRF -> authenticated-SSRF uplift via the
  // admin UI. Echo status + error only.
  return Response.json({
    success: result.success,
    statusCode: result.statusCode,
    error: result.error,
    durationMs: result.durationMs,
  });
}
