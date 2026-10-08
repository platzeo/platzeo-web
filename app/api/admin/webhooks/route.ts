import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { webhooks } from "@/lib/db/schema";
import { desc, eq } from "drizzle-orm";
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
    .where(eq(webhooks.restaurantId, ctx.restaurantId))
    .orderBy(desc(webhooks.createdAt));

  // Never the secret itself: a read shows a masked hint.
  return Response.json(rows.map(withMaskedSecret));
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
