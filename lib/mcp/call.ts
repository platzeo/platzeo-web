/**
 * Runs an admin route handler for a tool call of the MCP server, in this
 * process, as the MCP token (lib/mcp/context.ts). The route does all it
 * does for the admin: authorize(), validation, the write, the activity log,
 * mails and webhooks. Nothing here decides access or repeats a rule.
 */
import { NextRequest } from "next/server";

type RouteHandler = (request: NextRequest, context: { params: Promise<Record<string, string>> }) => Promise<Response>;

export type RouteAnswer = { status: number; data: unknown };

/** An exported route method, whatever arguments it declares. */
export function handler(fn: unknown): RouteHandler {
  return fn as RouteHandler;
}

export async function callRoute(
  fn: RouteHandler,
  options: {
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    /** Path of the route, for its own reading of the URL. */
    path: string;
    query?: Record<string, string | number | undefined>;
    body?: unknown;
    params?: Record<string, string>;
  },
): Promise<RouteAnswer> {
  const url = new URL(options.path, "http://mcp.internal");
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  const request = new NextRequest(url, {
    method: options.method,
    headers: options.body === undefined ? undefined : { "Content-Type": "application/json" },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const response = await fn(request, { params: Promise.resolve(options.params ?? {}) });
  const text = await response.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: response.status, data };
}
