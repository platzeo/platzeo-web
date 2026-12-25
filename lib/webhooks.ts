import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "crypto";
import { lookup as dnsLookup } from "dns";
import http from "http";
import https from "https";
import { isIP } from "net";
import type { Broken } from "@/lib/cron";
import { db } from "@/lib/db";
import { apiKeys, guests, tables, webhooks, webhookDeliveries, webhookOutbox } from "@/lib/db/schema";
import { and, desc, eq, getTableColumns, inArray, lt, lte, ne, or, sql } from "drizzle-orm";
import { openAddress } from "@/lib/integrations/channel-address";
import { isChannelKind } from "@/lib/integrations/channels";
import { sampleTeamMessage, teamMessageBody, telegramChatOf } from "@/lib/integrations/team-messages";
import { telegramBot, telegramSendUrl } from "@/lib/integrations/telegram";
import { isAddressAllowed, isPublicHttpUrl } from "@/lib/security";
import {
  STATUS_EVENTS,
  WEBHOOK_PAYLOAD_VERSION,
  orderWebhookEvents,
  permissionForEvent,
  reservationTableIds,
  sampleWebhookData,
  testEventFor,
  webhookData,
  webhookEnvelope,
  withoutContactData,
  type QueuedWebhookEvent,
  type WebhookData,
  type WebhookEvent,
} from "@/lib/webhook-payloads";

// The event names, their labels and the payload of every event are in
// lib/webhook-payloads.ts, which has no database import and can be used by
// the admin's page.
export { WEBHOOK_EVENTS, WEBHOOK_EVENT_LABELS, type WebhookEvent } from "@/lib/webhook-payloads";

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
    // Started before the request exists; it can only fire once `req` does.
    const timer = setTimeout(() => {
      req.destroy(new Error("timeout"));
    }, timeoutMs);
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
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

    req.on("error", (err) => finish(() => reject(err)));
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

// ─── Deliveries ──────────────────────────────────────────────────────
//
// Why an outbox and not "retry in the request's process": a retry that only
// exists as a sleeping promise is gone when the process restarts, and a
// deploy does exactly that. Here every event becomes one row per webhook in
// `webhook_outbox` before the first request is made:
//
//  - the first attempt goes out right away, from the process that handled
//    the change;
//  - a failed attempt leaves the row `pending` with the time of the next
//    attempt. Whoever drains next sends it: this process (a timer), another
//    process, or the cron (GET /api/cron/events, every minute), which is the
//    net under it and the only one left after a restart;
//  - a row is claimed with FOR UPDATE SKIP LOCKED and a lease, so two drains
//    never send the same attempt, and an attempt whose process died is made
//    again when the lease runs out;
//  - the row's id is the delivery id (`id` in the payload, the header
//    X-platzeo-Delivery) and the body is built once, so every attempt of a
//    delivery carries the same id and the same body and a receiver can
//    deduplicate. Only X-platzeo-Timestamp, X-platzeo-Attempt and the
//    signature differ from attempt to attempt;
//  - URL, secret, headers, timeout and the retry settings are read from the
//    webhook when an attempt is made, so a corrected URL or a rotated secret
//    applies to what is still waiting, and the target checks of safeRequest
//    run for every attempt;
//  - it ends: after the webhook's number of retries (at most
//    WEBHOOK_MAX_ATTEMPTS attempts), when the webhook is switched off, or
//    when the event is older than WEBHOOK_MAX_AGE_MS. The last row in
//    `webhook_deliveries` says which.
//
// What is not covered: dispatchWebhook() is called after the change was
// committed and writes the outbox row from a microtask. A process that dies
// in between (a few milliseconds) loses the event. Closing that needs the
// row written in the transaction of the change, which means passing the
// transaction through every call site.

interface DispatchOptions {
  restaurantId: string;
  event: WebhookEvent;
  data: Record<string, unknown>;
}

type WebhookRow = typeof webhooks.$inferSelect;

/**
 * Pause after a failed attempt, by the number of attempts made so far:
 * 1 min, 5 min, 30 min, 2 h, then 6 h each. With the default of three
 * retries a delivery is given up 36 minutes after the event; with the
 * maximum of ten after about a day and a half.
 */
export const WEBHOOK_RETRY_DELAYS_S = [60, 5 * 60, 30 * 60, 2 * 3600, 6 * 3600] as const;

