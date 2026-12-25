/**
 * A stand-in for Brevo, Mailchimp and CleverReach on one port (the test
 * server's BREVO_API_URL, MAILCHIMP_API_URL and CLEVERREACH_API_URL name
 * it, scripts/test-env.mjs). It answers the way their documentation says,
 * read on 2026-12-24 and 2026-12-25, and keeps who is on the list.
 */
import { createHash } from "node:crypto";
import http from "node:http";
import { FAKE_NEWSLETTER_PORT } from "./env";

export const KEYS = {
  brevo: { key: "xkeysib-test-only" },
  mailchimp: { key: "0123456789abcdef".repeat(2) + "-us21" },
  cleverreach: { clientId: "test-client", clientSecret: "test-only-secret" },
};

/** `email` and `leftAt`: for the lists of who unsubscribed. */
type Member = { state: string; name?: unknown; lists?: number[]; email?: string; leftAt?: Date };

export interface FakeNewsletter {
  /** Everything that changes something, without the reading calls. */
  writes: { service: string; method: string; path: string; body: Record<string, unknown> }[];
  /** By service and address (Mailchimp: the MD5 of it). */
  members: Record<"brevo" | "mailchimp" | "cleverreach", Map<string, Member>>;
  /** Answer every call with 503 while true. */
  down: boolean;
  /** Answer every read with 200 and a page nobody can use while true. */
  garbled: boolean;
  reset(): void;
  close(): Promise<void>;
}

export const md5 = (email: string) => createHash("md5").update(email.toLowerCase()).digest("hex");

