/**
 * Support requests of a Platzeo person, kept in the helpdesk (Zammad) and
 * shown in the admin under /admin/support. The team answers in Zammad; the
 * restaurant never has to open it.
 *
 * Every read and write for the person goes to Zammad with `X-On-Behalf-Of`
 * their address, so Zammad applies the customer's own rights: their tickets
 * (and those Zammad shares within their organisation), never an internal
 * note. What only the team should see - the context of a new request and its
 * topic tag - is written as the team account, without that header.
 *
 * Only a confirmed address may be used: the helpdesk knows people by address,
 * and an unconfirmed one could belong to somebody else there.
 */
import { zammad, zammadFile, ZammadUnavailable } from "@/lib/zammad/client";
import { ensureZammadCustomer } from "@/lib/sso/zammad";
import type { SsoPerson } from "@/lib/sso/oidc";
import { supportTopic } from "./topics";

export { ZammadUnavailable };

const GROUP = () => process.env.ZAMMAD_GROUP || "Support";

// ─── What the admin gets ────────────────────────────────────────────

export type SupportStatus = "open" | "answered" | "closed";

export type SupportTicketSummary = {
  id: number;
  number: string;
  title: string;
  status: SupportStatus;
  createdAt: string;
  updatedAt: string;
};

export type SupportAttachment = { id: number; name: string; size: number; type: string };

export type SupportMessage = {
  id: number;
  /** "you": this person; "team": Platzeo; "colleague": someone else of their organisation. */
  from: "you" | "team" | "colleague";
  author: string;
  at: string;
  text: string;
  attachments: SupportAttachment[];
};

export type SupportTicket = SupportTicketSummary & { messages: SupportMessage[] };

export type NewAttachment = { name: string; type: string; data: string };

// ─── Zammad's shapes (only what is read) ────────────────────────────

type ZTicket = {
  id: number;
  number: string;
  title: string;
  state?: string;
  state_id?: number;
  customer_id?: number;
  created_at: string;
  updated_at: string;
  last_contact_agent_at?: string | null;
  last_contact_customer_at?: string | null;
};

type ZArticle = {
  id: number;
  sender?: string;
  type?: string;
  internal?: boolean;
  from?: string | null;
  created_by?: string;
  created_by_id?: number;
  origin_by_id?: number | null;
  body?: string;
  content_type?: string;
  created_at: string;
  attachments?: { id: number; filename: string; size?: string | number; preferences?: Record<string, string> }[];
};

type ZUser = { id: number; email?: string };

const CLOSED = new Set(["closed", "merged", "removed"]);

function statusOf(t: ZTicket): SupportStatus {
  if (t.state && CLOSED.has(t.state)) return "closed";
  const agent = t.last_contact_agent_at ? Date.parse(t.last_contact_agent_at) : 0;
  const customer = t.last_contact_customer_at ? Date.parse(t.last_contact_customer_at) : 0;
  return agent > 0 && agent >= customer ? "answered" : "open";
}

function summary(t: ZTicket): SupportTicketSummary {
  return {
    id: t.id,
    number: t.number,
    title: t.title,
    status: statusOf(t),
    createdAt: t.created_at,
    updatedAt: t.updated_at,
  };
}

// ─── Text ───────────────────────────────────────────────────────────

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole;
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

/**
 * Plain text from the HTML the team writes in Zammad. Links keep their
 * address in brackets when the text is different; everything else that is
 * markup is dropped. The admin shows the result as text, never as HTML.
 */
export function htmlToText(html: string): string {
  let s = html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<a\b[^>]*href\s*=\s*"([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, inner: string) => {
      const text = inner.replace(/<[^>]+>/g, "").trim();
      const url = decodeEntities(href);
      if (!/^(https?:|mailto:|tel:)/i.test(url)) return text;
      return !text || decodeEntities(text) === url || url === `mailto:${decodeEntities(text)}` ? url.replace(/^mailto:/i, "") : `${text} (${url})`;
    })
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n• ")
    .replace(/<\/(p|div|li|h[1-6]|blockquote|tr|table|ul|ol)>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  s = decodeEntities(s)
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t ]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n");
  return s.trim();
}

