import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { webhooks, webhookDeliveries } from "@/lib/db/schema";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { generateWebhookSecret, type WebhookEvent } from "@/lib/webhooks";
import { recordEvent, initial } from "@/lib/events";
import { readJson } from "@/lib/api-errors";
import { parseWebhookInput, webhookHostRefusal, withMaskedSecret } from "./_lib/input";

export async function GET() {
  const ctx = await authorize("webhooks.read");
  if (ctx instanceof Response) return ctx;

  const rows = await db
    .select()
    .from(webhooks)
    .where(and(eq(webhooks.restaurantId, ctx.restaurantId), eq(webhooks.kind, "webhook")))
    .orderBy(desc(webhooks.createdAt));

  // Whether the send that set `lastTriggeredAt`, `lastStatusCode` and
  // `lastError` was the test button. A test sets those three but is not
  // counted, so a card would otherwise read "Zuletzt fehlgeschlagen" next to
  // "0 fehlgeschlagen" (V2A-604). It is the newest entry of the log, leaving
  // out deliveries that were ended without a request: those do not touch the
  // webhook's status.
  const newest =
    rows.length === 0
      ? []
      : await db
          .selectDistinctOn([webhookDeliveries.webhookId], {
            webhookId: webhookDeliveries.webhookId,
            test: webhookDeliveries.test,
            success: webhookDeliveries.success,
            nextAttemptAt: webhookDeliveries.nextAttemptAt,
            deliveryId: webhookDeliveries.deliveryId,
          })
          .from(webhookDeliveries)
          .where(
            and(
              inArray(webhookDeliveries.webhookId, rows.map((r) => r.id)),
              sql`coalesce(${webhookDeliveries.error}, '') not like 'not sent:%'`,
            ),
          )
          .orderBy(webhookDeliveries.webhookId, desc(webhookDeliveries.createdAt), desc(webhookDeliveries.id));
  const lastWasTest = new Map(newest.map((d) => [d.webhookId, d.test]));
  // The newest attempt failed and another one is due: the event is counted
  // only when its last attempt is over, so the card must not call it failed
  // next to "0 fehlgeschlagen" (S2CH-3).
  //
  // The time of the next attempt stays on that row after the attempt was
  // made. When the attempt ended without a request ("not sent: the webhook
  // is switched off") the row is still the newest that counts, and a
  // paused webhook makes no attempt at all. So: another attempt is ahead
  // only when the webhook is active and its delivery has not been ended
  // unsent; an attempt that was due while the webhook was paused is over.
  const waiting = newest.filter((d) => !d.test && !d.success && d.nextAttemptAt !== null);
  const deliveryIds = waiting.map((d) => d.deliveryId).filter((id): id is string => id !== null);
  const endedUnsent =
    deliveryIds.length === 0
      ? []
      : await db
          .select({ deliveryId: webhookDeliveries.deliveryId, error: webhookDeliveries.error })
          .from(webhookDeliveries)
          .where(
            and(
              inArray(webhookDeliveries.deliveryId, deliveryIds),
              sql`${webhookDeliveries.error} like 'not sent:%'`,
            ),
          );
  const unsentReason = new Map(endedUnsent.map((d) => [d.deliveryId, d.error ?? ""]));
  const active = new Map(rows.map((r) => [r.id, r.active]));
  const retrying = new Set<string>();
  const stoppedByPause = new Set<string>();
  for (const d of waiting) {
    const reason = d.deliveryId ? unsentReason.get(d.deliveryId) : undefined;
    if (reason === undefined) {
      (active.get(d.webhookId) ? retrying : stoppedByPause).add(d.webhookId);
    } else if (reason.includes("switched off")) {
      stoppedByPause.add(d.webhookId);
    }
  }

  // Never the secret itself: a read shows a masked hint.
  return Response.json(
    rows.map((row) => ({
      ...withMaskedSecret(row),
      lastDeliveryTest: row.lastTriggeredAt !== null && lastWasTest.get(row.id) === true,
      lastDeliveryRetrying: row.lastTriggeredAt !== null && retrying.has(row.id),
      lastDeliveryStoppedByPause: row.lastTriggeredAt !== null && stoppedByPause.has(row.id),
    })),
  );
}

export async function POST(request: NextRequest) {
  const ctx = await authorize("webhooks.manage");
  if (ctx instanceof Response) return ctx;

  const body = await readJson(request);
  if (body instanceof Response) return body;

  const input = parseWebhookInput(body, "create");
  if (input instanceof Response) return input;
  // A public-looking name that leads into a private network (AR-11).
  const host = await webhookHostRefusal(input.url);
  if (host.refused) return host.refused;

  const [created] = await db
    .insert(webhooks)
    .values({
      restaurantId: ctx.restaurantId,
      name: input.name,
      url: input.url,
      description: input.description ?? null,
      events: input.events as WebhookEvent[],
      active: input.active ?? true,
      secret: generateWebhookSecret(),
      headers: input.headers ?? {},
      method: input.method ?? "POST",
      payloadTemplate: input.payloadTemplate ?? "standard",
      retryEnabled: input.retryEnabled ?? true,
      maxRetries: input.maxRetries ?? 3,
      timeoutMs: input.timeoutMs ?? 10000,
      contentType: input.contentType ?? "application/json",
    })
    .returning();

  // Events and state only: never the secret or the header values.
  await recordEvent(ctx, {
    action: "webhook.created",
    entity: { type: "webhook", id: created.id, label: created.name },
    changes: initial({ events: created.events, active: created.active }, ["events", "active"]),
  });

  // The one answer that carries the whole secret, so it can be copied now.
  // `warning` is there when the host of the address gave no answer (V2M-1).
  return Response.json(host.warning ? { ...created, warning: host.warning } : created, { status: 201 });
}
