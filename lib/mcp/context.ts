/**
 * The one way an OAuth token reaches the admin routes: a tool call of the
 * MCP server.
 *
 * The MCP route checks the token (it must be issued for the MCP server,
 * lib/mcp/config.ts), then runs the admin route handler that does the work
 * inside `runAsMcp`. authorize() (lib/permissions/authorize.ts) takes the
 * caller from here instead of from the request's cookie, and the access is
 * what the token holds: its scopes, cut down to what the person who granted
 * it still holds in the restaurant (access.ts). Outside such a call an
 * OAuth token is refused by every admin route, as before.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { Identity } from "@/lib/permissions/identity";

export type McpIdentity = Extract<Identity, { kind: "oauth" }>;

const store = new AsyncLocalStorage<McpIdentity>();

export function runAsMcp<T>(identity: McpIdentity, fn: () => Promise<T>): Promise<T> {
  return store.run(identity, fn);
}

/** The caller of the MCP tool call this code runs in, or null. */
export function mcpCaller(): McpIdentity | null {
  return store.getStore() ?? null;
}
