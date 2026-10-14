/**
 * A stand-in for the helpdesk's API (Zammad), as an HTTP server on the port
 * the test server's ZAMMAD_API_URL names (scripts/test-env.mjs). It keeps
 * users, organisations, tickets and articles in memory and applies the rules
 * the app relies on, the way the real one does (checked against Zammad 7.2
 * on 2026-10-14):
 *
 * - `X-On-Behalf-Of` makes the call the customer's: they see their own
 *   tickets only (403 otherwise) and never an internal article;
 * - without it the call is the team account's and sees everything.
 *
 * Every call is recorded, so a test can check what the app sent.
 */
import http from "node:http";
import { FAKE_ZAMMAD_PORT, FAKE_ZAMMAD_TOKEN } from "./env";

export type ZCall = { method: string; path: string; onBehalfOf: string | null; body: Record<string, unknown> | null };
type ZUser = { id: number; login: string; email: string; firstname: string; lastname: string; roles: string[]; organization_id: number | null };
type ZOrg = { id: number; name: string; note: string };
type ZArticle = {
  id: number;
  ticket_id: number;
  sender: "Customer" | "Agent" | "System";
  type: string;
  internal: boolean;
  from: string;
  created_by_id: number;
  body: string;
  content_type: string;
  created_at: string;
  attachments: { id: number; filename: string; size: string; preferences: Record<string, string>; data: string }[];
};
type ZTicket = {
  id: number;
  number: string;
  title: string;
  state: string;
  customer_id: number;
  group: string;
  tags: string[];
  created_at: string;
  updated_at: string;
  last_contact_agent_at: string | null;
  last_contact_customer_at: string | null;
};

export interface FakeZammad {
  calls: ZCall[];
  users: ZUser[];
  orgs: ZOrg[];
  tickets: ZTicket[];
  articles: ZArticle[];
  /** Answer every call with 503 while true. */
  down: boolean;
  /** A reply from the team, as an agent would write it in Zammad. */
  agentReply(ticketId: number, html: string, options?: { internal?: boolean }): void;
  reset(): void;
  close(): Promise<void>;
}

