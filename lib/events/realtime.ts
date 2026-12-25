/**
 * The realtime hub of one server process.
 *
 * recordEvent() (record.ts) stores an event and sends a Postgres NOTIFY in
 * the transaction of the change. Every server process holds ONE connection
 * that listens on that channel, however many clients are connected to it,
 * and hands each notification to the event streams it serves
 * (GET /api/admin/stream). That is what makes two processes, or a process
 * that was restarted, behave like one: whichever process took the write, all
 * of them hear about it.
 *
 * The hub lives on globalThis: route bundles may each get their own copy of
 * this module, and in development it is reloaded on every edit.
 */
import { and, asc, gt, inArray, sql as dsql } from "drizzle-orm";
import postgres from "postgres";
import { db } from "@/lib/db";
import { realtimeEvents } from "@/lib/db/schema";
import { dayPlanWindowAt } from "@/lib/permissions/day-plan";
import { MAX_STREAMS_PER_DEVICE, MAX_STREAMS_PER_USER } from "./catalogue";
import { EVENTS_CHANNEL, type NotifyPayload } from "./channel";

/** What a stream sends to its client for one change. */
export type StreamEvent = {
  /** realtime_events.id; the SSE event id. */
  id: number;
  topic: string;
  action: string;
  entityId: string | null;
  date: string | null;
};

export type Subscriber = {
  restaurantId: string;
  userId: string | null;
  deviceId: string | null;
  /** Effective permissions at the time the stream was opened. */
  permissions: ReadonlySet<string>;
  send(event: StreamEvent): void;
  /** Ends the stream; the client reconnects and is authorised afresh. */
  close(reason: string): void;
};

export { MAX_STREAMS_PER_DEVICE, MAX_STREAMS_PER_USER };

type Hub = {
  subscribers: Map<string, Set<Subscriber>>;
  /** Highest realtime_events.id this process has seen. */
  lastSeenId: number;
  listening: boolean;
  starting: Promise<void> | null;
  sql: ReturnType<typeof postgres> | null;
  /** How often the listening connection was (re)established. */
  connects: number;
  onPush: Array<() => void>;
  /** Absent on a hub that an older copy of this module created. */
  onMail?: Array<() => void>;
  onPayments?: Array<() => void>;
  /** Liveness check of the listening connection, see watch(). */
  key: string;
  watchdog: ReturnType<typeof setInterval> | null;
  pingSent: number;
  pingSeen: number;
  missedPings: number;
};

const globalForHub = globalThis as unknown as { __platzeoRealtimeHub?: Hub };

function hub(): Hub {
  return (globalForHub.__platzeoRealtimeHub ??= {
    subscribers: new Map(),
    lastSeenId: 0,
    listening: false,
    starting: null,
    sql: null,
    connects: 0,
    onPush: [],
    onMail: [],
    key: Math.random().toString(36).slice(2),
    watchdog: null,
    pingSent: 0,
    pingSeen: 0,
    missedPings: 0,
  });
}

// ── Delivery ──────────────────────────────────────────────────────

function mayReceive(sub: Subscriber, permission: string, topic: string, date: string | null): boolean {
  if (!sub.permissions.has(permission)) return false;
  // The day plan (roles service and viewer): reservations of other days are
  // not theirs to see, so they do not hear about them either.
  if (topic === "reservation" && date && !sub.permissions.has("reservations.read_all")) {
    const window = dayPlanWindowAt();
    if (date < window.from || date > window.to) return false;
  }
  return true;
}

function deliver(payload: NotifyPayload): void {
  const h = hub();
  if (payload.i && payload.i > h.lastSeenId) h.lastSeenId = payload.i;

  if (payload.r === "*") {
    // A person or device named without a restaurant: close them everywhere.
    if (payload.c && (payload.c.u || payload.c.d)) {
      for (const set of h.subscribers.values()) {
        for (const sub of [...set]) {
          if ((!!payload.c.u && sub.userId === payload.c.u) || (!!payload.c.d && sub.deviceId === payload.c.d)) {
            sub.close("access-changed");
          }
        }
      }
    }
    return;
  }

  const subs = h.subscribers.get(payload.r);
  if (subs && subs.size > 0) {
    if (payload.i && payload.t && payload.p) {
      const event: StreamEvent = {
        id: payload.i,
        topic: payload.t,
        action: payload.a ?? payload.t,
        entityId: payload.e ?? null,
        date: payload.d ?? null,
      };
      for (const sub of subs) {
        if (!mayReceive(sub, payload.p, payload.t, event.date)) continue;
        try {
          sub.send(event);
        } catch {
          // A stream that cannot be written to is cleaned up by its own route.
        }
      }
    }
    if (payload.c) {
      // After the event itself, so the affected client still hears the change.
      for (const sub of [...subs]) {
        const hit =
          payload.c.all === true ||
          (!!payload.c.u && sub.userId === payload.c.u) ||
          (!!payload.c.d && sub.deviceId === payload.c.d);
        if (hit) sub.close("access-changed");
      }
    }
  }

  if (payload.o) for (const fn of h.onPush) fn();
  if (payload.m) for (const fn of h.onMail ?? []) fn();
  if (payload.w) for (const fn of h.onPayments ?? []) fn();
}

function onNotify(raw: string): void {
  try {
    const payload = JSON.parse(raw) as NotifyPayload & { k?: string; n?: number };
    if (payload && payload.k) {
      // A liveness ping; only the process that sent it cares.
      const h = hub();
      if (payload.k === h.key && typeof payload.n === "number") h.pingSeen = payload.n;
      return;
    }
    if (payload && typeof payload.r === "string") deliver(payload);
  } catch (err) {
    console.error("[realtime] unreadable notification:", err);
  }
}

