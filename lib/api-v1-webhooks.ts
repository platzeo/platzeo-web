/**
 * Webhooks an application sets up for itself with its API key (Zapier, n8n
 * and the like). A key sees and ends only its own. They stop with the key:
 * revoked or expired, nothing is sent any more (lib/webhooks.ts).
 */
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { webhooks } from "@/lib/db/schema";
import { initial, recordEvent } from "@/lib/events";
import type { ApiContext } from "@/lib/permissions/authorize";
import { generateWebhookSecret, type WebhookEvent } from "@/lib/webhooks";

export const MAX_WEBHOOKS_PER_KEY = 25;

type Row = typeof webhooks.$inferSelect;

const shown = (row: Row) => ({
  id: row.id,
  name: row.name,
  url: row.url,
  events: row.events,
  active: row.active,
  createdAt: row.createdAt.toISOString(),
});

const own = (ctx: ApiContext) => and(eq(webhooks.restaurantId, ctx.restaurantId), eq(webhooks.apiKeyId, ctx.actor.apiKeyId!));

export async function listV1Webhooks(ctx: ApiContext) {
  return (await db.select().from(webhooks).where(own(ctx)).orderBy(desc(webhooks.createdAt))).map(shown);
}

export async function createV1Webhook(ctx: ApiContext, input: { name: string; url: string; events: WebhookEvent[] }) {
  const [row] = await db
    .insert(webhooks)
    .values({
      ...input,
      restaurantId: ctx.restaurantId,
      events: [...new Set(input.events)],
      secret: generateWebhookSecret(),
      apiKeyId: ctx.actor.apiKeyId,
    })
    .returning();
  await recordEvent(ctx, {
    action: "webhook.created",
    entity: { type: "webhook", id: row.id, label: row.name },
    changes: initial({ events: row.events, active: row.active }, ["events", "active"]),
  });
  return { ...shown(row), secret: row.secret };
}

export async function deleteV1Webhook(ctx: ApiContext, id: string): Promise<boolean> {
  const [row] = await db.delete(webhooks).where(and(own(ctx), eq(webhooks.id, id))).returning();
  if (!row) return false;
  await recordEvent(ctx, { action: "webhook.deleted", entity: { type: "webhook", id: row.id, label: row.name } });
  return true;
}
