"use client";

/**
 * Realtime updates for the web admin.
 *
 * One EventSource per browser tab, shared by every component that
 * subscribes (GET /api/admin/stream, see lib/events/realtime.ts). An event
 * says what kind of thing changed and names its id; subscribers refetch what
 * they show. Nothing personal travels over the stream.
 *
 * When the stream cannot be opened or keeps dropping, subscribers fall back
 * to polling at their own interval, and the stream is tried again later.
 *
 *   const tick = useRealtimeTick(["reservation"]);       // changes -> refetch
 *   useEffect(() => { load(); }, [load, tick]);
 *
 *   useRealtime(["table", "resource"], () => refetchTables());
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { REALTIME_TOPIC_KEYS, type RealtimeTopic } from "@/lib/events/catalogue";

export type RealtimeChange = {
  topic: RealtimeTopic;
  /** Id of what changed, when the event names one. */
  id: string | null;
  action: string;
  /** For reservations: the day it is on (YYYY-MM-DD). */
  date?: string;
};

/** null: "you may have missed something, refetch everything you show". */
type Listener = { topics: ReadonlySet<string>; fn: (change: RealtimeChange | null) => void };

export type RealtimeStatus = "idle" | "connecting" | "live" | "polling";

const STREAM_URL = "/api/admin/stream";
/** The server pings every 25 s; this long without anything means the stream is dead. */
const SILENCE_MS = 70_000;
/** This many drops within a minute and the tab polls instead. */
const MAX_DROPS_PER_MINUTE = 3;
const RETRY_AFTER_MS = [15_000, 30_000, 60_000, 120_000, 300_000];
const CLOSE_GRACE_MS = 5_000;

const listeners = new Set<Listener>();
const statusListeners = new Set<() => void>();
let status: RealtimeStatus = "idle";
let source: EventSource | null = null;
let lastEventId: string | null = null;
let everLive = false;
let drops: number[] = [];
let retryStep = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let silenceTimer: ReturnType<typeof setTimeout> | null = null;
let closeTimer: ReturnType<typeof setTimeout> | null = null;
/** Set while the tab was not live; the next "ready" then asks for a refetch. */
let missedWhileAway = false;
/** When the first connection attempt started. */
let firstConnectAt = 0;
/** A first connection that took longer than this may have missed a change. */
const SLOW_FIRST_CONNECT_MS = 3_000;

function setStatus(next: RealtimeStatus) {
  if (status === next) return;
  if (status === "live" && next !== "live") missedWhileAway = true;
  status = next;
  for (const fn of statusListeners) fn();
}

function emit(change: RealtimeChange | null) {
  for (const listener of [...listeners]) {
    if (change === null || listener.topics.has(change.topic)) {
      try {
        listener.fn(change);
      } catch (err) {
        console.error("[realtime] subscriber failed", err);
      }
    }
  }
}

function armSilenceTimer() {
  if (silenceTimer) clearTimeout(silenceTimer);
  silenceTimer = setTimeout(() => {
    // Open but mute: a proxy or a sleeping laptop swallowed the connection.
    drop(true);
  }, SILENCE_MS);
}

function teardown() {
  if (silenceTimer) clearTimeout(silenceTimer);
  silenceTimer = null;
  if (source) {
    source.close();
    source = null;
  }
}

function scheduleRetry() {
  if (retryTimer || listeners.size === 0) return;
  const wait = RETRY_AFTER_MS[Math.min(retryStep, RETRY_AFTER_MS.length - 1)];
  retryStep += 1;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (listeners.size > 0) connect();
  }, wait);
}

/** The stream failed. `final`: the browser will not retry by itself. */
function drop(final: boolean) {
  const now = Date.now();
  drops = drops.filter((t) => now - t < 60_000);
  drops.push(now);

  if (final || drops.length >= MAX_DROPS_PER_MINUTE) {
    teardown();
    setStatus("polling");
    scheduleRetry();
  } else {
    // EventSource reconnects by itself and sends Last-Event-ID.
    setStatus("connecting");
    armSilenceTimer();
  }
}