export function webhookRetryDelayMs(attemptsMade: number): number {
  const index = Math.min(Math.max(attemptsMade, 1), WEBHOOK_RETRY_DELAYS_S.length) - 1;
  return WEBHOOK_RETRY_DELAYS_S[index] * 1000;
}

/** The first attempt plus at most ten retries, whatever a row says. */
export const WEBHOOK_MAX_ATTEMPTS = 11;
/** A delivery that is still waiting after this time is given up unsent. */
export const WEBHOOK_MAX_AGE_MS = 48 * 3600_000;
/** Longer than the longest request (30 s timeout) with room to spare. */
const LEASE_SECONDS = 120;
const BATCH = 10;
/** A drain stops claiming after this time; the next one goes on. */
const DRAIN_BUDGET_MS = 45_000;

/**
 * Has the API key ended that set the webhook up (lib/api-v1-webhooks.ts)?
 * Goes with a left join on `api_keys`.
 */
export const webhookKeyEnded = sql<boolean>`(${webhooks.apiKeyId} IS NOT NULL AND (${apiKeys.revokedAt} IS NOT NULL OR coalesce(${apiKeys.expiresAt} <= now(), false)))`;

function allowedAttempts(hook: WebhookRow): number {
  if (!hook.retryEnabled) return 1;
  return Math.min(WEBHOOK_MAX_ATTEMPTS, Math.max(1, hook.maxRetries + 1));
}

function buildBody(
  hook: WebhookRow,
  deliveryId: string,
  event: WebhookEvent,
  data: WebhookData,
  at: Date,
  test = false,
): string {
  return JSON.stringify(
    hook.payloadTemplate === "raw"
      ? // The raw format has no envelope, so a test says so next to the data:
        // a receiver of either format can tell it by the body alone.
        test
        ? { ...data, test: true }
        : data
      : webhookEnvelope({
          id: deliveryId,
          event,
          // When the event happened; the same for every attempt.
          timestamp: Math.floor(at.getTime() / 1000),
          restaurantId: hook.restaurantId,
          data,
          test,
        }),
  );
}

interface AttemptResult {
  success: boolean;
  statusCode: number | null;
  responseText: string | null;
  errorMsg: string | null;
  durationMs: number;
}

/** One signed request to the webhook's URL. Never throws. */
async function sendSigned(
  hook: WebhookRow,
  request: { deliveryId: string; event: string; body: string; attempt: number; test?: boolean },
): Promise<AttemptResult> {
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = signPayload(hook.secret, timestamp, request.body);

  // A team channel gets the message as the service wants it, without our
  // headers; the address of the Telegram bot holds its token and is never stored.
  const channel = hook.kind !== "webhook";
  const bot = hook.kind === "telegram" ? telegramBot() : null;
  const url = bot ? telegramSendUrl(bot) : channel ? openAddress(hook.url, hook.id) : hook.url;

  const headers: Record<string, string> = channel
    ? { "Content-Type": "application/json", "User-Agent": "platzeo/1.0" }
    : {
    "Content-Type": hook.contentType || "application/json",
    "User-Agent": "platzeo-Webhooks/1.0",
    "X-platzeo-Event": request.event,
    "X-platzeo-Delivery": request.deliveryId,
    "X-platzeo-Attempt": String(request.attempt),
    "X-platzeo-Timestamp": String(timestamp),
    "X-platzeo-Signature": `t=${timestamp},v1=${signature}`,
    "X-platzeo-Payload-Version": String(WEBHOOK_PAYLOAD_VERSION),
    ...(request.test ? { "X-platzeo-Test": "true" } : {}),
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
    if (!url) throw new Error("channel_address_unreadable");
    const res = await safeRequest(url, {
      method: hook.method || "POST",
      headers,
      body: request.body,
      timeoutMs: hook.timeoutMs || 10000,
    });
    statusCode = res.status;
    // What a chat service answers describes the chat, with names of people.
    responseText = channel ? null : res.text.slice(0, 2000);
    success = res.status >= 200 && res.status < 300;
    if (!success) errorMsg = `HTTP ${res.status}`;
  } catch (err: unknown) {
    errorMsg = err instanceof Error ? err.message : String(err);
  }

  return { success, statusCode, responseText, errorMsg, durationMs: Date.now() - started };
}

/** A delivery as the drain and the dispatch hand it around. */
interface Delivery {
  id: string;
  event: string;
  body: string;
  /** Attempts made, this one included. */
  attempts: number;
}

