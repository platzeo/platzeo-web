import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { db } from "@/lib/db";
import { webhooks, webhookDeliveries } from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { isPublicHttpUrl } from "@/lib/security";

export const WEBHOOK_EVENTS = [
  "reservation.created",
  "reservation.updated",
  "reservation.confirmed",
  "reservation.cancelled",
  "reservation.seated",
  "reservation.completed",
  "reservation.no_show",
  "guest.created",
  "guest.updated",
  "loyalty.card.created",
  "loyalty.stamp.added",
  "loyalty.reward.redeemed",
] as const;

export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export const WEBHOOK_EVENT_LABELS: Record<WebhookEvent, string> = {
  "reservation.created": "Reservierung erstellt",
  "reservation.updated": "Reservierung aktualisiert",
  "reservation.confirmed": "Reservierung bestätigt",
  "reservation.cancelled": "Reservierung storniert",
  "reservation.seated": "Gast eingecheckt",
  "reservation.completed": "Reservierung abgeschlossen",
  "reservation.no_show": "Gast nicht erschienen",
  "guest.created": "Neuer Gast",
  "guest.updated": "Gast aktualisiert",
  "loyalty.card.created": "Treuekarte erstellt",
  "loyalty.stamp.added": "Stempel/Punkte vergeben",
  "loyalty.reward.redeemed": "Prämie eingelöst",
};

export function generateWebhookSecret(): string {
  return "whsec_" + randomBytes(24).toString("hex");
}

export function signPayload(secret: string, timestamp: number, body: string): string {
  const hmac = createHmac("sha256", secret);
  hmac.update(`${timestamp}.${body}`);
  return hmac.digest("hex");
}

