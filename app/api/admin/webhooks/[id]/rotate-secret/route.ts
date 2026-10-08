import { db } from "@/lib/db";
import { webhooks } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { generateWebhookSecret } from "@/lib/webhooks";
import { recordEvent } from "@/lib/events";
import { apiError, isUuid } from "@/lib/api-errors";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("webhooks.manage");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const webhookNotFound = () => apiError("NOT_FOUND", { error: "Diesen Webhook gibt es nicht (mehr)." });
  if (!isUuid(id)) return webhookNotFound();

  const secret = generateWebhookSecret();
  const [updated] = await db
    .update(webhooks)
    .set({ secret, updatedAt: new Date() })
    .where(and(eq(webhooks.id, id), eq(webhooks.restaurantId, ctx.restaurantId)))
    .returning();

  if (!updated) return webhookNotFound();

  // No values: that the secret was renewed is all the entry says.
  await recordEvent(ctx, {
    action: "webhook.secret.rotated",
    entity: { type: "webhook", id: updated.id, label: updated.name },
  });

  // The new secret, this once. The old one stops signing with this answer.
  return Response.json({ id: updated.id, secret });
}