type Outcome = "delivered" | "retried" | "failed" | "cancelled";

/** Settle the outbox row, but only if this attempt still holds it. */
async function settle(
  delivery: Delivery,
  values: Partial<typeof webhookOutbox.$inferInsert>,
): Promise<void> {
  await db
    .update(webhookOutbox)
    .set(values)
    .where(
      and(
        eq(webhookOutbox.id, delivery.id),
        eq(webhookOutbox.status, "pending"),
        eq(webhookOutbox.attempts, delivery.attempts),
      ),
    );
}

/**
 * Make one attempt and write down how it went: a row in
 * `webhook_deliveries`, the counters on the webhook, and what happens to the
 * outbox row next. `queued: false` is the emergency path of a delivery that
 * could not be written to the outbox: it gets this one attempt.
 */
async function attemptDelivery(
  hook: WebhookRow,
  delivery: Delivery,
  now: Date,
  queued = true,
  /** Sent again by hand: the event has been counted with its first outcome. */
  again?: { arrivedBefore: boolean },
): Promise<Outcome> {
  const result = await sendSigned(hook, {
    deliveryId: delivery.id,
    event: delivery.event,
    body: delivery.body,
    attempt: delivery.attempts,
  });

  let outcome: Outcome;
  let nextAttemptAt: Date | null = null;
  let logged = result.errorMsg;
  if (result.success) {
    outcome = "delivered";
  } else if (again) {
    outcome = "failed";
    logged = `${result.errorMsg}; sent again by hand`;
  } else if (!queued) {
    outcome = "failed";
    logged = `${result.errorMsg}; no retry (the delivery could not be queued)`;
  } else if (delivery.attempts >= allowedAttempts(hook)) {
    outcome = "failed";
    logged = hook.retryEnabled
      ? `${result.errorMsg}; gave up after ${delivery.attempts} attempts`
      : `${result.errorMsg}; no retry (retries are switched off)`;
  } else {
    outcome = "retried";
    nextAttemptAt = new Date(now.getTime() + webhookRetryDelayMs(delivery.attempts));
  }

  try {
    await db.insert(webhookDeliveries).values({
      webhookId: hook.id,
      event: delivery.event,
      statusCode: result.statusCode,
      success: result.success,
      attempt: delivery.attempts,
      durationMs: result.durationMs,
      requestBody: delivery.body.slice(0, 8000),
      responseBody: result.responseText,
      error: logged,
      deliveryId: delivery.id,
      nextAttemptAt,
    });

    await db
      .update(webhooks)
      .set({
        lastTriggeredAt: new Date(),
        lastStatusCode: result.statusCode,
        lastError: result.success ? null : result.errorMsg,
        // The counters count events, not attempts: one for the outcome a
        // delivery ends with. An attempt that will be repeated counts
        // nothing yet; a test never counts (deliverTest).
        // Sent again by hand and arrived after all: failed becomes delivered.
        successCount:
          outcome === "delivered" && !again?.arrivedBefore ? sql`${webhooks.successCount} + 1` : webhooks.successCount,
        failureCount: again
          ? outcome === "delivered" && !again.arrivedBefore
            ? sql`greatest(${webhooks.failureCount} - 1, 0)`
            : webhooks.failureCount
          : outcome === "failed"
            ? sql`${webhooks.failureCount} + 1`
            : webhooks.failureCount,
        updatedAt: new Date(),
      })
      .where(eq(webhooks.id, hook.id));
  } catch (err) {
    console.error("[webhooks] failed to record delivery", err);
  }

  if (!queued) return outcome;
  try {
    if (outcome === "retried" && nextAttemptAt) {
      await settle(delivery, { nextAttemptAt, lastError: result.errorMsg });
      scheduleWebhookDrain(nextAttemptAt.getTime() - Date.now());
    } else {
      // Settled: the body can name a guest and is not needed any more.
      await settle(delivery, {
        status: outcome,
        lastError: result.success ? null : result.errorMsg,
        processedAt: new Date(),
        body: null,
      });
    }
  } catch (err) {
    // The lease keeps the row for a later drain.
    console.error(`[webhooks] could not settle delivery ${delivery.id}:`, err);
  }
  return outcome;
}

