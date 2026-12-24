/**
 * The MCP protocol of the server: JSON-RPC messages over Streamable HTTP,
 * stateless, every answer a plain JSON body (no event stream). That is all
 * the protocol needs for a server that only answers requests: tools and
 * prompts, no notifications of its own, no sampling.
 *
 * The caller has been checked by the route (app/api/mcp/route.ts); every
 * tool call runs as that caller (lib/mcp/context.ts).
 */
import { z } from "zod";
import type { McpIdentity } from "./context";
import { runAsMcp } from "./context";
import { toolsFor, type McpTool } from "./tools";

/** Newest first. A client asking for another version gets the newest. */
export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"] as const;

const SERVER_INFO = { name: "platzeo", title: "Platzeo", version: "1.0.0" };

export type McpSession = {
  identity: McpIdentity;
  permissions: ReadonlySet<string>;
  restaurantName: string;
};

type Id = string | number | null;
type JsonRpcMessage = { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };

export const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;

export function rpcError(id: Id, code: number, message: string) {
  return { jsonrpc: "2.0" as const, id, error: { code, message } };
}

function rpcResult(id: Id, result: unknown) {
  return { jsonrpc: "2.0" as const, id, result };
}

function instructions(session: McpSession): string {
  const person = `${session.identity.user.firstName} ${session.identity.user.lastName}`.trim() || session.identity.user.email;
  return `Platzeo is the table reservation system of the restaurant "${session.restaurantName}". You act for ${person}, with their rights, in this one restaurant.

Setting up: call get_setup_status first. Guests can book online once the restaurant has opening hours (set_opening_hours), at least one table (create_tables) and the booking page is switched on (go_live). Lead the person through it as a conversation, one topic at a time and in their language: when they are open on each weekday (lunch and dinner are separate services), which rooms or areas they have and how many tables with how many seats, then the booking rules (how far ahead guests may book, how long a party keeps its table, instant confirmation or a request the restaurant confirms). Then the days that differ: go through list_holidays with them, and enter closed days with add_closure and other hours for a date with add_special_hours. Suggest the usual values when they are unsure. Before you write, sum up what you are going to save and let them confirm. Also offer to fill in the restaurant's phone, email and address and the links to its imprint and privacy policy, which the booking page shows. Going live needs the owner's email address to be confirmed; if it is not, tell them to click the link in the email from Platzeo.

Day to day: get_day_overview, list_reservations (today by default), list_open_requests, find_free_tables before you book or move someone, create_reservation for bookings taken on the phone, update_reservation, set_reservation_status, cancel_reservation.

Beyond the first steps: the look, texts and form of the booking page (get_booking_page, update_booking_page; show the person the page at its address afterwards), the floor plan (get_floor_plan, move_tables, update_floor_plan), areas and table features (tags), the restaurant's notification mails, events, bookable activities, the loyalty programme and its rewards, and statistics. Read before you change, and describe a change of the look in words before saving it.

About Platzeo: an online table reservation system for restaurants in Germany, run by Rath & Blume GbR in Hildesheim (www.platzeo.de). Each restaurant gets its own booking page at <slug>.platzeo.de and sends guests confirmation and reminder emails. Besides what the tools here do, Platzeo has: an embeddable booking widget, an iframe and a WordPress plugin for the restaurant's own website; a staff app for Android with a live floor plan and table status; a read-only API, webhooks and OAuth for other software; organisations with several restaurants, team roles and an activity log; billing. These are managed in the admin at www.platzeo.de/admin, not through you, and so are the guests' own data: the guest list, event signups, activity bookings and loyalty cards, and GDPR export and deletion. Uploading pictures (logo, header picture, event and activity pictures) and the facts of the generated imprint are done in the admin too. For how anything works, use search_help and get_help_article instead of guessing, and pass on the article's link. For prices use get_plans. Support: support@platzeo.de.

Conventions: dates are YYYY-MM-DD and times HH:MM in the restaurant's local time (Europe/Berlin). dayOfWeek 0 is Monday, 6 is Sunday. Platzeo's messages are German; explain them to the person in their own words. Tools that delete, cancel or go live take confirm: true, which you set only after the person agreed. Never invent guest names or contact data.`;
}

