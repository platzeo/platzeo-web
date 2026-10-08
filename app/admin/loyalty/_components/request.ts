import { ApiError } from "@/lib/api";
import { adminErrorMessage } from "@/lib/admin-errors";

/**
 * One request to the loyalty API. Resolves with the parsed answer, rejects
 * with an ApiError that carries the server's German sentence and, for a
 * refused form, the sentence per field (`fieldErrors`).
 */
export async function loyaltyRequest<T = unknown>(
  url: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(url, {
    method: init.method ?? "GET",
    credentials: "include",
    headers: init.body === undefined ? undefined : { "Content-Type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const parsed = body && typeof body === "object" && !Array.isArray(body) ? body : {};
    throw new ApiError(res.status, typeof parsed.error === "string" ? parsed.error : res.statusText, parsed);
  }
  return body as T;
}

/** The sentence to show for a failed loyalty request. */
export function loyaltyError(err: unknown): string {
  return adminErrorMessage(err);
}

/** The sentence per field of a refused form, or an empty object. */
export function fieldErrorsOf(err: unknown): Record<string, string> {
  return err instanceof ApiError && err.fieldErrors ? err.fieldErrors : {};
}

/** A fresh key for a balance write, also where `crypto.randomUUID` is missing (plain http on a tablet). */
export function idempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}