/** End a delivery without sending it, and say why in the delivery log. */
async function endUnsent(
  hook: WebhookRow,
  delivery: Delivery,
  status: "failed" | "cancelled",
  reason: string,
): Promise<void> {
  await db.insert(webhookDeliveries).values({
    webhookId: hook.id,
    event: delivery.event,
    statusCode: null,
    success: false,
    attempt: delivery.attempts,
    durationMs: null,
    requestBody: delivery.body.slice(0, 8000),
    responseBody: null,
    error: `not sent: ${reason}`,
    deliveryId: delivery.id,
    nextAttemptAt: null,
  });
  await settle(delivery, { status, lastError: reason, processedAt: new Date(), body: null });
  // Given up unsent is an event that did not arrive. A delivery ended
  // because the webhook was switched off is not counted.
  if (status === "failed") {
    await db
      .update(webhooks)
      .set({ failureCount: sql`${webhooks.failureCount} + 1` })
      .where(eq(webhooks.id, hook.id));
  }
}

/**
 * Dispatch an event to every matching webhook for a restaurant.
 * Fire-and-forget: returns immediately, sends requests in the background,
 * and records each delivery attempt. Failures are logged but never thrown -
 * webhooks must not break the main request path.
 *
 * `data` is what the call site has at hand (the reservation row, the guest
 * row, the card row). What is sent is built from it by
 * lib/webhook-payloads.ts and holds only the fields listed there.
 *
 * The events an action dispatches one after the other, without awaiting
 * anything in between, are one batch: `orderWebhookEvents` decides which of
 * them are sent and in which order (one event per change of status, the
 * guest before the reservation, `created` before `confirmed`).
 */
export function dispatchWebhook(opts: DispatchOptions): void {
  let batch = pendingBatches.get(opts.restaurantId);
  if (!batch) {
    const collected: QueuedWebhookEvent[] = [];
    batch = collected;
    pendingBatches.set(opts.restaurantId, collected);
    queueMicrotask(() => {
      pendingBatches.delete(opts.restaurantId);
      void runDispatch(opts.restaurantId, collected).catch((err) => {
        console.error("[webhooks] dispatch failed", err);
      });
    });
  }
  batch.push({ event: opts.event, data: opts.data });
}

/**
 * The events of a changed reservation: the one of its new status, or
 * `reservation.updated` for everything else (`orderWebhookEvents` drops the
 * second when there is a first). A booking nobody has paid for was never
 * announced, so its end is not either.
 */
export function dispatchReservationChange(
  before: { status: string; offeredUntil: Date | null; waitingFor?: string | null },
  after: { restaurantId: string; status: string } & Record<string, unknown>,
): void {
  if (before.waitingFor === "payment") return;
  const { restaurantId } = after;
  if (before.offeredUntil && before.status === "pending") {
    // A table offered to the waitlist: receivers hear of it once it is taken.
    if (after.status === "confirmed") dispatchWebhook({ restaurantId, event: "reservation.created", data: { reservation: after } });
    return;
  }
  dispatchWebhook({ restaurantId, event: "reservation.updated", data: { reservation: after } });
  const event = before.status === after.status ? undefined : STATUS_EVENTS[after.status];
  if (event) dispatchWebhook({ restaurantId, event, data: { reservation: after } });
}

type BookedRow = { status: string; partySize: number; notes?: string | null };

/** What happened to a sign-up or an activity booking, or null when nothing a receiver sees. */
function bookedEvent(before: BookedRow | null, after: BookedRow): "created" | "updated" | "cancelled" | null {
  if (!before) return "created";
  if (after.status === "cancelled" && before.status !== "cancelled") return "cancelled";
  const same =
    before.status === after.status && before.partySize === after.partySize && (before.notes ?? "") === (after.notes ?? "");
  return same ? null : "updated";
}

/**
 * The event of a sign-up for a restaurant event. `before` is null for a new
 * one; a deleted one is handed over as cancelled.
 */
export function dispatchSignup(
  restaurantId: string,
  event: Record<string, unknown>,
  before: BookedRow | null,
  after: BookedRow & Record<string, unknown>,
  by: "guest" | "restaurant" = "restaurant",
): void {
  const what = bookedEvent(before, after);
  if (!what) return;
  const source = by === "guest" ? "guest_self_service" : "restaurant";
  dispatchWebhook({ restaurantId, event: `event_signup.${what}`, data: { signup: after, event, source } });
}

