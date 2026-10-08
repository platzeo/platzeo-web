/**
 * How a push notification leaves the server. One small interface, two
 * implementations:
 *
 *  - FCM HTTP v1 (Firebase Cloud Messaging), for production.
 *  - A fake that sends nothing. The drain records every delivery in
 *    `push_deliveries` whatever the transport, so with the fake that table
 *    shows what would have been sent. Used by the tests and local runs.
 *
 * Configuration (names only; values live in the environment):
 *   FCM_PROJECT_ID, FCM_CLIENT_EMAIL, FCM_PRIVATE_KEY   service account
 *   PUSH_TRANSPORT                                       "fcm" | "fake" | "off"
 *
 * Without PUSH_TRANSPORT: FCM when the three FCM variables are set; otherwise
 * nothing is sent ("off") in production and the fake is used elsewhere.
 */
import type { JWT } from "google-auth-library";

export type PushMessage = {
  token: string;
  title: string;
  body: string;
  /** String values only: FCM data messages carry nothing else. */
  data: Record<string, string>;
  /** Same key replaces an earlier notification on the device instead of stacking. */
  collapseKey: string;
};

export type SendResult =
  | { ok: true }
  | {
      ok: false;
      /** The token is dead: remove it. */
      invalidToken: boolean;
      /** Worth trying again later (rate limit, outage). */
      retryable: boolean;
      error: string;
    };

export interface PushTransport {
  readonly name: "fcm" | "fake";
  send(message: PushMessage): Promise<SendResult>;
}

// ── Fake ──────────────────────────────────────────────────────────

/**
 * Sends nothing. Tokens with these prefixes fail in a defined way so the
 * handling of dead tokens and outages can be tested:
 *   "fake-invalid…"  answers like FCM does for an unregistered token,
 *   "fake-down…"     answers like an outage.
 */
export const fakeTransport: PushTransport = {
  name: "fake",
  async send(message) {
    if (message.token.startsWith("fake-invalid")) {
      return { ok: false, invalidToken: true, retryable: false, error: "UNREGISTERED" };
    }
    if (message.token.startsWith("fake-down")) {
      return { ok: false, invalidToken: false, retryable: true, error: "UNAVAILABLE" };
    }
    return { ok: true };
  },
};

// ── FCM HTTP v1 ───────────────────────────────────────────────────

export type FcmConfig = { projectId: string; clientEmail: string; privateKey: string };

export type FcmDeps = {
  fetch?: typeof fetch;
  /** OAuth access token for the messaging scope. Replaced in tests. */
  getAccessToken?: () => Promise<string>;
};

const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";

/** The request body FCM HTTP v1 expects. Exported for the tests. */
export function fcmRequestBody(message: PushMessage) {
  return {
    message: {
      token: message.token,
      notification: { title: message.title, body: message.body },
      data: message.data,
      android: {
        priority: "HIGH",
        collapse_key: message.collapseKey,
        // A notification about a reservation is stale after a quarter of an hour.
        ttl: "900s",
        notification: { tag: message.collapseKey, channel_id: "reservations" },
      },
    },
  };
}

/** Map an FCM error answer to what the drain needs to know. Exported for the tests. */
export function classifyFcmError(status: number, body: unknown): Extract<SendResult, { ok: false }> {
  const error = (body as { error?: { status?: string; message?: string; details?: unknown[] } } | null)?.error;
  const details = Array.isArray(error?.details) ? error.details : [];
  const code =
    (details.find((d) => typeof (d as { errorCode?: unknown }).errorCode === "string") as
      | { errorCode: string }
      | undefined)?.errorCode ??
    error?.status ??
    `HTTP_${status}`;
  const message = error?.message ?? "";

  // The token no longer exists, or belongs to another Firebase project.
  const invalidToken =
    code === "UNREGISTERED" ||
    code === "SENDER_ID_MISMATCH" ||
    status === 404 ||
    (code === "INVALID_ARGUMENT" && /registration token|not a valid FCM/i.test(message));
  const retryable =
    !invalidToken && (status === 429 || status >= 500 || code === "UNAVAILABLE" || code === "INTERNAL");
  return { ok: false, invalidToken, retryable, error: String(code).slice(0, 200) };
}

export function createFcmTransport(config: FcmConfig, deps: FcmDeps = {}): PushTransport {
  const doFetch = deps.fetch ?? fetch;
  let jwt: JWT | null = null;
  const getAccessToken =
    deps.getAccessToken ??
    (async () => {
      if (!jwt) {
        // Loaded on the first real send only: every route that records an
        // event imports this file, and most processes never send.
        const { JWT: Client } = await import("google-auth-library");
        jwt = new Client({ email: config.clientEmail, key: config.privateKey, scopes: [FCM_SCOPE] });
      }
      const { token } = await jwt.getAccessToken();
      if (!token) throw new Error("no access token for FCM");
      return token;
    });
  const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}/messages:send`;

  return {
    name: "fcm",
    async send(message) {
      try {
        const accessToken = await getAccessToken();
        const res = await doFetch(url, {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
          body: JSON.stringify(fcmRequestBody(message)),
          signal: AbortSignal.timeout(10_000),
        });
        if (res.ok) return { ok: true };
        let body: unknown = null;
        try {
          body = await res.json();
        } catch {
          // No JSON body: classify by status alone.
        }
        return classifyFcmError(res.status, body);
      } catch (err) {
        // Network trouble or no access token: try again later. Never a reason
        // to drop a token.
        const name = err instanceof Error ? err.name : "Error";
        return { ok: false, invalidToken: false, retryable: true, error: `send failed (${name})` };
      }
    },
  };
}

// ── Which one ─────────────────────────────────────────────────────

export function fcmConfigFromEnv(env: NodeJS.ProcessEnv = process.env): FcmConfig | null {
  const projectId = env.FCM_PROJECT_ID?.trim();
  const clientEmail = env.FCM_CLIENT_EMAIL?.trim();
  // Stored on one line with literal "\n", like the Google Wallet key.
  const privateKey = env.FCM_PRIVATE_KEY?.replace(/\\n/g, "\n").trim();
  if (!projectId || !clientEmail || !privateKey) return null;
  return { projectId, clientEmail, privateKey };
}

export type TransportChoice = "fcm" | "fake" | "off";

/** Pure: which transport the environment asks for. */
export function chooseTransport(env: NodeJS.ProcessEnv = process.env): TransportChoice {
  const wanted = env.PUSH_TRANSPORT?.trim().toLowerCase();
  const configured = fcmConfigFromEnv(env) !== null;
  if (wanted === "off" || wanted === "fake") return wanted;
  if (wanted === "fcm") return configured ? "fcm" : "off";
  if (configured) return "fcm";
  return env.NODE_ENV === "production" ? "off" : "fake";
}

let cached: { transport: PushTransport | null } | null = null;
let saidOff = false;

/** The transport of this process, or null when push is not configured. */
export function getTransport(): PushTransport | null {
  if (cached) return cached.transport;
  const choice = chooseTransport();
  if (choice === "fcm") {
    cached = { transport: createFcmTransport(fcmConfigFromEnv()!) };
  } else if (choice === "fake") {
    cached = { transport: fakeTransport };
  } else {
    cached = { transport: null };
    if (!saidOff) {
      saidOff = true;
      console.info(
        "[push] not configured (FCM_PROJECT_ID, FCM_CLIENT_EMAIL, FCM_PRIVATE_KEY): notifications are not sent",
      );
    }
  }
  return cached.transport;
}

/** For tests that switch the environment. */
export function resetTransport(): void {
  cached = null;
  saidOff = false;
}
