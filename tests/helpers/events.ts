/**
 * Helpers for the tests of the event pipeline: read audit entries, open the
 * event stream, look at what the fake push transport recorded.
 */
import http from "node:http";
import { and, asc, desc, eq, gt, inArray, lte } from "drizzle-orm";
import { db, schema } from "./db";
import { TEST_HOST, TEST_PORT } from "./env";
import { request, randomIp, type CookieJar } from "./http";

export type AuditRow = typeof schema.auditLog.$inferSelect;

/** The cron secret the test server runs with (scripts/test-env.mjs). */
export const CRON_SECRET = "test-only-cron-secret";

/** Send the mails to guests that are due, and wait until none is left. */
export async function guestMailSettled(timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    await request("/api/cron/events?job=push", { bearer: CRON_SECRET });
    const waiting = await db
      .select({ id: schema.guestMailOutbox.id, kind: schema.guestMailOutbox.kind })
      .from(schema.guestMailOutbox)
      .where(and(eq(schema.guestMailOutbox.status, "pending"), lte(schema.guestMailOutbox.createdAt, new Date())));
    if (waiting.length === 0) return;
    if (Date.now() > deadline) throw new Error(`Still waiting: ${waiting.map((w) => w.kind).join(", ")}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

// ── Audit log ───────────────────────────────────────────────────────

export async function auditOf(restaurantId: string, action?: string): Promise<AuditRow[]> {
  return db
    .select()
    .from(schema.auditLog)
    .where(
      and(eq(schema.auditLog.restaurantId, restaurantId), action ? eq(schema.auditLog.action, action) : undefined),
    )
    .orderBy(asc(schema.auditLog.id));
}

/** Highest audit id so far; entries written after it are "new". */
export async function auditMark(): Promise<number> {
  const [row] = await db.select({ id: schema.auditLog.id }).from(schema.auditLog).orderBy(desc(schema.auditLog.id)).limit(1);
  return row?.id ?? 0;
}

export async function auditSince(mark: number): Promise<AuditRow[]> {
  return db.select().from(schema.auditLog).where(gt(schema.auditLog.id, mark)).orderBy(asc(schema.auditLog.id));
}

/**
 * Things that must never appear in an audit entry, whatever wrote it:
 * credentials in any form, and contact data of guests.
 */
const SECRET_PATTERNS = [
  /plz_(staff|live|at|rt)_[A-Za-z0-9_-]{8,}/,
  /whsec_[0-9a-f]{8,}/,
  /\$2[aby]\$\d{2}\$/, // bcrypt
  /sk_(live|test)_/,
  /\b[0-9a-f]{64}\b/, // a SHA-256 in hex: hashed tokens and keys
];

export function secretsIn(rows: AuditRow[], extra: string[] = []): string[] {
  const found: string[] = [];
  for (const row of rows) {
    const text = JSON.stringify([row.summary, row.entityLabel, row.actorName, row.changes, row.meta]);
    for (const pattern of SECRET_PATTERNS) {
      if (pattern.test(text)) found.push(`#${row.id} ${row.action}: ${pattern}`);
    }
    for (const value of extra) {
      if (value && text.includes(value)) found.push(`#${row.id} ${row.action}: contains ${value.slice(0, 12)}…`);
    }
  }
  return found;
}

// ── Event stream ────────────────────────────────────────────────────

export type SseEvent = { event: string; id: string | null; data: string; json: Record<string, unknown> | null };

export type Stream = {
  status: number;
  headers: http.IncomingHttpHeaders;
  /** Body of a non-stream answer (401, 403, 429, the JSON description). */
  body: string;
  events: SseEvent[];
  /** True once the server closed the connection. */
  closed: boolean;
  /** Resolves with the first event that matches, also one that already arrived. */
  waitFor(match: (event: SseEvent) => boolean, timeoutMs?: number): Promise<SseEvent>;
  /** Resolves when the server closed the connection. */
  waitClosed(timeoutMs?: number): Promise<void>;
  /** Nothing matching arrives within `ms`. */
  expectNone(match: (event: SseEvent) => boolean, ms?: number): Promise<void>;
  lastEventId(): string | null;
  close(): void;
};

export type StreamOptions = {
  jar?: CookieJar;
  bearer?: string;
  lastEventId?: string | number | null;
  /** Another server process of the same build (the multi-process test). */
  port?: number;
  /** false: ask without `Accept: text/event-stream`. */
  accept?: boolean;
  /** Query string without the question mark. */
  query?: string;
};

