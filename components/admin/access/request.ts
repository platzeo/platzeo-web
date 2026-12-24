"use client";

import { useCallback, useRef, useState } from "react";
import { NETWORK_ERROR_MESSAGE, accessErrorMessage } from "@/lib/permissions/describe";
import { followSetupDemand } from "@/lib/two-factor/client";

/** A refused request of the team, role, device or API-key routes. */
export class AccessRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
    readonly body: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AccessRequestError";
  }
}

/**
 * Call one of the access routes. Resolves with the JSON body; rejects with an
 * `AccessRequestError` whose message is the German sentence to show. A lost
 * session sends the browser to the login page and back here afterwards.
 */
export async function accessRequest<T>(
  path: string,
  init: { method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE"; json?: unknown } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? (init.json === undefined ? "GET" : "POST"),
      credentials: "include",
      headers: init.json === undefined ? undefined : { "Content-Type": "application/json" },
      body: init.json === undefined ? undefined : JSON.stringify(init.json),
      cache: "no-store",
    });
  } catch {
    throw new AccessRequestError(NETWORK_ERROR_MESSAGE, 0, null, {});
  }
  const body: unknown = await res.json().catch(() => null);
  if (res.ok) return body as T;
  if (res.status === 401 && typeof window !== "undefined") {
    const back = `${window.location.pathname}${window.location.search}`;
    // The session has ended: a full load of the login page (and no router in a helper).
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(`/login?callbackUrl=${encodeURIComponent(back)}`);
  }
  const data = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  followSetupDemand(data.code);
  throw new AccessRequestError(
    accessErrorMessage(res.status, body),
    res.status,
    typeof data.code === "string" ? data.code : null,
    data,
  );
}

/** `pending` and `error` for one action; `run` never throws. */
export function useAccessAction() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (busy.current) return undefined;
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      return await fn();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : NETWORK_ERROR_MESSAGE);
      return undefined;
    } finally {
      busy.current = false;
      setPending(false);
    }
  }, []);

  return { pending, error, run, clearError: useCallback(() => setError(null), []) };
}
