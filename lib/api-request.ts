import { notifyIfSetupWrite } from "@/lib/organisation/setup-events";
import { followSetupDemand } from "@/lib/two-factor/client";

export class ApiError extends Error {
  status: number;
  /** Machine-readable error code from the server (e.g. a BookingErrorCode), if any. */
  code?: string;
  /** Per-field validation errors (`errors` in the JSON body), if any. */
  fieldErrors?: Record<string, string>;
  /** Message params that belong to `code` (e.g. `{ max: 8 }`), if any. */
  params?: Record<string, string | number>;
  /** Parsed JSON error body (e.g. `code`, `existingUserId`), if any. */
  body: Record<string, unknown>;
  /**
   * `message` is always the server's `error` string (or the HTTP status
   * text) so existing `err.message` consumers keep working; `code` /
   * `params` let the booking UI re-translate via booking-i18n.
   */
  constructor(status: number, message: string, body: Record<string, unknown> = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
    if (typeof body.code === "string") this.code = body.code;
    if (body.errors && typeof body.errors === "object" && !Array.isArray(body.errors)) {
      this.fieldErrors = body.errors as Record<string, string>;
    }
    if (body.params && typeof body.params === "object" && !Array.isArray(body.params)) {
      this.params = body.params as Record<string, string | number>;
    }
  }
}

export async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...options,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...options?.headers,
    },
  });
  if (!res.ok) {
    const body = await parseErrorBody(res);
    followSetupDemand(body.code);
    throw new ApiError(res.status, body.error || res.statusText, body);
  }
  const data = (await res.json()) as T;
  // Saved hours, a new table, a changed profile: the first-steps guide ticks
  // the step right away.
  notifyIfSetupWrite(url, options?.method);
  return data;
}

/** Parse a JSON error body; non-JSON bodies fall back to the status text. */
export async function parseErrorBody(res: Response): Promise<Record<string, unknown> & { error: string }> {
  const body: unknown = await res.json().catch(() => null);
  if (body && typeof body === "object" && !Array.isArray(body)) {
    const fields = body as Record<string, unknown>;
    return { ...fields, error: typeof fields.error === "string" ? fields.error : res.statusText };
  }
  return { error: res.statusText };
}