function articleText(a: ZArticle): string {
  const body = a.body ?? "";
  return a.content_type === "text/html" ? htmlToText(body) : body.replace(/\r\n?/g, "\n").trim();
}

/** The name shown above a message: a person's name without the address. */
function authorName(a: ZArticle): string {
  const from = (a.from ?? "").replace(/<[^>]*>/g, "").replace(/"/g, "").trim();
  return from || (a.created_by ?? "").replace(/@.*/, "");
}

// ─── Reads ──────────────────────────────────────────────────────────

/** The person's own Zammad user id, or null when they have none yet. */
async function zammadUserId(email: string): Promise<number | null> {
  const query = `email:"${email.replace(/"/g, "")}"`;
  const found = await zammad<ZUser[]>("GET", `users/search?${new URLSearchParams({ query, limit: "5" })}`);
  const list = Array.isArray(found.data) ? found.data : [];
  return list.find((u) => (u.email ?? "").toLowerCase() === email)?.id ?? null;
}

export async function listTickets(person: SsoPerson): Promise<SupportTicketSummary[]> {
  const res = await zammad<ZTicket[]>("GET", "tickets?expand=true&per_page=100&page=1", { onBehalfOf: person.email });
  // A person Zammad does not know yet has no tickets.
  if (res.status === 401 || res.status === 403 || res.status === 422) return [];
  if (res.status >= 300 || !Array.isArray(res.data)) throw new ZammadUnavailable(`ticket list answered ${res.status}`);
  return res.data.map(summary).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

/** The ticket if this person may see it, else null. */
async function visibleTicket(person: SsoPerson, id: number): Promise<ZTicket | null> {
  const res = await zammad<ZTicket>("GET", `tickets/${id}?expand=true`, { onBehalfOf: person.email });
  if (res.status === 401 || res.status === 403 || res.status === 404 || res.status === 422) return null;
  if (res.status >= 300 || !res.data) throw new ZammadUnavailable(`ticket answered ${res.status}`);
  return res.data;
}

export async function getTicket(person: SsoPerson, id: number): Promise<SupportTicket | null> {
  const ticket = await visibleTicket(person, id);
  if (!ticket) return null;
  const res = await zammad<ZArticle[]>("GET", `ticket_articles/by_ticket/${id}?expand=true`, { onBehalfOf: person.email });
  if (res.status >= 300 || !Array.isArray(res.data)) throw new ZammadUnavailable(`articles answered ${res.status}`);
  const me = await zammadUserId(person.email);
  const messages: SupportMessage[] = res.data
    // Internal notes never reach a customer; Zammad's automatic mails
    // (sender System, e.g. "Ihre Anfrage ist eingegangen") are left out too.
    .filter((a) => !a.internal && a.sender !== "System")
    .map((a) => {
      const author = a.origin_by_id ?? a.created_by_id;
      const from: SupportMessage["from"] =
        a.sender === "Agent" ? "team" : me !== null && author === me ? "you" : "colleague";
      return {
        id: a.id,
        from,
        author: from === "team" ? authorName(a) || "Platzeo Support" : authorName(a),
        at: a.created_at,
        text: articleText(a),
        attachments: (a.attachments ?? [])
          // Inline images of a mail signature are not attachments to a person.
          .filter((f) => !(f.preferences && f.preferences["Content-ID"] && /^image\//.test(f.preferences["Content-Type"] ?? "")))
          .map((f) => ({
            id: f.id,
            name: f.filename,
            size: Number(f.size ?? 0),
            type: f.preferences?.["Content-Type"] ?? f.preferences?.["Mime-Type"] ?? "application/octet-stream",
          })),
      };
    })
    .filter((m) => m.text.length > 0 || m.attachments.length > 0);
  return { ...summary(ticket), messages };
}

// ─── Writes ─────────────────────────────────────────────────────────

function zAttachments(files: NewAttachment[]) {
  return files.map((f) => ({ filename: f.name, data: f.data, "mime-type": f.type }));
}

export type RequestContext = {
  restaurant: { id: string; name: string; slug: string } | null;
  organisation: string | null;
  plan: string | null;
  page: string | null;
  userAgent: string | null;
};

function contextNote(person: SsoPerson, ctx: RequestContext, topic: string): string {
  const lines = [
    "Gesendet aus dem Platzeo-Verwaltungsbereich.",
    `Person: ${person.firstName} ${person.lastName} <${person.email}> (${person.id})`,
    `Thema: ${topic}`,
    ctx.restaurant
      ? `Restaurant: ${ctx.restaurant.name} - https://${ctx.restaurant.slug}.platzeo.de (${ctx.restaurant.id})`
      : "Restaurant: keins ausgewählt",
    ctx.organisation ? `Organisation: ${ctx.organisation}` : null,
    ctx.plan ? `Tarif: ${ctx.plan}` : null,
    ctx.page ? `Seite: ${ctx.page}` : null,
    ctx.userAgent ? `Browser: ${ctx.userAgent}` : null,
  ];
  return lines.filter(Boolean).join("\n");
}

export async function createTicket(
  person: SsoPerson,
  input: { topic: string; subject: string; body: string; attachments: NewAttachment[] },
  ctx: RequestContext,
): Promise<{ id: number; number: string }> {
  await ensureZammadCustomer(person);
  const res = await zammad<ZTicket>("POST", "tickets", {
    onBehalfOf: person.email,
    body: {
      title: input.subject,
      group: GROUP(),
      article: {
        subject: input.subject,
        body: input.body,
        type: "web",
        internal: false,
        content_type: "text/plain",
        attachments: zAttachments(input.attachments),
      },
    },
  });
  if (res.status >= 300 || !res.data?.id) throw new ZammadUnavailable(`ticket create answered ${res.status}`);
  const ticket = res.data;

  // For the team only. A failure here must not lose the request.
  const topic = supportTopic(input.topic);
  try {
    if (topic) {
      await zammad("POST", "tags/add", { body: { object: "Ticket", o_id: ticket.id, item: topic.id } });
    }
    await zammad("POST", "ticket_articles", {
      body: {
        ticket_id: ticket.id,
        type: "note",
        internal: true,
        content_type: "text/plain",
        subject: "Kontext",
        body: contextNote(person, ctx, topic?.label ?? input.topic),
      },
    });
  } catch (err) {
    console.error(`[support] context for ticket ${ticket.number} not written:`, err);
  }
  return { id: ticket.id, number: ticket.number };
}

/** Adds the person's reply; a closed request opens again. Null when they may not see it. */
export async function replyToTicket(
  person: SsoPerson,
  id: number,
  input: { body: string; attachments: NewAttachment[] },
): Promise<SupportTicket | null> {
  const ticket = await visibleTicket(person, id);
  if (!ticket) return null;
  const res = await zammad("POST", "ticket_articles", {
    onBehalfOf: person.email,
    body: {
      ticket_id: id,
      body: input.body,
      type: "web",
      internal: false,
      content_type: "text/plain",
      attachments: zAttachments(input.attachments),
    },
  });
  if (res.status >= 300) throw new ZammadUnavailable(`reply answered ${res.status}`);
  if (ticket.state && CLOSED.has(ticket.state)) {
    await zammad("PUT", `tickets/${id}`, { onBehalfOf: person.email, body: { state: "open" } });
  }
  return getTicket(person, id);
}

/** Marks the request as solved. Null when the person may not see it. */
export async function closeTicket(person: SsoPerson, id: number): Promise<SupportTicket | null> {
  const ticket = await visibleTicket(person, id);
  if (!ticket) return null;
  const res = await zammad("PUT", `tickets/${id}`, { onBehalfOf: person.email, body: { state: "closed" } });
  if (res.status >= 300) throw new ZammadUnavailable(`close answered ${res.status}`);
  return getTicket(person, id);
}

/** An attachment of a message the person may see, as Zammad sends it; null otherwise. */
export async function attachmentOf(
  person: SsoPerson,
  ticketId: number,
  articleId: number,
  attachmentId: number,
): Promise<Response | null> {
  const ticket = await visibleTicket(person, ticketId);
  if (!ticket) return null;
  const res = await zammadFile(`ticket_attachment/${ticketId}/${articleId}/${attachmentId}`, person.email);
  return res.ok ? res : null;
}
