/**
 * The helpdesk's API (Zammad on support.platzeo.de), called from the server.
 *
 * ZAMMAD_API_URL and ZAMMAD_API_TOKEN name it; the token belongs to the
 * Zammad user "platzeo-sync" (admin.user, admin.organization, ticket.agent).
 * Calls for a person go out with `X-On-Behalf-Of`, so Zammad applies that
 * customer's own rights: they see their own tickets and nothing internal.
 */

const TIMEOUT_MS = 8000;

export type ZammadConfig = { url: string; token: string };

export function zammadConfig(): ZammadConfig | null {
  const url = process.env.ZAMMAD_API_URL;
  const token = process.env.ZAMMAD_API_TOKEN;
  if (!url || !token) return null;
  return { url: url.replace(/\/+$/, ""), token };
}

/** The helpdesk could not be asked: not configured, unreachable, or it failed. */
export class ZammadUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZammadUnavailable";
  }
}

export type ZammadAnswer<T> = { status: number; data: T | null };

type CallOptions = {
  /** Email of the person the call is made for. */
  onBehalfOf?: string;
  body?: unknown;
  timeoutMs?: number;
};

function headers(cfg: ZammadConfig, onBehalfOf?: string): Record<string, string> {
  return {
    Authorization: `Token token=${cfg.token}`,
    "Content-Type": "application/json",
    // Zammad sits behind the TLS proxy and builds links from this.
    "X-Forwarded-Proto": "https",
    ...(onBehalfOf ? { "X-On-Behalf-Of": onBehalfOf } : {}),
  };
}

/**
 * One API call. Answers with the status and the parsed JSON; throws
 * ZammadUnavailable when Zammad is not configured, cannot be reached or
 * answers 5xx, so callers only handle the answers that mean something.
 */
export async function zammad<T>(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  options: CallOptions = {},
): Promise<ZammadAnswer<T>> {
  const cfg = zammadConfig();
  if (!cfg) throw new ZammadUnavailable("ZAMMAD_API_URL / ZAMMAD_API_TOKEN not set");
  let res: Response;
  try {
    res = await fetch(`${cfg.url}/api/v1/${path}`, {
      method,
      headers: headers(cfg, options.onBehalfOf),
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
    });
  } catch (err) {
    throw new ZammadUnavailable(err instanceof Error ? err.message : String(err));
  }
  if (res.status >= 500) throw new ZammadUnavailable(`Zammad answered ${res.status} for ${method} ${path}`);
  const text = await res.text();
  let data: T | null = null;
  try {
    data = text ? (JSON.parse(text) as T) : null;
  } catch {
    data = null;
  }
  return { status: res.status, data };
}

/** A file from Zammad (an attachment), streamed through. */
export async function zammadFile(
  path: string,
  onBehalfOf: string,
): Promise<Response> {
  const cfg = zammadConfig();
  if (!cfg) throw new ZammadUnavailable("ZAMMAD_API_URL / ZAMMAD_API_TOKEN not set");
  try {
    const res = await fetch(`${cfg.url}/api/v1/${path}`, {
      headers: headers(cfg, onBehalfOf),
      signal: AbortSignal.timeout(TIMEOUT_MS * 3),
    });
    if (res.status >= 500) throw new ZammadUnavailable(`Zammad answered ${res.status} for ${path}`);
    return res;
  } catch (err) {
    if (err instanceof ZammadUnavailable) throw err;
    throw new ZammadUnavailable(err instanceof Error ? err.message : String(err));
  }
}
