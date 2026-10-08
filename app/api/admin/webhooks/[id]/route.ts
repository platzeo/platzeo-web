import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { webhooks } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { WEBHOOK_EVENTS, type WebhookEvent } from "@/lib/webhooks";
import { isPublicHttpUrl } from "@/lib/security";
import { recordEvent, change, diff, touched } from "@/lib/events";
import { z } from "zod";

const AUDIT_DIFF_FIELDS = [
  "name",
  "events",
  "active",
  "method",
  "payloadTemplate",
  "retryEnabled",
  "maxRetries",
  "timeoutMs",
  "contentType",
];

/** A webhook URL as the audit log shows it: no credentials, no query string (both can carry tokens). */
function urlForAudit(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return "(ungültig)";
  }
}

const webhookUpdateSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  url: z
    .string()
    .url()
    .max(2000)
    .refine(
      (u) => isPublicHttpUrl(u).ok,
      "URL must be a public https endpoint",
    )
    .optional(),
  description: z.string().max(1000).nullable().optional(),
  events: z.array(z.enum(WEBHOOK_EVENTS)).min(1).optional(),
  active: z.boolean().optional(),
  headers: z.record(z.string(), z.string()).optional(),
  method: z.enum(["POST", "PUT", "PATCH"]).optional(),
  payloadTemplate: z.enum(["standard", "raw"]).optional(),
  retryEnabled: z.boolean().optional(),
  maxRetries: z.number().int().min(0).max(10).optional(),
  timeoutMs: z.number().int().min(1000).max(30000).optional(),
  contentType: z.string().max(50).optional(),
});

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("webhooks.read");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;

  const [hook] = await db
    .select()
    .from(webhooks)
    .where(and(eq(webhooks.id, id), eq(webhooks.restaurantId, ctx.restaurantId)))
    .limit(1);

  if (!hook) return notFound("Webhook not found");

  return Response.json({ ...hook, secret: maskSecret(hook.secret) });
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("webhooks.manage");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = webhookUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", details: parsed.error.flatten().fieldErrors },
      { status: 400 },
    );
  }

  const updates: Record<string, unknown> = { updatedAt: new Date() };
  for (const [k, v] of Object.entries(parsed.data)) {
    if (v !== undefined) updates[k] = v;
  }
  if (updates.events) updates.events = updates.events as WebhookEvent[];

  const [before] = await db
    .select()
    .from(webhooks)
    .where(and(eq(webhooks.id, id), eq(webhooks.restaurantId, ctx.restaurantId)))
    .limit(1);

  const [updated] = await db
    .update(webhooks)
    .set(updates)
    .where(and(eq(webhooks.id, id), eq(webhooks.restaurantId, ctx.restaurantId)))
    .returning();

  if (!updated) return notFound("Webhook not found");

  if (before) {
    const urlShown = change("url", urlForAudit(before.url), urlForAudit(updated.url));
    await recordEvent(ctx, {
      action: "webhook.updated",
      entity: { type: "webhook", id: updated.id, label: updated.name },
      changes: [
        ...diff(before, updated, AUDIT_DIFF_FIELDS),
        // Only the query string changed: that it changed is all that is kept.
        ...(urlShown.length > 0 ? urlShown : touched(before, updated, ["url"])),
        // Header values and the description are never stored, only that they changed.
        ...touched(before, updated, ["headers", "description"]),
      ],
    });
  }

  return Response.json({ ...updated, secret: maskSecret(updated.secret) });
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("webhooks.manage");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;

  const [deleted] = await db
    .delete(webhooks)
    .where(and(eq(webhooks.id, id), eq(webhooks.restaurantId, ctx.restaurantId)))
    .returning({ id: webhooks.id, name: webhooks.name });

  if (!deleted) return notFound("Webhook not found");

  await recordEvent(ctx, {
    action: "webhook.deleted",
    entity: { type: "webhook", id: deleted.id, label: deleted.name },
  });

  return Response.json({ success: true, id: deleted.id });
}

function maskSecret(secret: string): string {
  if (secret.length < 12) return "••••••••";
  return secret.slice(0, 8) + "•".repeat(16) + secret.slice(-4);
}
