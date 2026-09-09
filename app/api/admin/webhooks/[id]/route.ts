import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { webhooks } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { requireRestaurantAuth, requireRole, STAFF_ADMIN_ROLES } from "@/lib/api-auth";
import { WEBHOOK_EVENTS, type WebhookEvent } from "@/lib/webhooks";
import { isPublicHttpUrl } from "@/lib/security";
import { z } from "zod";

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
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const { id } = await params;

  const [hook] = await db
    .select()
    .from(webhooks)
    .where(and(eq(webhooks.id, id), eq(webhooks.restaurantId, restaurantId)))
    .limit(1);

  if (!hook) return Response.json({ error: "Webhook not found" }, { status: 404 });

  return Response.json({ ...hook, secret: maskSecret(hook.secret) });
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_ADMIN_ROLES);
  if (forbidden) return forbidden;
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

  const [updated] = await db
    .update(webhooks)
    .set(updates)
    .where(and(eq(webhooks.id, id), eq(webhooks.restaurantId, restaurantId)))
    .returning();

  if (!updated) return Response.json({ error: "Webhook not found" }, { status: 404 });

  return Response.json({ ...updated, secret: maskSecret(updated.secret) });
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_ADMIN_ROLES);
  if (forbidden) return forbidden;
  const { id } = await params;

  const [deleted] = await db
    .delete(webhooks)
    .where(and(eq(webhooks.id, id), eq(webhooks.restaurantId, restaurantId)))
    .returning({ id: webhooks.id });

  if (!deleted) return Response.json({ error: "Webhook not found" }, { status: 404 });

  return Response.json({ success: true, id: deleted.id });
}

function maskSecret(secret: string): string {
  if (secret.length < 12) return "••••••••";
  return secret.slice(0, 8) + "•".repeat(16) + secret.slice(-4);
}