function connect() {
  if (source || typeof window === "undefined" || typeof EventSource === "undefined") {
    if (typeof EventSource === "undefined") setStatus("polling");
    return;
  }
  if (status !== "polling") setStatus("connecting");
  if (!firstConnectAt) firstConnectAt = Date.now();

  // A new EventSource cannot send the Last-Event-ID header; the route also
  // reads it from the query.
  const url = lastEventId ? `${STREAM_URL}?lastEventId=${encodeURIComponent(lastEventId)}` : STREAM_URL;
  const es = new EventSource(url, { withCredentials: true });
  source = es;
  armSilenceTimer();

  es.addEventListener("ready", (event) => {
    const e = event as MessageEvent<string>;
    if (e.lastEventId) lastEventId = e.lastEventId;
    let resync = false;
    try {
      resync = !!(JSON.parse(e.data) as { resync?: boolean }).resync;
    } catch {
      resync = true;
    }
    const firstTime = !everLive;
    everLive = true;
    retryStep = 0;
    armSilenceTimer();
    const away = missedWhileAway;
    missedWhileAway = false;
    setStatus("live");
    // The first connection of a page that has just loaded its data has
    // missed nothing, unless it took its time. Any later one may have.
    const slowStart = firstTime && Date.now() - firstConnectAt > SLOW_FIRST_CONNECT_MS;
    if (resync || slowStart || (away && !firstTime)) emit(null);
  });

  for (const topic of REALTIME_TOPIC_KEYS) {
    es.addEventListener(topic, (event) => {
      const e = event as MessageEvent<string>;
      if (e.lastEventId) lastEventId = e.lastEventId;
      armSilenceTimer();
      try {
        const data = JSON.parse(e.data) as { id?: string | null; action?: string; date?: string };
        emit({ topic, id: data.id ?? null, action: data.action ?? topic, date: data.date });
      } catch {
        emit(null);
      }
    });
  }

  es.addEventListener("ping", () => armSilenceTimer());
  // The server ends a stream on purpose now and then (lifetime, changed
  // rights); the browser reconnects and the route authorises again.
  es.addEventListener("bye", () => armSilenceTimer());

  es.onerror = () => {
    if (source !== es) return;
    // CLOSED: the answer was not a stream (401, 403, 429, 503). The browser
    // gives up on those; we try again later and poll meanwhile.
    drop(es.readyState === EventSource.CLOSED);
  };
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  if (closeTimer) {
    clearTimeout(closeTimer);
    closeTimer = null;
  }
  if (!source && !retryTimer) connect();
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0 || closeTimer) return;
    // Moving between pages unsubscribes and subscribes again; keep the
    // connection for a moment.
    closeTimer = setTimeout(() => {
      closeTimer = null;
      if (listeners.size > 0) return;
      teardown();
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      setStatus("idle");
    }, CLOSE_GRACE_MS);
  };
}

function subscribeStatus(fn: () => void): () => void {
  statusListeners.add(fn);
  return () => statusListeners.delete(fn);
}

/** "live": changes arrive by themselves. "polling": the fallback is running. */
export function useRealtimeStatus(): RealtimeStatus {
  return useSyncExternalStore(
    subscribeStatus,
    () => status,
    () => "idle" as RealtimeStatus,
  );
}

export type RealtimeOptions = {
  /** Fallback interval while the stream is not live. Default 30 s. 0: no polling. */
  pollMs?: number;
  /** Several events within this time become one call. Default 250 ms. */
  debounceMs?: number;
  /** false: do not subscribe (the person may not read this). */
  enabled?: boolean;
};

/**
 * Calls `onChange` when something of one of `topics` changed, when the tab
 * may have missed changes, and, while the stream is not live, every `pollMs`
 * as long as the tab is visible.
 *
 * `onChange` gets the event, or null when it should refetch without knowing
 * what changed (missed events, several events at once, polling).
 */
export function useRealtime(
  topics: readonly RealtimeTopic[],
  onChange: (change: RealtimeChange | null) => void,
  options: RealtimeOptions = {},
): { live: boolean } {
  const { pollMs = 30_000, debounceMs = 250, enabled = true } = options;
  const current = useRealtimeStatus();
  const live = current === "live";

  const handler = useRef(onChange);
  useEffect(() => {
    handler.current = onChange;
  });

  const key = topics.join(",");

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let pending: RealtimeChange | null | undefined;
    const flush = () => {
      timer = null;
      const change = pending;
      pending = undefined;
      handler.current(change ?? null);
    };
    const unsubscribe = subscribe({
      topics: new Set(key.split(",")),
      fn: (change) => {
        // Two different events in one window: say "refetch" without details.
        pending = pending === undefined ? change : null;
        if (!timer) timer = setTimeout(flush, debounceMs);
      },
    });
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, [key, debounceMs, enabled]);

  // The fallback: only while the stream is not live.
  useEffect(() => {
    if (!enabled || live || pollMs <= 0) return;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      handler.current(null);
    }, pollMs);
    return () => window.clearInterval(id);
  }, [enabled, live, pollMs]);

  return { live };
}

/**
 * A number that changes whenever `useRealtime` would call back. Put it into
 * the dependency list of the effect that loads the data.
 */
export function useRealtimeTick(topics: readonly RealtimeTopic[], options: RealtimeOptions = {}): number {
  const [tick, setTick] = useState(0);
  useRealtime(topics, () => setTick((n) => n + 1), options);
  return tick;
}
