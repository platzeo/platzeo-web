import { type NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { apiError, isUuid } from "@/lib/api-errors";
import { db } from "@/lib/db";
import { apiKeys, webhookDeliveries, webhooks } from "@/lib/db/schema";
import { recordEvent } from "@/lib/events";
import { authorize } from "@/lib/permissions/authorize";
import { resendDelivery, webhookKeyEnded } from "@/lib/webhooks";

/**
 * POST /api/admin/webhooks/[id]/deliveries/[deliveryId]/resend
 * Sends one entry of the delivery log again and says how it went. Works for
 * team messages too, they use the same queue.
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; deliveryId: string }> },
) {
  const ctx = await authorize("webhooks.manage");
  if (ctx instanceof Response) return ctx;
  const { id, deliveryId } = await params;
  const gone = () => apiError("NOT_FOUND", { error: "Diese Zustellung gibt es nicht (mehr)." });
  if (!isUuid(id) || !isUuid(deliveryId)) return gone();

  const [row] = await db
    .select({ hook: webhooks, delivery: webhookDeliveries, keyEnded: webhookKeyEnded })
    .from(webhookDeliveries)
    .innerJoin(webhooks, eq(webhooks.id, webhookDeliveries.webhookId))
    .leftJoin(apiKeys, eq(apiKeys.id, webhooks.apiKeyId))
    .where(and(eq(webhookDeliveries.id, deliveryId), eq(webhooks.id, id), eq(webhooks.restaurantId, ctx.restaurantId)))
    .limit(1);
  if (!row) return gone();

  // As for every other delivery: nothing leaves for somebody who was cut off.
  if (row.keyEnded) return apiError("WEBHOOK_KEY_ENDED");
  if (!row.hook.active) return apiError("WEBHOOK_PAUSED");

  const result = await resendDelivery(row.hook, row.delivery);
  if (result === "unsendable") return apiError("WEBHOOK_DELIVERY_NOT_REPEATABLE");
  if (result === "running") return apiError("WEBHOOK_DELIVERY_RUNNING");
  await recordEvent(ctx, {
    action: "webhook.resent",
    entity: { type: "webhook", id: row.hook.id, label: row.hook.name },
  });
  return Response.json(result);
}