export async function startFakeZammad(): Promise<FakeZammad> {
  let nextId = 100;
  const id = () => ++nextId;
  const now = () => new Date(Date.now() + nextId).toISOString();

  const fake: FakeZammad = {
    calls: [],
    users: [],
    orgs: [],
    tickets: [],
    articles: [],
    down: false,
    agentReply(ticketId, html, options = {}) {
      const at = now();
      fake.articles.push({
        id: id(),
        ticket_id: ticketId,
        sender: "Agent",
        type: "email",
        internal: !!options.internal,
        from: "Lena from Platzeo <support@platzeo.de>",
        created_by_id: 1,
        body: html,
        content_type: "text/html",
        created_at: at,
        attachments: [],
      });
      const t = fake.tickets.find((x) => x.id === ticketId)!;
      if (!options.internal) t.last_contact_agent_at = at;
      t.updated_at = at;
    },
    reset() {
      fake.calls = [];
      fake.users = [];
      fake.orgs = [];
      fake.tickets = [];
      fake.articles = [];
      fake.down = false;
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };

  const send = (res: http.ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };

  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://fake");
      const path = url.pathname.replace(/^\/api\/v1\//, "");
      const onBehalfOf = (req.headers["x-on-behalf-of"] as string | undefined)?.toLowerCase() ?? null;
      let body: Record<string, unknown> | null = null;
      try {
        body = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
      } catch {
        body = null;
      }
      fake.calls.push({ method: req.method ?? "GET", path: url.pathname + url.search, onBehalfOf, body });

      if (fake.down) return send(res, 503, { error: "down" });
      if (req.headers.authorization !== `Token token=${FAKE_ZAMMAD_TOKEN}`) return send(res, 401, { error: "Invalid token" });

      const actor = onBehalfOf ? fake.users.find((u) => u.email === onBehalfOf) ?? null : null;
      if (onBehalfOf && !actor) return send(res, 422, { error: "No such user" });
      const mayRead = (t: ZTicket) => !actor || t.customer_id === actor.id;
      const ticketOut = (t: ZTicket) => ({ ...t });
      let m: RegExpMatchArray | null;

      // Users and organisations
      if (req.method === "GET" && path === "users/search") {
        const q = url.searchParams.get("query") ?? "";
        const email = /email:"([^"]+)"/.exec(q)?.[1]?.toLowerCase();
        return send(res, 200, fake.users.filter((u) => !email || u.email === email));
      }
      if (req.method === "POST" && path === "users") {
        const email = String(body?.email ?? "").toLowerCase();
        if (fake.users.some((u) => u.email === email)) return send(res, 422, { error: "Email address is already used" });
        const u: ZUser = {
          id: id(),
          login: String(body?.login ?? email),
          email,
          firstname: String(body?.firstname ?? ""),
          lastname: String(body?.lastname ?? ""),
          roles: (body?.roles as string[]) ?? ["Customer"],
          organization_id: null,
        };
        fake.users.push(u);
        return send(res, 201, u);
      }
      if (req.method === "PUT" && (m = path.match(/^users\/(\d+)$/))) {
        const u = fake.users.find((x) => x.id === Number(m![1]));
        if (!u) return send(res, 404, {});
        if (body && "organization_id" in body) u.organization_id = Number(body.organization_id);
        return send(res, 200, u);
      }
      if (req.method === "GET" && path === "organizations/search") {
        const q = (url.searchParams.get("query") ?? "").toLowerCase();
        return send(res, 200, fake.orgs.filter((o) => o.name.toLowerCase().includes(q)));
      }
      if (req.method === "POST" && path === "organizations") {
        const o: ZOrg = { id: id(), name: String(body?.name), note: String(body?.note ?? "") };
        fake.orgs.push(o);
        return send(res, 201, o);
      }

      // Tickets
      if (req.method === "GET" && path === "tickets") {
        return send(res, 200, fake.tickets.filter(mayRead).map(ticketOut));
      }
      if (req.method === "POST" && path === "tickets") {
        const customer = actor;
        if (!customer) return send(res, 422, { error: "customer required" });
        const at = now();
        const t: ZTicket = {
          id: id(),
          number: String(85000 + fake.tickets.length + 7),
          title: String(body?.title),
          state: "new",
          customer_id: customer.id,
          group: String(body?.group),
          tags: [],
          created_at: at,
          updated_at: at,
          last_contact_agent_at: null,
          last_contact_customer_at: at,
        };
        fake.tickets.push(t);
        const art = body?.article as Record<string, unknown>;
        fake.articles.push(articleFrom(art, t.id, "Customer", customer, at));
        return send(res, 201, ticketOut(t));
      }
      if ((m = path.match(/^tickets\/(\d+)$/))) {
        const t = fake.tickets.find((x) => x.id === Number(m![1]));
        if (!t) return send(res, 404, { error: "Not found" });
        if (!mayRead(t)) return send(res, 403, { error: "Not authorized" });
        if (req.method === "GET") return send(res, 200, ticketOut(t));
        if (req.method === "PUT") {
          if (typeof body?.state === "string") t.state = body.state;
          t.updated_at = now();
          return send(res, 200, ticketOut(t));
        }
      }
      if (req.method === "GET" && (m = path.match(/^ticket_articles\/by_ticket\/(\d+)$/))) {
        const t = fake.tickets.find((x) => x.id === Number(m![1]));
        if (!t) return send(res, 404, {});
        if (!mayRead(t)) return send(res, 403, { error: "Not authorized" });
        const list = fake.articles.filter((a) => a.ticket_id === t.id && (!actor || !a.internal));
        return send(
          res,
          200,
          // The file contents only come from ticket_attachment.
          list.map(({ attachments, ...a }) => ({
            ...a,
            attachments: attachments.map((f) => ({ id: f.id, filename: f.filename, size: f.size, preferences: f.preferences })),
          })),
        );
      }
      if (req.method === "POST" && path === "ticket_articles") {
        const t = fake.tickets.find((x) => x.id === Number(body?.ticket_id));
        if (!t) return send(res, 404, {});
        if (!mayRead(t)) return send(res, 403, { error: "Not authorized" });
        const at = now();
        const a = articleFrom(body!, t.id, actor ? "Customer" : "Agent", actor, at);
        fake.articles.push(a);
        if (actor) t.last_contact_customer_at = at;
        else if (!a.internal) t.last_contact_agent_at = at;
        t.updated_at = at;
        return send(res, 201, a);
      }
      if (req.method === "POST" && path === "tags/add") {
        const t = fake.tickets.find((x) => x.id === Number(body?.o_id));
        if (!t || actor) return send(res, 403, {});
        t.tags.push(String(body?.item));
        return send(res, 201, true);
      }
      if (req.method === "GET" && (m = path.match(/^ticket_attachment\/(\d+)\/(\d+)\/(\d+)$/))) {
        const t = fake.tickets.find((x) => x.id === Number(m![1]));
        const a = fake.articles.find((x) => x.id === Number(m![2]) && x.ticket_id === Number(m![1]));
        const f = a?.attachments.find((x) => x.id === Number(m![3]));
        if (!t || !a || !f) return send(res, 404, {});
        if (!mayRead(t) || (actor && a.internal)) return send(res, 403, {});
        res.writeHead(200, {
          "Content-Type": f.preferences["Content-Type"],
          "Content-Disposition": `attachment; filename="${f.filename}"`,
        });
        return res.end(Buffer.from(f.data, "base64"));
      }
      send(res, 404, { error: `fake zammad: no route ${req.method} ${path}` });
    });
  });

  function articleFrom(
    art: Record<string, unknown>,
    ticketId: number,
    sender: ZArticle["sender"],
    actor: ZUser | null,
    at: string,
  ): ZArticle {
    const files = (art.attachments as { filename: string; data: string; "mime-type": string }[] | undefined) ?? [];
    return {
      id: id(),
      ticket_id: ticketId,
      sender,
      type: String(art.type ?? "web"),
      internal: !!art.internal,
      from: actor ? `${actor.firstname} ${actor.lastname} <${actor.email}>` : "Platzeo Sync",
      created_by_id: actor?.id ?? 1,
      body: String(art.body ?? ""),
      content_type: String(art.content_type ?? "text/plain"),
      created_at: at,
      attachments: files.map((f) => ({
        id: id(),
        filename: f.filename,
        size: String(Buffer.from(f.data, "base64").length),
        preferences: { "Content-Type": f["mime-type"] },
        data: f.data,
      })),
    };
  }

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(FAKE_ZAMMAD_PORT, "127.0.0.1", () => resolve());
  });
  return fake;
}