const PROMPTS = [
  {
    name: "setup_restaurant",
    title: "Restaurant einrichten",
    description: "Richtet das Restaurant im Gespräch ein: Öffnungszeiten, Tische, Buchungsregeln, dann die Buchungsseite.",
    text: "Hilf mir, mein Restaurant bei Platzeo einzurichten, damit Gäste online reservieren können. Schau zuerst nach, was schon eingetragen ist, und frag mich dann Schritt für Schritt nach dem, was noch fehlt.",
  },
  {
    name: "today",
    title: "Heute",
    description: "Die Reservierungen von heute und die offenen Anfragen.",
    text: "Was steht heute an? Zeig mir die Reservierungen von heute nach Uhrzeit und sag mir, ob offene Anfragen auf eine Antwort warten.",
  },
] as const;

export function toolDescriptor(tool: McpTool) {
  // Some inputs reuse the routes' schemas, which may transform a value; the
  // client sees what goes in, and the route checks what it gets.
  const schema = z.toJSONSchema(tool.input, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  delete schema.$schema;
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: schema,
    annotations: { title: tool.title, ...tool.annotations },
  };
}

function textResult(value: unknown, isError: boolean) {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return { content: [{ type: "text", text }], isError };
}

async function callTool(session: McpSession, params: Record<string, unknown>) {
  const name = typeof params.name === "string" ? params.name : "";
  const tool = toolsFor(session.permissions).find((t) => t.name === name);
  if (!tool) return { error: { code: INVALID_PARAMS, message: `Unknown tool: ${name}` } };

  const parsed = tool.input.safeParse(params.arguments ?? {});
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".") || "arguments"}: ${i.message}`);
    return { result: textResult(`Invalid arguments. ${problems.join("; ")}`, true) };
  }
  try {
    const outcome = await runAsMcp(session.identity, () => tool.run(parsed.data));
    if (outcome.ok) return { result: textResult(outcome.data ?? { ok: true }, false) };
    return {
      result: textResult(outcome.details ? { error: outcome.message, details: outcome.details } : outcome.message, true),
    };
  } catch (err) {
    console.error(`[mcp] tool ${name} failed:`, err);
    return { result: textResult("Platzeo konnte das gerade nicht erledigen. Bitte später noch einmal versuchen.", true) };
  }
}

/**
 * The answer to one message, or null for a notification or a response
 * (nothing is sent back for those).
 */
export async function handleMessage(session: McpSession, message: unknown): Promise<object | null> {
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    return rpcError(null, INVALID_REQUEST, "Invalid request");
  }
  const msg = message as JsonRpcMessage;
  const hasId = "id" in msg && (typeof msg.id === "string" || typeof msg.id === "number");
  const id: Id = hasId ? (msg.id as string | number) : null;

  if (typeof msg.method !== "string") {
    // A response to a request of ours; this server sends none.
    if (hasId && ("result" in msg || "error" in msg)) return null;
    return rpcError(id, INVALID_REQUEST, "Invalid request");
  }
  if (!hasId) return null; // notifications/initialized, notifications/cancelled, …

  const params = (msg.params && typeof msg.params === "object" ? msg.params : {}) as Record<string, unknown>;

  switch (msg.method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const version = (PROTOCOL_VERSIONS as readonly string[]).includes(asked) ? asked : PROTOCOL_VERSIONS[0];
      return rpcResult(id, {
        protocolVersion: version,
        capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: instructions(session),
      });
    }
    case "ping":
      return rpcResult(id, {});
    case "tools/list":
      return rpcResult(id, { tools: toolsFor(session.permissions).map(toolDescriptor) });
    case "tools/call": {
      const called = await callTool(session, params);
      return "error" in called && called.error
        ? rpcError(id, called.error.code, called.error.message)
        : rpcResult(id, called.result);
    }
    case "prompts/list":
      return rpcResult(id, {
        prompts: PROMPTS.map(({ name, title, description }) => ({ name, title, description, arguments: [] })),
      });
    case "prompts/get": {
      const prompt = PROMPTS.find((p) => p.name === params.name);
      if (!prompt) return rpcError(id, INVALID_PARAMS, `Unknown prompt: ${String(params.name)}`);
      return rpcResult(id, {
        description: prompt.description,
        messages: [{ role: "user", content: { type: "text", text: prompt.text } }],
      });
    }
    case "resources/list":
      return rpcResult(id, { resources: [] });
    case "resources/templates/list":
      return rpcResult(id, { resourceTemplates: [] });
    default:
      return rpcError(id, METHOD_NOT_FOUND, `Method not found: ${msg.method}`);
  }
}
