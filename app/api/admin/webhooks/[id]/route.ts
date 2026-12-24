import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { webhooks } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { type WebhookEvent } from "@/lib/webhooks";
import { recordEvent, change, diff, touched } from "@/lib/events";
import { apiError, isUuid, readJson } from "@/lib/api-errors";
import { parseWebhookInput, webhookHostRefusal, withMaskedSecret, type WebhookHostWarning } from "../_lib/input";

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

/** Team channels have routes of their own; their address is a secret this one would show. */
const ownWebhook = (id: string, restaurantId: string) =>
  and(eq(webhooks.id, id), eq(webhooks.restaurantId, restaurantId), eq(webhooks.kind, "webhook"));

const webhookNotFound = () => apiError("NOT_FOUND", { error: "Diesen Webhook gibt es nicht (mehr)." });

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("webhooks.read");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  if (!isUuid(id)) return webhookNotFound();

  const [hook] = await db
    .select()
    .from(webhooks)
    .where(ownWebhook(id, ctx.restaurantId))
    .limit(1);

  if (!hook) return webhookNotFound();

  return Response.json(withMaskedSecret(hook));
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("webhooks.manage");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  if (!isUuid(id)) return webhookNotFound();

  const body = await readJson(request);
  if (body instanceof Response) return body;

  const input = parseWebhookInput(body, "update");
  if (input instanceof Response) return input;
  let warning: WebhookHostWarning | null = null;
  if (input.url !== undefined) {
    const host = await webhookHostRefusal(input.url);
    if (host.refused) return host.refused;
    warning = host.warning;
  }

  const updates: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (v !== undefined) updates[k] = v;
  }
  if (Object.keys(updates).length === 0) return apiError("NO_CHANGES");
  if (updates.events) updates.events = updates.events as WebhookEvent[];
  updates.updatedAt = new Date();

  const [before] = await db
    .select()
    .from(webhooks)
    .where(ownWebhook(id, ctx.restaurantId))
    .limit(1);

  const [updated] = await db
    .update(webhooks)
    .set(updates)
    .where(ownWebhook(id, ctx.restaurantId))
    .returning();

  if (!updated) return webhookNotFound();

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

  const shown = withMaskedSecret(updated);
  return Response.json(warning ? { ...shown, warning } : shown);
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("webhooks.manage");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  if (!isUuid(id)) return webhookNotFound();

  const [deleted] = await db
    .delete(webhooks)
    .where(ownWebhook(id, ctx.restaurantId))
    .returning({ id: webhooks.id, name: webhooks.name });

  if (!deleted) return webhookNotFound();

  await recordEvent(ctx, {
    action: "webhook.deleted",
    entity: { type: "webhook", id: deleted.id, label: deleted.name },
  });

  return Response.json({ success: true, id: deleted.id });
}
