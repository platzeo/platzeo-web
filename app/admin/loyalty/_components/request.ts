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

/** Address of one page of the card list; empty filters are left out. */
export function cardListUrl(params: {
  limit: number;
  offset?: number;
  q?: string;
  status?: string;
  sort?: string;
  fields?: "all" | "name";
}): string {
  const query = new URLSearchParams();
  query.set("limit", String(params.limit));
  if (params.offset) query.set("offset", String(params.offset));
  if (params.q) query.set("q", params.q);
  if (params.status && params.status !== "all") query.set("status", params.status);
  if (params.sort) query.set("sort", params.sort);
  if (params.fields && params.fields !== "all") query.set("fields", params.fields);
  return `/api/admin/loyalty/cards?${query.toString()}`;
}