export function verifySignature(
  secret: string,
  timestamp: number,
  body: string,
  signature: string
): boolean {
  const expected = signPayload(secret, timestamp, body);
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(signature, "hex");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

interface DispatchOptions {
  restaurantId: string;
  event: WebhookEvent;
  data: Record<string, unknown>;
}

type WebhookRow = typeof webhooks.$inferSelect;

/**
 * Dispatch an event to every matching webhook for a restaurant.
 * Fire-and-forget: returns immediately, sends requests in the background,
 * and records each delivery attempt. Failures are logged but never thrown —
 * webhooks must not break the main request path.
 */
export function dispatchWebhook(opts: DispatchOptions): void {
  queueMicrotask(() => {
    void runDispatch(opts).catch((err) => {
      console.error("[webhooks] dispatch failed", err);
    });
  });
}

async function runDispatch(opts: DispatchOptions) {
  const { restaurantId, event, data } = opts;

  const hooks = await db
    .select()
    .from(webhooks)
    .where(
      and(
        eq(webhooks.restaurantId, restaurantId),
        eq(webhooks.active, true),
        sql`${webhooks.events}::jsonb @> ${JSON.stringify([event])}::jsonb`,
      ),
    );

  if (hooks.length === 0) return;

  await Promise.all(hooks.map((hook) => deliverWithRetry(hook, event, data)));
}

async function deliverWithRetry(
  hook: WebhookRow,
  event: WebhookEvent,
  data: Record<string, unknown>,
) {
  const maxAttempts = hook.retryEnabled ? Math.max(1, hook.maxRetries + 1) : 1;
  let attempt = 0;
  let lastSuccess = false;

  while (attempt < maxAttempts && !lastSuccess) {
    attempt += 1;
    const result = await deliverOnce(hook, event, data, attempt);
    lastSuccess = result.success;
    if (!lastSuccess && attempt < maxAttempts) {
      // Exponential backoff: 1s, 3s, 9s, …
      const delayMs = Math.min(30000, 1000 * Math.pow(3, attempt - 1));
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

interface DeliveryResult {
  success: boolean;
}

async function deliverOnce(
  hook: WebhookRow,
  event: WebhookEvent,
  data: Record<string, unknown>,
  attempt: number,
): Promise<DeliveryResult> {
  const timestamp = Math.floor(Date.now() / 1000);
  const deliveryId = crypto.randomUUID();

  const basePayload: Record<string, unknown> =
    hook.payloadTemplate === "raw"
      ? data
      : {
          id: deliveryId,
          event,
          timestamp,
          restaurantId: hook.restaurantId,
          data,
        };

  const body = JSON.stringify(basePayload);
  const signature = signPayload(hook.secret, timestamp, body);

  const headers: Record<string, string> = {
    "Content-Type": hook.contentType || "application/json",
    "User-Agent": "platzeo-Webhooks/1.0",
    "X-platzeo-Event": event,
    "X-platzeo-Delivery": deliveryId,
    "X-platzeo-Timestamp": String(timestamp),
    "X-platzeo-Signature": `t=${timestamp},v1=${signature}`,
    ...(hook.headers ?? {}),
  };

  const started = Date.now();
  let statusCode: number | null = null;
  let responseText: string | null = null;
  let errorMsg: string | null = null;
  let success = false;

  // Re-check the URL at dispatch time: a hook that was valid at creation
  // could still resolve to a private address now, and we never want to
  // issue signed requests at internal networks or cloud metadata.
  const urlCheck = isPublicHttpUrl(hook.url);
  if (!urlCheck.ok) {
    errorMsg = urlCheck.reason ?? "Blocked destination";
  } else {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), hook.timeoutMs || 10000);
      const res = await fetch(hook.url, {
        method: hook.method || "POST",
        headers,
        body,
        signal: controller.signal,
        redirect: "manual",
      }).finally(() => clearTimeout(timeout));

      statusCode = res.status;
      try {
        const text = await res.text();
        responseText = text.slice(0, 2000);
      } catch {
        responseText = null;
      }
      success = res.ok;
      if (!success) {
        errorMsg = `HTTP ${res.status}`;
      }
    } catch (err: unknown) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  const durationMs = Date.now() - started;

  try {
    await db.insert(webhookDeliveries).values({
      webhookId: hook.id,
      event,
      statusCode: statusCode ?? null,
      success,
      attempt,
      durationMs,
      requestBody: body.slice(0, 8000),
      responseBody: responseText,
      error: errorMsg,
    });

    await db
      .update(webhooks)
      .set({
        lastTriggeredAt: new Date(),
        lastStatusCode: statusCode ?? null,
        lastError: success ? null : errorMsg,
        successCount: success
          ? sql`${webhooks.successCount} + 1`
          : webhooks.successCount,
        failureCount: success
          ? webhooks.failureCount
          : sql`${webhooks.failureCount} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(webhooks.id, hook.id));
  } catch (err) {
    console.error("[webhooks] failed to record delivery", err);
  }

  return { success };
}

/**
 * Synchronous variant that sends immediately and waits. Use for the
 * "Test webhook" button so the admin sees the result without polling.
 */
export async function deliverTest(
  hook: WebhookRow,
  event: WebhookEvent = "reservation.created",
): Promise<{
  success: boolean;
  statusCode: number | null;
  responseBody: string | null;
  error: string | null;
  durationMs: number;
}> {
  const testData: Record<string, unknown> = {
    test: true,
    message: "This is a test event from platzeo",
    event,
    triggeredAt: new Date().toISOString(),
  };

  const timestamp = Math.floor(Date.now() / 1000);
  const deliveryId = crypto.randomUUID();
  const payload: Record<string, unknown> =
    hook.payloadTemplate === "raw"
      ? testData
      : {
          id: deliveryId,
          event,
          timestamp,
          restaurantId: hook.restaurantId,
          data: testData,
        };

  const body = JSON.stringify(payload);
  const signature = signPayload(hook.secret, timestamp, body);

  const headers: Record<string, string> = {
    "Content-Type": hook.contentType || "application/json",
    "User-Agent": "platzeo-Webhooks/1.0",
    "X-platzeo-Event": event,
    "X-platzeo-Delivery": deliveryId,
    "X-platzeo-Timestamp": String(timestamp),
    "X-platzeo-Signature": `t=${timestamp},v1=${signature}`,
    "X-platzeo-Test": "true",
    ...(hook.headers ?? {}),
  };

  const started = Date.now();
  let statusCode: number | null = null;
  let responseText: string | null = null;
  let errorMsg: string | null = null;
  let success = false;

  const urlCheck = isPublicHttpUrl(hook.url);
  if (!urlCheck.ok) {
    errorMsg = urlCheck.reason ?? "Blocked destination";
  } else {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), hook.timeoutMs || 10000);
      const res = await fetch(hook.url, {
        method: hook.method || "POST",
        headers,
        body,
        signal: controller.signal,
        redirect: "manual",
      }).finally(() => clearTimeout(timeout));

      statusCode = res.status;
      try {
        responseText = (await res.text()).slice(0, 2000);
      } catch {
        responseText = null;
      }
      success = res.ok;
      if (!success) errorMsg = `HTTP ${res.status}`;
    } catch (err: unknown) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  const durationMs = Date.now() - started;

  try {
    await db.insert(webhookDeliveries).values({
      webhookId: hook.id,
      event,
      statusCode: statusCode ?? null,
      success,
      attempt: 1,
      durationMs,
      requestBody: body.slice(0, 8000),
      responseBody: responseText,
      error: errorMsg ? `[TEST] ${errorMsg}` : "[TEST] OK",
    });
    await db
      .update(webhooks)
      .set({
        lastTriggeredAt: new Date(),
        lastStatusCode: statusCode ?? null,
        lastError: success ? null : errorMsg,
        updatedAt: new Date(),
      })
      .where(eq(webhooks.id, hook.id));
  } catch (err) {
    console.error("[webhooks] failed to record test delivery", err);
  }

  return { success, statusCode, responseBody: responseText, error: errorMsg, durationMs };
}
