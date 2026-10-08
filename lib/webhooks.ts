import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { lookup as dnsLookup } from "dns";
import http from "http";
import https from "https";
import { isIP } from "net";
import { db } from "@/lib/db";
import { webhooks, webhookDeliveries } from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { isAddressAllowed, isPublicHttpUrl } from "@/lib/security";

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

// ─── Outgoing request that cannot be steered into the own network ────

/** The target of a server-initiated request is not allowed. `message` is the reason code. */
export class BlockedDestinationError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "BlockedDestinationError";
  }
}

export interface ResolvedAddress {
  address: string;
  family: number;
}
export type HostResolver = (hostname: string) => Promise<ResolvedAddress[]>;

const systemResolver: HostResolver = (hostname) =>
  new Promise((resolve, reject) => {
    dnsLookup(hostname, { all: true }, (err, addresses) => {
      if (err) reject(err);
      else resolve(addresses.map((a) => ({ address: a.address, family: a.family })));
    });
  });

/**
 * Resolves `hostname` and returns its addresses only if every one of them is
 * a place a webhook may go. One private record among public ones refuses
 * the whole name: such a name exists to make the second lookup differ from
 * the first.
 */
export async function resolveAllowedAddresses(
  hostname: string,
  resolver: HostResolver = systemResolver,
  env: Record<string, string | undefined> = process.env,
): Promise<ResolvedAddress[]> {
  let addresses: ResolvedAddress[];
  try {
    addresses = await resolver(hostname);
  } catch {
    throw new BlockedDestinationError("dns_lookup_failed");
  }
  if (addresses.length === 0) throw new BlockedDestinationError("dns_lookup_failed");
  for (const a of addresses) {
    if (!isAddressAllowed(a.address, env)) throw new BlockedDestinationError("private_ip");
  }
  return addresses;
}

export interface SafeRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  /** For tests: how host names are resolved. */
  resolver?: HostResolver;
  /** For tests: the environment the development allowance is read from. */
  env?: Record<string, string | undefined>;
}

const MAX_RESPONSE_BYTES = 16 * 1024;

/**
 * One HTTP(S) request to a URL a tenant supplied.
 *
 *  - The URL has to pass `isPublicHttpUrl` (scheme, host name, IP literals).
 *  - The host name is resolved here, every address is checked, and the
 *    connection is then made to exactly the address that was checked. The
 *    socket never asks DNS a second time, so a name that answers "public"
 *    first and "127.0.0.1" a moment later (DNS rebinding) gets nowhere.
 *  - Redirects are not followed; a 3xx is returned as it is.
 *  - At most 16 kB of the response are read.
 *
 * Throws `BlockedDestinationError` for a refused target, and the usual
 * network errors otherwise.
 */
export async function safeRequest(
  rawUrl: string,
  options: SafeRequestOptions = {},
): Promise<{ status: number; text: string }> {
  const env = options.env ?? process.env;
  const check = isPublicHttpUrl(rawUrl, env);
  if (!check.ok) throw new BlockedDestinationError(check.reason ?? "blocked");

  const url = new URL(rawUrl);
  const bareHost =
    url.hostname.startsWith("[") && url.hostname.endsWith("]")
      ? url.hostname.slice(1, -1)
      : url.hostname;
  const pinned: ResolvedAddress = isIP(bareHost)
    ? { address: bareHost, family: isIP(bareHost) }
    : (await resolveAllowedAddresses(bareHost, options.resolver, env))[0];

  const transport = url.protocol === "https:" ? https : http;
  const timeoutMs = options.timeoutMs ?? 10_000;

  return new Promise((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      fn();
    };

    const req = transport.request(
      {
        protocol: url.protocol,
        hostname: bareHost,
        port: url.port || (url.protocol === "https:" ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        method: options.method ?? "POST",
        headers: {
          ...(options.headers ?? {}),
          ...(options.body !== undefined
            ? { "Content-Length": String(Buffer.byteLength(options.body)) }
            : {}),
        },
        // Hand the socket the address that was checked above.
        lookup: (_hostname, lookupOptions, callback) => {
          const cb = callback as unknown as (
            err: NodeJS.ErrnoException | null,
            address: string | ResolvedAddress[],
            family?: number,
          ) => void;
          if (typeof lookupOptions === "object" && lookupOptions?.all) cb(null, [pinned]);
          else cb(null, pinned.address, pinned.family);
        },
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        const done = () =>
          finish(() =>
            resolve({
              status: res.statusCode ?? 0,
              text: Buffer.concat(chunks).toString("utf8"),
            }),
          );
        res.on("data", (chunk: Buffer) => {
          if (size >= MAX_RESPONSE_BYTES) return;
          const room = MAX_RESPONSE_BYTES - size;
          chunks.push(chunk.length > room ? chunk.subarray(0, room) : chunk);
          size += Math.min(chunk.length, room);
          if (size >= MAX_RESPONSE_BYTES) {
            done();
            res.destroy();
          }
        });
        res.on("end", done);
        res.on("error", (err) => finish(() => reject(err)));
      },
    );

    timer = setTimeout(() => {
      req.destroy(new Error("timeout"));
    }, timeoutMs);

    req.on("error", (err) => finish(() => reject(err)));
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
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
 * and records each delivery attempt. Failures are logged but never thrown -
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

  // The target is checked at delivery time, against the address the request
  // really connects to (safeRequest): a hook that was fine when it was
  // created can point somewhere else by now, and signed requests must never
  // reach internal networks or cloud metadata.
  try {
    const res = await safeRequest(hook.url, {
      method: hook.method || "POST",
      headers,
      body,
      timeoutMs: hook.timeoutMs || 10000,
    });
    statusCode = res.status;
    responseText = res.text.slice(0, 2000);
    success = res.status >= 200 && res.status < 300;
    if (!success) errorMsg = `HTTP ${res.status}`;
  } catch (err: unknown) {
    errorMsg = err instanceof Error ? err.message : String(err);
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

  // The target is checked at delivery time, against the address the request
  // really connects to (safeRequest): a hook that was fine when it was
  // created can point somewhere else by now, and signed requests must never
  // reach internal networks or cloud metadata.
  try {
    const res = await safeRequest(hook.url, {
      method: hook.method || "POST",
      headers,
      body,
      timeoutMs: hook.timeoutMs || 10000,
    });
    statusCode = res.status;
    responseText = res.text.slice(0, 2000);
    success = res.status >= 200 && res.status < 300;
    if (!success) errorMsg = `HTTP ${res.status}`;
  } catch (err: unknown) {
    errorMsg = err instanceof Error ? err.message : String(err);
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