/** Open GET /api/admin/stream. Resolves once the response headers are in. */
export function openStream(options: StreamOptions = {}): Promise<Stream> {
  const port = options.port ?? TEST_PORT;
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {
      Host: port === TEST_PORT ? TEST_HOST : `localhost:${port}`,
      "X-Forwarded-For": randomIp(),
    };
    if (options.accept !== false) headers.Accept = "text/event-stream";
    if (options.jar) headers.Cookie = options.jar.header();
    if (options.bearer) headers.Authorization = `Bearer ${options.bearer}`;
    if (options.lastEventId !== undefined && options.lastEventId !== null) {
      headers["Last-Event-ID"] = String(options.lastEventId);
    }

    const req = http.request({ host: "localhost", port, path: `/api/admin/stream${options.query ? `?${options.query}` : ""}`, method: "GET", headers }, (res) => {
      const events: SseEvent[] = [];
      const waiters: { match: (e: SseEvent) => boolean; done: (e: SseEvent) => void }[] = [];
      const closeWaiters: (() => void)[] = [];
      let buffer = "";
      let last: string | null = null;

      const stream: Stream = {
        status: res.statusCode ?? 0,
        headers: res.headers,
        body: "",
        events,
        closed: false,
        waitFor(match, timeoutMs = 8_000) {
          const seen = events.find(match);
          if (seen) return Promise.resolve(seen);
          return new Promise<SseEvent>((done, fail) => {
            const timer = setTimeout(() => {
              fail(
                new Error(
                  `no matching event within ${timeoutMs} ms; got: ${events.map((e) => `${e.event} ${e.data}`).join(" | ") || "nothing"}`,
                ),
              );
            }, timeoutMs);
            waiters.push({
              match,
              done: (e) => {
                clearTimeout(timer);
                done(e);
              },
            });
          });
        },
        waitClosed(timeoutMs = 8_000) {
          if (stream.closed) return Promise.resolve();
          return new Promise<void>((done, fail) => {
            const timer = setTimeout(() => fail(new Error(`stream still open after ${timeoutMs} ms`)), timeoutMs);
            closeWaiters.push(() => {
              clearTimeout(timer);
              done();
            });
          });
        },
        async expectNone(match, ms = 1_200) {
          await new Promise((r) => setTimeout(r, ms));
          const hit = events.find(match);
          if (hit) throw new Error(`unexpected event: ${hit.event} ${hit.data}`);
        },
        lastEventId: () => last,
        close: () => req.destroy(),
      };

      const isStream = String(res.headers["content-type"] ?? "").includes("text/event-stream");
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => {
        if (!isStream) {
          stream.body += chunk;
          return;
        }
        buffer += chunk;
        let index: number;
        while ((index = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          const event: SseEvent = { event: "message", id: null, data: "", json: null };
          let any = false;
          for (const line of block.split("\n")) {
            if (!line || line.startsWith(":")) continue;
            const colon = line.indexOf(":");
            const field = colon < 0 ? line : line.slice(0, colon);
            const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
            if (field === "event") event.event = value;
            else if (field === "data") event.data += value;
            else if (field === "id") event.id = value;
            else continue;
            any = true;
          }
          if (!any) continue;
          if (event.id !== null) last = event.id;
          try {
            event.json = event.data ? (JSON.parse(event.data) as Record<string, unknown>) : null;
          } catch {
            event.json = null;
          }
          events.push(event);
          for (const waiter of [...waiters]) {
            if (waiter.match(event)) {
              waiters.splice(waiters.indexOf(waiter), 1);
              waiter.done(event);
            }
          }
        }
      });
      const ended = () => {
        if (stream.closed) return;
        stream.closed = true;
        for (const fn of closeWaiters.splice(0)) fn();
      };
      res.on("end", ended);
      res.on("close", ended);
      res.on("error", ended);

      if (isStream) resolve(stream);
      else res.on("end", () => resolve(stream));
    });
    req.on("error", (err) => reject(err));
    req.end();
  });
}

/** An event of a topic about one entity. */
export function change(topic: string, entityId?: string | null) {
  return (event: SseEvent) => event.event === topic && (entityId === undefined || event.json?.id === entityId);
}

// ── Push ────────────────────────────────────────────────────────────

export type DeliveryRow = typeof schema.pushDeliveries.$inferSelect;

/** Send whatever is queued, through the cron route (the fake transport). */
export async function drainPush(): Promise<Record<string, number>> {
  const res = await request("/api/cron/events?job=push", { headers: { Authorization: `Bearer ${CRON_SECRET}` } });
  if (res.status !== 200) throw new Error(`push drain answered ${res.status}: ${res.body}`);
  return res.json<Record<string, number>>();
}

/**
 * Deliveries for one reservation, once nothing about it is waiting any more.
 * The server drains by itself right after a change; the cron call covers the
 * case that it has not got to it yet.
 */
export async function deliveriesFor(reservationId: string, kind?: string): Promise<DeliveryRow[]> {
  const deadline = Date.now() + 8_000;
  for (;;) {
    await drainPush();
    const rows = await db
      .select()
      .from(schema.pushOutbox)
      .where(and(eq(schema.pushOutbox.reservationId, reservationId), kind ? eq(schema.pushOutbox.kind, kind) : undefined));
    const settled = rows.length > 0 && rows.every((r) => r.status !== "pending");
    if (settled || Date.now() > deadline) {
      if (rows.length === 0) return [];
      return db
        .select()
        .from(schema.pushDeliveries)
        .where(
          inArray(
            schema.pushDeliveries.outboxId,
            rows.map((r) => r.id),
          ),
        )
        .orderBy(asc(schema.pushDeliveries.id));
    }
    await new Promise((r) => setTimeout(r, 150));
  }
}

export async function outboxFor(reservationId: string) {
  return db
    .select()
    .from(schema.pushOutbox)
    .where(eq(schema.pushOutbox.reservationId, reservationId))
    .orderBy(asc(schema.pushOutbox.id));
}

/** Register a push token as the device would. */
export async function registerToken(bearer: string, token: string) {
  return request("/api/admin/staff-app/push/token", { method: "PUT", bearer, json: { token, platform: "android" } });
}

export function sent(rows: DeliveryRow[]): string[] {
  return rows.filter((r) => r.status === "sent").map((r) => r.deviceId);
}
