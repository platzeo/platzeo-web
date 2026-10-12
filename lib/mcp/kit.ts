/**
 * What every group of MCP tools is built from: the tool shape, the route's
 * answer as a tool result, and the fields most tools share.
 */
import { z } from "zod";
import type { RestaurantPermission } from "@/lib/permissions/catalogue";
import type { RouteAnswer } from "./call";

export type ToolResult = { ok: true; data: unknown } | { ok: false; message: string; details?: unknown };

type Annotations = {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
};

export type McpTool = {
  name: string;
  title: string;
  description: string;
  /** Listed when the token holds any of these; always listed when empty. */
  needs: readonly RestaurantPermission[];
  input: z.ZodObject;
  annotations: Annotations;
  run(args: unknown): Promise<ToolResult>;
};

export function tool<S extends z.ZodObject>(definition: {
  name: string;
  title: string;
  description: string;
  needs: readonly RestaurantPermission[];
  input: S;
  annotations: Annotations;
  run(args: z.infer<S>): Promise<ToolResult>;
}): McpTool {
  return { ...definition, run: (args) => definition.run(args as z.infer<S>) };
}

// ── Answers ───────────────────────────────────────────────────────

export type Row = Record<string, unknown>;

export function pick(row: unknown, keys: readonly string[]): Row {
  const source = (row ?? {}) as Row;
  const out: Row = {};
  for (const key of keys) if (key in source) out[key] = source[key];
  return out;
}

/** The row without these keys. */
export function omit(row: unknown, keys: readonly string[]): Row {
  const out: Row = { ...((row ?? {}) as Row) };
  for (const key of keys) delete out[key];
  return out;
}

/** The route's answer as a tool result: its data, or its message. */
export function answer(res: RouteAnswer, shape: (data: unknown) => unknown = (d) => d): ToolResult {
  if (res.status >= 200 && res.status < 300) return { ok: true, data: shape(res.data) };
  const body = (res.data ?? {}) as Row;
  const message =
    typeof body.error === "string" ? body.error : `Platzeo hat die Anfrage abgelehnt (HTTP ${res.status}).`;
  const details = body.errors ?? body.missing ?? undefined;
  return { ok: false, message, ...(details ? { details } : {}) };
}

export const list = (shape: (row: unknown) => unknown) => (data: unknown) =>
  Array.isArray(data) ? data.map(shape) : data;

/** At least one field besides the id, or the tool answers without calling the route. */
export function noChange(changes: object): ToolResult | null {
  return Object.values(changes).some((v) => v !== undefined) ? null : { ok: false, message: "Keine Änderung angegeben." };
}

// ── Fields ────────────────────────────────────────────────────────

export const confirmField = z
  .literal(true)
  .describe("Must be true. Only set it after the person has confirmed this step in the conversation.");

export const dateField = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .describe("Date as YYYY-MM-DD, in the restaurant's time zone");
export const timeField = z.string().regex(/^\d{2}:\d{2}$/).describe("Time as HH:MM (24 hours), restaurant time");
export const uuidField = (what: string) => z.string().uuid().describe(`Id of the ${what}`);
export const colorField = z.string().regex(/^#[0-9a-fA-F]{6}$/).describe("Colour as #rrggbb");

export const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;
export const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
export const UPDATE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
export const DELETE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false } as const;