/** The same for a booking of an activity. */
export function dispatchActivityBooking(
  restaurantId: string,
  of: { resource: Record<string, unknown> | null | undefined; guest: Record<string, unknown> | null | undefined },
  before: BookedRow | null,
  after: BookedRow & Record<string, unknown>,
  by: "guest" | "restaurant" = "restaurant",
): void {
  const what = bookedEvent(before, after);
  if (!what) return;
  const source = by === "guest" ? "guest_self_service" : "restaurant";
  dispatchWebhook({
    restaurantId,
    event: `resource_booking.${what}`,
    data: { booking: after, resource: of.resource, guest: of.guest, source },
  });
}

/** Events dispatched in the current tick, by restaurant. */
const pendingBatches = new Map<string, QueuedWebhookEvent[]>();

type Row = Record<string, unknown>;

/**
 * What the payloads need beyond the rows the call sites passed: the guest of
 * a reservation when only the reservation was handed over, and the names of
 * the tables. Read once per batch, and only when a webhook listens.
 */
async function loadLookups(restaurantId: string, events: readonly QueuedWebhookEvent[]) {
  const guestIds = new Set<string>();
  const tableIds = new Set<string>();
  for (const { event, data } of events) {
    if (!event.startsWith("reservation.") && !event.startsWith("waitlist.")) continue;
    const reservation = data.reservation as Row | undefined;
    if (!reservation || typeof reservation !== "object") continue;
    if (!data.guest && typeof reservation.guestId === "string") guestIds.add(reservation.guestId);
    for (const id of reservationTableIds(reservation)) tableIds.add(id);
  }
  const [guestRows, tableRows] = await Promise.all([
    guestIds.size > 0
      ? db
          .select({
            id: guests.id,
            firstName: guests.firstName,
            lastName: guests.lastName,
            email: guests.email,
            phone: guests.phone,
          })
          .from(guests)
          .where(and(eq(guests.restaurantId, restaurantId), inArray(guests.id, [...guestIds])))
      : [],
    tableIds.size > 0
      ? db
          .select({ id: tables.id, name: tables.name })
          .from(tables)
          .where(and(eq(tables.restaurantId, restaurantId), inArray(tables.id, [...tableIds])))
      : [],
  ]);
  return {
    guests: new Map(guestRows.map((g) => [g.id, g as Row])),
    tableNames: new Map(tableRows.map((t) => [t.id, t.name])),
  };
}

async function runDispatch(restaurantId: string, batch: readonly QueuedWebhookEvent[]) {
  const events = orderWebhookEvents(batch);
  if (events.length === 0) return;

  const hooks = await db
    .select({ ...getTableColumns(webhooks), keyScopes: apiKeys.scopes })
    .from(webhooks)
    .leftJoin(apiKeys, eq(apiKeys.id, webhooks.apiKeyId))
    .where(and(eq(webhooks.restaurantId, restaurantId), eq(webhooks.active, true), eq(webhooks.kind, "webhook"), sql`NOT ${webhookKeyEnded}`));
  const listening = hooks
    .map(({ keyScopes, ...hook }) => {
      // The webhook of an API key says no more than the key may read.
      const may = (permission: string) => hook.apiKeyId === null || (keyScopes ?? []).includes(permission);
      return {
        hook,
        details: may("api.guests.read"),
        events: events.filter(({ event }) => (hook.events ?? []).includes(event) && may(permissionForEvent(event))),
      };
    })
    .filter((entry) => entry.events.length > 0);
  if (listening.length === 0) return;

  const lookups = await loadLookups(restaurantId, listening.flatMap((entry) => entry.events));
  const now = new Date();

  await Promise.all(
    listening.map(async ({ hook, details, events: mine }) => {
      // Every delivery of this webhook is written first, already claimed (one
      // attempt, a lease that covers the requests in front of it), so nobody
      // else takes a row while its turn has not come.
      const deliveries = mine.map(({ event, data }, index) => {
        const reservation = data.reservation as Row | undefined;
        const guestId = reservation && typeof reservation.guestId === "string" ? reservation.guestId : null;
        const id = randomUUID();
        const full = webhookData(event, data, {
          guest: guestId ? (lookups.guests.get(guestId) ?? null) : null,
          tableNames: lookups.tableNames,
        });
        const body = buildBody(hook, id, event, details ? full : withoutContactData(full), now);
        const lease = new Date(now.getTime() + LEASE_SECONDS * 1000 + index * (hook.timeoutMs || 10000));
        return { id, event, body, lease };
      });

      let queued = true;
      try {
        await db.insert(webhookOutbox).values(
          deliveries.map((d) => ({
            id: d.id,
            webhookId: hook.id,
            event: d.event,
            body: d.body,
            attempts: 1,
            nextAttemptAt: d.lease,
          })),
        );
      } catch (err) {
        // Better one attempt without a retry than no webhook at all.
        queued = false;
        console.error("[webhooks] could not queue the delivery, sending it once:", err);
      }
      // One after the other: the receiver gets the events of an action in
      // their order. (A retry of a failed one comes later, out of order; the
      // receiver tells by `timestamp` and the delivery id.)
      for (const d of deliveries) {
        await attemptDelivery(hook, { id: d.id, event: d.event, body: d.body, attempts: 1 }, now, queued);
      }
    }),
  );
}

