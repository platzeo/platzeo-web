/** Calls to the newsletter services. Their hosts are fixed in the code; none is entered by a restaurant. */

/**
 * Why a service did not do what was asked.
 *  - "retry": it did not answer or is busy. The same call can work later.
 *  - "connection": the key or the chosen list does not work any more. The
 *    restaurant has to look at it.
 *  - "contact": it does not take this address, today or later.
 * `message` is the German sentence for the page "Verbindungen".
 */
export class ServiceError extends Error {
  constructor(
    readonly kind: "retry" | "connection" | "contact",
    message: string,
  ) {
    super(message);
    this.name = "ServiceError";
  }
}

const TIMEOUT_MS = 10_000;

export type ServiceAnswer = { status: number; body: unknown };

export async function serviceRequest(
  service: string,
  url: string,
  init: { method?: string; headers: Record<string, string>; json?: unknown },
): Promise<ServiceAnswer> {
  let status: number;
  let text: string;
  try {
    const res = await fetch(url, {
      method: init.method ?? "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": "platzeo/1.0",
        ...(init.json === undefined ? {} : { "Content-Type": "application/json" }),
        ...init.headers,
      },
      body: init.json === undefined ? undefined : JSON.stringify(init.json),
      // A key must not follow a redirect to another host.
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = res.status;
    text = await res.text();
  } catch {
    throw new ServiceError("retry", `${service} antwortet gerade nicht.`);
  }
  if (status === 408 || status === 429 || status >= 500) {
    throw new ServiceError("retry", `${service} antwortet gerade nicht.`);
  }
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    // Empty answers (204) and error pages.
  }
  return { status, body };
}

/** The entries of a list in an answer, whatever else is in it. */
export function rows(body: unknown, field?: string): Record<string, unknown>[] {
  const list = field ? (body as Record<string, unknown> | null)?.[field] : body;
  return Array.isArray(list) ? list.filter((r): r is Record<string, unknown> => !!r && typeof r === "object") : [];
}
