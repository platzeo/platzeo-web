import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { webhooks } from "@/lib/db/schema";
import { desc, eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import {
  WEBHOOK_EVENTS,
  generateWebhookSecret,
  type WebhookEvent,
} from "@/lib/webhooks";
import { isPublicHttpUrl } from "@/lib/security";
import { recordEvent, initial } from "@/lib/events";
import { z } from "zod";

const webhookCreateSchema = z.object({
  name: z.string().min(1).max(100),
  url: z
    .string()
    .url()
    .max(2000)
    .refine(
      (u) => isPublicHttpUrl(u).ok,
      "URL must be a public https endpoint",
    ),
  description: z.string().max(1000).nullable().optional(),
  events: z.array(z.enum(WEBHOOK_EVENTS)).min(1),
  active: z.boolean().optional(),
  headers: z.record(z.string(), z.string()).optional(),
  method: z.enum(["POST", "PUT", "PATCH"]).optional(),
  payloadTemplate: z.enum(["standard", "raw"]).optional(),
  retryEnabled: z.boolean().optional(),
  maxRetries: z.number().int().min(0).max(10).optional(),
  timeoutMs: z.number().int().min(1000).max(30000).optional(),
  contentType: z.string().max(50).optional(),
});

export async function GET() {
  const ctx = await authorize("webhooks.read");
  if (ctx instanceof Response) return ctx;

  const rows = await db
    .select()
    .from(webhooks)
    .where(eq(webhooks.restaurantId, ctx.restaurantId))
    .orderBy(desc(webhooks.createdAt));

  return Response.json(
    rows.map((w) => ({
      ...w,
      secret: maskSecret(w.secret),
    })),
  );
}

export async function POST(request: NextRequest) {
  const ctx = await authorize("webhooks.manage");
  if (ctx instanceof Response) return ctx;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = webhookCreateSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", details: parsed.error.flatten().fieldErrors },
      { status: 400 },
    );
  }

  const [created] = await db
    .insert(webhooks)
    .values({
      restaurantId: ctx.restaurantId,
      name: parsed.data.name,
      url: parsed.data.url,
      description: parsed.data.description ?? null,
      events: parsed.data.events as WebhookEvent[],
      active: parsed.data.active ?? true,
      secret: generateWebhookSecret(),
      headers: parsed.data.headers ?? {},
      method: parsed.data.method ?? "POST",
      payloadTemplate: parsed.data.payloadTemplate ?? "standard",
      retryEnabled: parsed.data.retryEnabled ?? true,
      maxRetries: parsed.data.maxRetries ?? 3,
      timeoutMs: parsed.data.timeoutMs ?? 10000,
      contentType: parsed.data.contentType ?? "application/json",
    })
    .returning();

  // Events and state only: never the secret or the header values.
  await recordEvent(ctx, {
    action: "webhook.created",
    entity: { type: "webhook", id: created.id, label: created.name },
    changes: initial({ events: created.events, active: created.active }, ["events", "active"]),
  });

  // Return the full secret ONCE on creation so admin can copy it.
  return Response.json(created, { status: 201 });
}

function maskSecret(secret: string): string {
  if (secret.length < 12) return "••••••••";
  return secret.slice(0, 8) + "•".repeat(16) + secret.slice(-4);
}