// ─── Send again ──────────────────────────────────────────────────────

/**
 * Sends a delivery of the log once more, now, and waits for the answer. The
 * same id and the same body, so a receiver that did get it the first time
 * can tell. While retries are still due this takes the place of the next
 * one; otherwise it is a single attempt that starts no new retries.
 *
 * "unsendable": the log has no whole body (it keeps the first 8000
 * characters), or it was a test, which has a button of its own. "running":
 * an attempt is under way right now; its outcome is in the log in a moment.
 */
export async function resendDelivery(
  hook: WebhookRow,
  logged: typeof webhookDeliveries.$inferSelect,
): Promise<
  | { success: boolean; statusCode: number | null; error: string | null; durationMs: number }
  | "unsendable"
  | "running"
> {
  if (logged.test || !logged.deliveryId || !logged.requestBody) return "unsendable";
  try {
    JSON.parse(logged.requestBody);
  } catch {
    return "unsendable";
  }
  const id = logged.deliveryId;
  const now = new Date();

  // An attempt is counted when it starts and is in the log when it is over.
  // One that is not there yet runs until its lease ends.
  const [waiting] = await db
    .update(webhookOutbox)
    .set({
      attempts: sql`${webhookOutbox.attempts} + 1`,
      nextAttemptAt: new Date(now.getTime() + LEASE_SECONDS * 1000),
    })
    .where(
      and(
        eq(webhookOutbox.id, id),
        eq(webhookOutbox.status, "pending"),
        or(
          lte(webhookOutbox.nextAttemptAt, now),
          sql`EXISTS (
            SELECT 1 FROM webhook_deliveries AS logged
            WHERE logged.delivery_id = ${webhookOutbox.id} AND logged.attempt = ${webhookOutbox.attempts}
          )`,
        ),
      ),
    )
    .returning();
  if (!waiting) {
    const [row] = await db.select({ status: webhookOutbox.status }).from(webhookOutbox).where(eq(webhookOutbox.id, id)).limit(1);
    if (row?.status === "pending") return "running";
  }
  const [log] = await db
    .select({
      attempts: sql<number>`max(${webhookDeliveries.attempt})::int`,
      arrived: sql<boolean>`bool_or(${webhookDeliveries.success})`,
    })
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.deliveryId, id));

  if (waiting) {
    await attemptDelivery(hook, { id, event: waiting.event, body: waiting.body ?? logged.requestBody, attempts: waiting.attempts }, now);
    // The next message about the same reservation may have waited for this one.
    scheduleWebhookDrain(0);
  } else {
    await attemptDelivery(
      hook,
      { id, event: logged.event, body: logged.requestBody, attempts: log.attempts + 1 },
      now,
      false,
      { arrivedBefore: log.arrived },
    );
  }
  const [latest] = await db
    .select()
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.deliveryId, id))
    .orderBy(desc(webhookDeliveries.createdAt))
    .limit(1);
  return { success: latest.success, statusCode: latest.statusCode, error: latest.error, durationMs: latest.durationMs ?? 0 };
}

// ─── Drain ───────────────────────────────────────────────────────────

export type WebhookDrainReport = {
  rows: number;
  delivered: number;
  retried: number;
  failed: number;
  cancelled: number;
} & Broken;

/** One webhook takes more than this many places of a batch only when they would stay empty. */
const PLACES_PER_WEBHOOK = 2;

/** No earlier row about the same subject is still open. Goes with `webhook_outbox AS o`. */
const itsTurn = sql`(o.subject IS NULL OR NOT EXISTS (
  SELECT 1 FROM webhook_outbox AS earlier
  WHERE earlier.webhook_id = o.webhook_id AND earlier.subject = o.subject AND earlier.status = 'pending'
    AND (earlier.created_at, earlier.id) < (o.created_at, o.id)
))`;