export async function startFakeNewsletter(): Promise<FakeNewsletter> {
  const fake: FakeNewsletter = {
    writes: [],
    members: { brevo: new Map(), mailchimp: new Map(), cleverreach: new Map() },
    down: false,
    garbled: false,
    reset() {
      fake.writes = [];
      Object.values(fake.members).forEach((m) => m.clear());
      fake.down = false;
      fake.garbled = false;
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString() || "{}") as Record<string, unknown>;
    const url = new URL(req.url ?? "/", "http://fake");
    const [, service, ...rest] = url.pathname.split("/");
    const path = decodeURIComponent(`/${rest.join("/")}`);
    const method = req.method ?? "GET";
    const answer = (status: number, json?: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(json === undefined ? "" : JSON.stringify(json));
    };
    if (fake.down) return answer(503);
    if (fake.garbled && method === "GET") return answer(200, "<html>Maintenance</html>");
    if (method !== "GET" && !path.startsWith("/oauth/")) fake.writes.push({ service, method, path, body });

    if (service === "brevo") {
      if (req.headers["api-key"] !== KEYS.brevo.key) return answer(401, { code: "unauthorized", message: "Key not found" });
      if (path === "/account") return answer(200, { email: "restaurant@example.com" });
      if (path === "/contacts/lists") return answer(200, { count: 2, lists: [{ id: 7, name: "Stammgäste" }, { id: 8, name: "Presse" }] });
      if (path === "/smtp/templates") {
        return answer(200, { count: 2, templates: [{ id: 3, name: "Bestätigung", tag: "optin", isActive: true }, { id: 4, name: "Weihnachten", tag: "", isActive: true }] });
      }
      if (path === "/contacts/doubleOptinConfirmation") return answer(201, {});
      const remove = /^\/contacts\/lists\/(\d+)\/contacts\/remove$/.exec(path);
      if (remove) {
        for (const email of body.emails as string[]) {
          const member = fake.members.brevo.get(email);
          if (member) member.lists = member.lists?.filter((l) => l !== Number(remove[1]));
        }
        return answer(201, { contacts: { success: body.emails, failure: [] } });
      }
      if (path === "/contacts") {
        const since = url.searchParams.get("modifiedSince");
        const all = [...fake.members.brevo].map(([email, m], id) => ({
          email,
          id,
          emailBlacklisted: m.state === "blocked",
          smsBlacklisted: false,
          modifiedAt: (m.leftAt ?? new Date(0)).toISOString(),
          listIds: m.lists ?? [],
          attributes: {},
        }));
        const contacts = all.filter((c) => !since || c.modifiedAt > since);
        return answer(200, { contacts, count: contacts.length });
      }
      const email = path.replace("/contacts/", "");
      const member = fake.members.brevo.get(email);
      if (!member) return answer(404, { code: "document_not_found", message: "Contact does not exist" });
      if (method === "DELETE") {
        fake.members.brevo.delete(email);
        return answer(204);
      }
      return answer(200, { email, listIds: member.lists, emailBlacklisted: false });
    }

    if (service === "mailchimp") {
      if (req.headers.authorization !== `Bearer ${KEYS.mailchimp.key}`) return answer(401, { title: "API Key Invalid", status: 401 });
      if (path === "/ping") return answer(200, { health_status: "Everything's Chimpy!" });
      if (path === "/lists") return answer(200, { lists: [{ id: "a1b2c3", name: "Gäste" }] });
      if (path === "/lists/a1b2c3/members") {
        const since = url.searchParams.get("unsubscribed_since");
        const gone = [...fake.members.mailchimp.values()].filter(
          (m) => m.state === url.searchParams.get("status") && (!since || m.leftAt!.toISOString() > since),
        );
        return answer(200, { members: gone.map((m) => ({ email_address: m.email, last_changed: m.leftAt })) });
      }
      const [, hash, action] = /^\/lists\/a1b2c3\/members\/([0-9a-f]{32})(\/actions\/delete-permanent)?$/.exec(path) ?? [];
      if (!hash) return answer(404, { title: "Resource Not Found", status: 404 });
      const member = fake.members.mailchimp.get(hash);
      if (method === "PUT") {
        fake.members.mailchimp.set(hash, { state: String(body.status), name: body.merge_fields });
        return answer(200, { status: body.status });
      }
      if (!member) return answer(404, { title: "Resource Not Found", status: 404 });
      if (action) {
        fake.members.mailchimp.delete(hash);
        return answer(204);
      }
      if (method === "PATCH") member.state = String(body.status);
      return answer(200, { status: member.state });
    }

    if (path === "/oauth/token.php") {
      const { clientId, clientSecret } = KEYS.cleverreach;
      const good = req.headers.authorization === `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`;
      return good ? answer(200, { access_token: "test-only-token", expires_in: 2592000, token_type: "bearer" }) : answer(401, { error: "invalid_client" });
    }
    if (req.headers.authorization !== "Bearer test-only-token") return answer(401);
    if (path === "/flow/flow") {
      return answer(200, [{ id: "f1", name: "Newsletter", playbook: "subscribe" }, { id: "f2", name: "Abmelden", playbook: "unsubscribe" }]);
    }
    if (path === "/flow/flow/f1") return answer(200, { id: "f1", name: "Newsletter", playbook: "subscribe", setup: { groupid: 55 } });
    if (path === "/flow/flow/f1/send") return answer(200, true);
    if (path === "/v3/groups/55/receivers" && method === "GET") {
      const inactive = [...fake.members.cleverreach].filter(([, m]) => m.state === "inactive");
      return answer(200, inactive.map(([email, m], id) => ({
        id,
        email,
        active: false,
        deactivated: m.leftAt ? Math.floor(m.leftAt.getTime() / 1000) : 0,
      })));
    }
    if (path === "/v3/groups/55/receivers") {
      fake.members.cleverreach.set(String(body.email), { state: "inactive", name: body.global_attributes });
      return answer(200, { email: body.email, active: false });
    }
    const email = path.replace("/v3/groups/55/receivers/", "");
    const member = fake.members.cleverreach.get(email);
    if (!member) return answer(404, { error: { code: 404, message: "Not Found: invalid receiver" } });
    if (method === "DELETE") {
      fake.members.cleverreach.delete(email);
      return answer(200, true);
    }
    return answer(200, { email, active: member.state === "active" });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(FAKE_NEWSLETTER_PORT, "127.0.0.1", resolve);
  });
  return fake;
}