/**
 * After the listening connection came back: notifications sent in between
 * are gone, the rows are not. Hand the missed ones to the streams.
 */
async function catchUp(): Promise<void> {
  const h = hub();
  const restaurantIds = [...h.subscribers.keys()];
  if (h.lastSeenId === 0 || restaurantIds.length === 0) return;
  const rows = await db
    .select()
    .from(realtimeEvents)
    .where(and(gt(realtimeEvents.id, h.lastSeenId), inArray(realtimeEvents.restaurantId, restaurantIds)))
    .orderBy(asc(realtimeEvents.id))
    .limit(500);
  for (const row of rows) {
    deliver({
      r: row.restaurantId,
      i: row.id,
      t: row.topic,
      a: row.action,
      e: row.entityId,
      d: row.entityDate,
      p: row.permission,
    });
  }
}

// ── The listening connection ──────────────────────────────────────

const PING_INTERVAL_MS = 30_000;

function listen(h: Hub, url: string): Promise<void> {
  // A client of its own: `listen` keeps one dedicated connection and the
  // pool in lib/db stays free for queries.
  const sql = (h.sql ??= postgres(url, { max: 1, connect_timeout: 10, onnotice: () => {} }));
  return sql
    .listen(EVENTS_CHANNEL, onNotify, () => {
      h.listening = true;
      h.connects += 1;
      h.missedPings = 0;
      h.pingSeen = h.pingSent;
      if (h.connects > 1) {
        console.info("[realtime] listening connection re-established");
        catchUp().catch((err) => console.error("[realtime] catch-up failed:", err));
      }
      // Whatever was queued while nobody listened.
      for (const fn of h.onPush) fn();
      for (const fn of h.onMail ?? []) fn();
    })
    .then(() => undefined);
}

/**
 * The postgres client re-listens once when its connection drops. If the
 * database is still away at that moment it gives up silently. So the process
 * checks end to end: it sends itself a notification every 30 seconds, and
 * when two in a row do not come back it opens a new listening connection.
 */
function watch(h: Hub, url: string): void {
  if (h.watchdog) return;
  h.watchdog = setInterval(() => {
    if (h.pingSeen < h.pingSent) h.missedPings += 1;
    else h.missedPings = 0;

    if (h.missedPings >= 2 && !h.starting) {
      console.warn("[realtime] listening connection is silent, reconnecting");
      const old = h.sql;
      h.sql = null;
      h.listening = false;
      old?.end({ timeout: 1 }).catch(() => {});
      h.starting = listen(h, url)
        .catch((err) => console.error("[realtime] could not listen for events:", err))
        .finally(() => {
          h.starting = null;
        });
      return;
    }

    h.pingSent = Date.now();
    db.execute(
      dsql`SELECT pg_notify(${EVENTS_CHANNEL}, ${JSON.stringify({ r: "", k: h.key, n: h.pingSent })})`,
    ).catch(() => {
      // The database is away; the next round notices.
    });
  }, PING_INTERVAL_MS);
  h.watchdog.unref?.();
}

/**
 * Start listening, once per process. Safe to call on every request. Every
 * time the connection is (re)established, missed events are replayed to the
 * open streams and the push outbox is looked at.
 */
export function ensureListening(): Promise<void> {
  const h = hub();
  if (h.listening) return Promise.resolve();
  if (h.starting) return h.starting;

  const url = process.env.DATABASE_URL;
  if (!url) return Promise.resolve();

  watch(h, url);
  h.starting = listen(h, url)
    .catch((err) => {
      console.error("[realtime] could not listen for events:", err);
    })
    .finally(() => {
      h.starting = null;
    });
  return h.starting;
}

/** Called with every notification that announces a push outbox row. */
export function onPushQueued(fn: () => void): void {
  const h = hub();
  // One drain hook per process, also after a hot reload of the module.
  h.onPush = [fn];
}

/** Called with every notification that announces a mail to a restaurant. */
export function onMailQueued(fn: () => void): void {
  hub().onMail = [fn];
}

/** Called with every notification that something has to be asked of Stripe. */
export function onPaymentWork(fn: () => void): void {
  hub().onPayments = [fn];
}

// ── Subscriptions ─────────────────────────────────────────────────

export type SubscribeResult =
  | { ok: true; unsubscribe: () => void }
  | { ok: false; reason: "too_many" };

export function subscribe(sub: Subscriber): SubscribeResult {
  const h = hub();
  let own = 0;
  for (const set of h.subscribers.values()) {
    for (const other of set) {
      if (sub.deviceId ? other.deviceId === sub.deviceId : !other.deviceId && other.userId === sub.userId) {
        own += 1;
      }
    }
  }
  if (own >= (sub.deviceId ? MAX_STREAMS_PER_DEVICE : MAX_STREAMS_PER_USER)) {
    return { ok: false, reason: "too_many" };
  }

  let set = h.subscribers.get(sub.restaurantId);
  if (!set) {
    set = new Set();
    h.subscribers.set(sub.restaurantId, set);
  }
  set.add(sub);

  return {
    ok: true,
    unsubscribe: () => {
      const current = h.subscribers.get(sub.restaurantId);
      if (!current) return;
      current.delete(sub);
      if (current.size === 0) h.subscribers.delete(sub.restaurantId);
    },
  };
}

/** For the health of the stream: how many clients this process serves. */
export function streamStats(): { streams: number; restaurants: number; listening: boolean } {
  const h = hub();
  let streams = 0;
  for (const set of h.subscribers.values()) streams += set.size;
  return { streams, restaurants: h.subscribers.size, listening: h.listening };
}