async function claim(now: Date): Promise<string[]> {
  const at = sql`${now.toISOString()}::timestamptz`;
  const result = await db.execute(sql`
    WITH due AS (
      SELECT o.id, row_number() OVER (PARTITION BY o.webhook_id ORDER BY o.next_attempt_at, o.created_at) AS place
      FROM webhook_outbox AS o
      WHERE o.status = 'pending' AND o.next_attempt_at <= ${at} AND ${itsTurn}
    ), taken AS (
      SELECT o.id
      FROM webhook_outbox AS o JOIN due ON due.id = o.id
      WHERE o.status = 'pending' AND o.next_attempt_at <= ${at}
      ORDER BY due.place > ${PLACES_PER_WEBHOOK}, o.next_attempt_at
      LIMIT ${BATCH}
      FOR UPDATE OF o SKIP LOCKED
    )
    UPDATE webhook_outbox
    SET attempts = attempts + 1, next_attempt_at = ${at} + make_interval(secs => ${LEASE_SECONDS})
    WHERE id IN (SELECT id FROM taken)
    RETURNING id
  `);
  return (result as unknown as { id: string }[]).map((r) => r.id);
}

/**
 * Send every delivery that is due. Never throws. Safe to call as often as
 * you like and from several processes at once. `now` is for the tests.
 */
export async function drainWebhookOutbox(options: { now?: Date } = {}): Promise<WebhookDrainReport> {
  const report: WebhookDrainReport = { rows: 0, delivered: 0, retried: 0, failed: 0, cancelled: 0 };
  const started = Date.now();
  try {
    for (;;) {
      const now = options.now ?? new Date();
      const ids = await claim(now);
      if (ids.length === 0) break;
      report.rows += ids.length;

      const claimed = await db
        .select({ row: webhookOutbox, hook: webhooks, keyEnded: webhookKeyEnded })
        .from(webhookOutbox)
        .innerJoin(webhooks, eq(webhooks.id, webhookOutbox.webhookId))
        .leftJoin(apiKeys, eq(apiKeys.id, webhooks.apiKeyId))
        .where(inArray(webhookOutbox.id, ids));

      // In parallel: a batch then takes as long as its slowest request, well
      // inside the lease.
      await Promise.all(
        claimed.map(async ({ row, hook, keyEnded }) => {
          const delivery: Delivery = {
            id: row.id,
            event: row.event,
            body: row.body ?? "",
            attempts: row.attempts,
          };
          try {
            if (!hook.active) {
              await endUnsent(hook, delivery, "cancelled", "the webhook is switched off");
              report.cancelled += 1;
            } else if (keyEnded) {
              await endUnsent(hook, delivery, "cancelled", "the API key of this webhook has ended");
              report.cancelled += 1;
            } else if (now.getTime() - row.createdAt.getTime() > WEBHOOK_MAX_AGE_MS) {
              await endUnsent(hook, delivery, "failed", "gave up, the event is older than 48 hours");
              report.failed += 1;
            } else {
              report[await attemptDelivery(hook, delivery, now)] += 1;
            }
          } catch (err) {
            // The lease keeps the row for a later drain.
            console.error(`[webhooks] could not send delivery ${row.id}:`, err);
          }
        }),
      );

      // Until nothing is due: what has just been sent may have been in the
      // way of the next message about the same reservation.
      if (Date.now() - started > DRAIN_BUDGET_MS) break;
    }
  } catch (err) {
    report.broken = true;
    console.error("[webhooks] drain failed:", err);
  }
  return report;
}

// ── In-process trigger ────────────────────────────────────────────
// One timer per process, set to the earliest retry it knows of. It makes a
// retry happen on time while the process lives; the cron covers the rest.

const globalForWebhooks = globalThis as unknown as {
  __platzeoWebhookDrain?: { timer: ReturnType<typeof setTimeout> | null; due: number };
};

