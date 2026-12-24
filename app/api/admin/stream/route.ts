import { and, eq, gt, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { realtimeEvents } from "@/lib/db/schema";
import { authorize } from "@/lib/permissions/authorize";
import { REALTIME_TOPICS, REALTIME_TOPIC_KEYS } from "@/lib/events/catalogue";
import {
  ensureListening,
  MAX_STREAMS_PER_DEVICE,
  MAX_STREAMS_PER_USER,
  streamStats,
  subscribe,
  type StreamEvent,
} from "@/lib/events/realtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The test server shortens this (scripts/test-env.mjs). */
const HEARTBEAT_MS = Number(process.env.STREAM_HEARTBEAT_MS) || 25_000;
/** A stream is closed after this long; the client reconnects and is authorised again. */
const MAX_LIFETIME_MS = 15 * 60_000;
const RETRY_MS = 3_000;

/**
 * GET /api/admin/stream
 *
 * Server-Sent Events for the web admin and the staff app: one stream per
 * client, for the active restaurant of the session or the restaurant of the
 * device. Send `Accept: text/event-stream`; without it the route answers with
 * a short JSON description instead of a stream.
 *
 * Events carry a type and ids, never personal data; the client refetches
 * what it shows. A client only receives topics it holds the read permission
 * for. The full contract is in .full-pass/reports/staff-realtime-push.md.
 */
export async function GET(request: Request) {
  // Whoever may read at least one topic the stream carries. The same list as
  // STREAM_PERMISSIONS in lib/events/catalogue.ts, spelled out because the
  // permission matrix test reads the keys from this file.
  const ctx = await authorize([
    "reservations.read",
    "tables.read",
    "guests.read",
    "events.read",
    "resources.read",
    "loyalty.read",
    "settings.read",
    "staff.read",
    "devices.read",
    "webhooks.read",
    "billing.read",
  ]);
  if (ctx instanceof Response) return ctx;

  const topics = REALTIME_TOPIC_KEYS.filter((t) => ctx.can(REALTIME_TOPICS[t]));
  const url = new URL(request.url);

  if (!(request.headers.get("accept") ?? "").includes("text/event-stream")) {
    return Response.json(
      { stream: url.pathname, accept: "text/event-stream", topics, heartbeatSeconds: HEARTBEAT_MS / 1000 },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  await ensureListening();
  if (!streamStats().listening) {
    // Without the listening connection this process would serve a stream that
    // never says anything. The client polls and tries again.
    return Response.json(
      { error: "Stream nicht verfügbar", code: "STREAM_UNAVAILABLE" },
      { status: 503, headers: { "Retry-After": "30" } },
    );
  }

  // The sink exists before the response does, so the connection cap can
  // answer with a plain status code.
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  let closed = false;
  let ready = false;
  const queued: StreamEvent[] = [];
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let lifetime: ReturnType<typeof setTimeout> | null = null;
  let unsubscribe: () => void = () => {};

  const write = (text: string) => {
    if (closed || !controller) return;
    try {
      controller.enqueue(encoder.encode(text));
    } catch {
      end();
    }
  };
  const writeChange = (event: StreamEvent) => {
    const data = { id: event.entityId, action: event.action, ...(event.date ? { date: event.date } : {}) };
    write(`id: ${event.id}\nevent: ${event.topic}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  function end(reason?: string) {
    if (closed) return;
    if (reason) write(`event: bye\ndata: ${JSON.stringify({ reason })}\n\n`);
    closed = true;
    if (heartbeat) clearInterval(heartbeat);
    if (lifetime) clearTimeout(lifetime);
    unsubscribe();
    request.signal.removeEventListener("abort", onAbort);
    try {
      controller?.close();
    } catch {
      // Already closed by the client.
    }
  }
  function onAbort() {
    end();
  }

  const subscription = subscribe({
    restaurantId: ctx.restaurantId,
    userId: ctx.user.id,
    deviceId: ctx.device?.id ?? null,
    permissions: ctx.permissions,
    send: (event) => {
      if (ready) writeChange(event);
      else queued.push(event);
    },
    close: (reason) => end(reason),
  });
  if (!subscription.ok) {
    return Response.json(
      {
        error: "Zu viele offene Verbindungen. Bitte schließen Sie andere Fenster.",
        code: "TOO_MANY_STREAMS",
        limit: ctx.device ? MAX_STREAMS_PER_DEVICE : MAX_STREAMS_PER_USER,
      },
      { status: 429, headers: { "Retry-After": "60" } },
    );
  }
  unsubscribe = subscription.unsubscribe;

  // What the client saw last: the header EventSource sends when it reconnects
  // by itself, or the query parameter for clients that open a new connection.
  const lastRaw = request.headers.get("last-event-id") ?? url.searchParams.get("lastEventId");
  let last = lastRaw && /^\d{1,15}$/.test(lastRaw) ? Number(lastRaw) : null;
  // An id was sent that cannot be one of ours: nothing can be ruled out.
  const unusableId = !!lastRaw && last === null;

  let head = 0;
  let resync = unusableId;
  try {
    const [row] = await db
      .select({ max: sql<number>`coalesce(max(${realtimeEvents.id}), 0)::bigint` })
      .from(realtimeEvents);
    head = Number(row?.max ?? 0);
    if (last !== null && last > head) {
      // An id from the future: another database, or the table was emptied.
      // The client knows nothing about this one and must not keep the id.
      last = null;
      resync = true;
    }
    if (last !== null) {
      // Newer rows for this restaurant: the client missed them. Rows of the
      // last seconds count too: a change whose transaction was still open
      // when the client went away may carry an older id.
      const [missed] = await db
        .select({ id: realtimeEvents.id })
        .from(realtimeEvents)
        .where(
          and(
            eq(realtimeEvents.restaurantId, ctx.restaurantId),
            or(
              gt(realtimeEvents.id, last),
              gt(realtimeEvents.createdAt, sql`now() - interval '15 seconds'`),
            ),
          ),
        )
        .limit(1);
      resync = !!missed;
    }
  } catch (err) {
    unsubscribe();
    console.error("[stream] could not open:", err);
    return Response.json({ error: "Stream nicht verfügbar", code: "STREAM_UNAVAILABLE" }, { status: 503 });
  }

  const expiresIn = ctx.device ? ctx.device.tokenExpiresAt.getTime() - Date.now() : MAX_LIFETIME_MS;
  const lifetimeMs = Math.max(1_000, Math.min(MAX_LIFETIME_MS, expiresIn));

  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
      // Padding first: some clients and proxies hold back the first bytes of
      // a response until about 1 KB has arrived.
      write(`:${" ".repeat(2048)}\n\n`);
      write(`retry: ${RETRY_MS}\n`);
      write(
        `id: ${Math.max(head, last ?? 0)}\nevent: ready\ndata: ${JSON.stringify({
          resync,
          topics,
          heartbeatSeconds: HEARTBEAT_MS / 1000,
        })}\n\n`,
      );
      ready = true;
      for (const event of queued.splice(0)) writeChange(event);

      heartbeat = setInterval(() => write(`event: ping\ndata: {}\n\n`), HEARTBEAT_MS);
      lifetime = setTimeout(() => end("lifetime"), lifetimeMs);
      request.signal.addEventListener("abort", onAbort);
      if (request.signal.aborted) end();
    },
    cancel() {
      end();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      // no-transform also keeps the compression layer of `next start` from
      // collecting chunks.
      "Cache-Control": "no-cache, no-store, no-transform",
      Connection: "keep-alive",
      // nginx: do not buffer this response.
      "X-Accel-Buffering": "no",
    },
  });
}