export function scheduleWebhookDrain(delayMs: number): void {
  // Inside a test runner the tests call the drain themselves.
  if (process.env.VITEST) return;
  const state = (globalForWebhooks.__platzeoWebhookDrain ??= { timer: null, due: Infinity });
  const due = Date.now() + Math.max(0, delayMs) + 1000;
  if (state.timer && state.due <= due) return;
  if (state.timer) clearTimeout(state.timer);
  state.due = due;
  state.timer = setTimeout(() => {
    state.timer = null;
    state.due = Infinity;
    void drainWebhookOutbox()
      .then(async () => {
        // Other deliveries may be waiting for a later time.
        const [next] = await db
          .execute<{ at: string | null }>(sql`
            SELECT floor(extract(epoch FROM min(o.next_attempt_at)) * 1000) AS at
            FROM webhook_outbox AS o
            WHERE o.status = 'pending' AND ${itsTurn}
          `);
        if (next?.at) scheduleWebhookDrain(Number(next.at) - Date.now());
      })
      .catch((err) => console.error("[webhooks] scheduled drain failed:", err));
  }, due - Date.now());
  // Never keeps a process alive on its own.
  state.timer.unref?.();
}

// ─── Retention ───────────────────────────────────────────────────────

/** Settled outbox rows are kept this long, for "what happened to that event". */
export const WEBHOOK_OUTBOX_RETENTION_DAYS = 7;
/**
 * The delivery log holds whole request bodies, with guests' names and
 * contact data. A month is enough to debug an integration.
 */
export const WEBHOOK_DELIVERY_RETENTION_DAYS = 30;

/** Delete what is past its retention. Called by the nightly cron. */
export async function pruneWebhooks(
  now: Date = new Date(),
): Promise<{ webhookOutbox: number; webhookDeliveries: number }> {
  const outboxBefore = new Date(now.getTime() - WEBHOOK_OUTBOX_RETENTION_DAYS * 86_400_000);
  const deliveriesBefore = new Date(now.getTime() - WEBHOOK_DELIVERY_RETENTION_DAYS * 86_400_000);
  const outbox = await db
    .delete(webhookOutbox)
    .where(and(ne(webhookOutbox.status, "pending"), lt(webhookOutbox.createdAt, outboxBefore)))
    .returning({ id: webhookOutbox.id });
  const deliveries = await db
    .delete(webhookDeliveries)
    .where(lt(webhookDeliveries.createdAt, deliveriesBefore))
    .returning({ id: webhookDeliveries.id });
  return { webhookOutbox: outbox.length, webhookDeliveries: deliveries.length };
}

// ─── Test button ─────────────────────────────────────────────────────

/**
 * Synchronous variant that sends immediately and waits. Use for the
 * "Test webhook" button so the admin sees the result without polling.
 * One attempt, never queued, never retried.
 *
 * The test is a sample of a real event: the event is one the webhook listens
 * to (the first one, unless the caller names another), and `data` has
 * exactly the shape of that event (`sampleWebhookData`). What tells it from
 * a real delivery is `"test": true` in the body (in the envelope, or next to
 * the data in the raw format) and the header
 * `X-platzeo-Test: true`; a receiver should check for one of them before it
 * acts on the data, which is made up.
 */
export async function deliverTest(
  hook: WebhookRow,
  named?: WebhookEvent,
): Promise<{
  success: boolean;
  statusCode: number | null;
  responseBody: string | null;
  error: string | null;
  durationMs: number;
  event: string;
}> {
  const channel = isChannelKind(hook.kind) ? hook.kind : null;
  const event = channel ? `team.${hook.events[0]}` : (named ?? testEventFor(hook.events ?? []));
  const deliveryId = randomUUID();
  const body = channel
    ? teamMessageBody(channel, sampleTeamMessage(hook), telegramChatOf(hook.url))
    : buildBody(hook, deliveryId, event as WebhookEvent, sampleWebhookData(event as WebhookEvent), new Date(), true);
  const result = await sendSigned(hook, { deliveryId, event, body, attempt: 1, test: true });

  try {
    await db.insert(webhookDeliveries).values({
      webhookId: hook.id,
      event,
      statusCode: result.statusCode,
      success: result.success,
      attempt: 1,
      durationMs: result.durationMs,
      requestBody: body.slice(0, 8000),
      responseBody: result.responseText,
      error: result.errorMsg,
      deliveryId,
      test: true,
    });
    await db
      .update(webhooks)
      .set({
        lastTriggeredAt: new Date(),
        lastStatusCode: result.statusCode,
        lastError: result.success ? null : result.errorMsg,
        updatedAt: new Date(),
      })
      .where(eq(webhooks.id, hook.id));
  } catch (err) {
    console.error("[webhooks] failed to record test delivery", err);
  }

  return {
    success: result.success,
    statusCode: result.statusCode,
    responseBody: result.responseText,
    error: result.errorMsg,
    durationMs: result.durationMs,
    event,
  };
}
