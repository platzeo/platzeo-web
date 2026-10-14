/**
 * Support requests from the admin (/api/admin/support), against a fake
 * helpdesk (tests/helpers/fake-zammad.ts): a request goes out on behalf of
 * the person with the context for the team, the person sees their own
 * requests and the team's public answers only, and nobody else's.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db, resetDb, schema } from "../helpers/db";
import { login } from "../helpers/auth";
import { request } from "../helpers/http";
import { createOwnedRestaurant, createUser, type OwnedRestaurant, type TestUser } from "../helpers/fixtures";
import { createOrganisation } from "../helpers/roles";
import { startFakeZammad, type FakeZammad } from "../helpers/fake-zammad";

let zammad: FakeZammad;
let owned: OwnedRestaurant;
let other: OwnedRestaurant;
let unverified: TestUser;
let orgId: string;

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").toString("base64");

beforeAll(async () => {
  await resetDb();
  zammad = await startFakeZammad();
  const org = await createOrganisation("Trattoria Gruppe");
  orgId = org.id;
  owned = await createOwnedRestaurant({ orgId, name: "Trattoria am Markt" });
  await db.update(schema.users).set({ orgId }).where(eq(schema.users.id, owned.owner.user.id));
  other = await createOwnedRestaurant();
  unverified = await createUser();
  await db.update(schema.users).set({ emailVerifiedAt: null }).where(eq(schema.users.id, unverified.user.id));
});

afterAll(async () => {
  await zammad.close();
});

beforeEach(() => {
  zammad.reset();
});

async function asOwner() {
  return login(owned.owner.email, owned.owner.password);
}

async function create(jar: Awaited<ReturnType<typeof login>>, extra: Record<string, unknown> = {}) {
  return request("/api/admin/support/tickets", {
    method: "POST",
    jar,
    headers: { "User-Agent": "Mozilla/5.0 Testbrowser" },
    json: {
      topic: "reservierungen",
      subject: "Gäste bekommen keine Bestätigung",
      body: "Seit gestern kommt keine Mail an.",
      page: "/admin/reservations",
      attachments: [{ name: "screen.png", type: "image/png", data: PNG }],
      ...extra,
    },
  });
}

describe("a new request", () => {
  it("goes to the helpdesk on behalf of the person, with the context for the team only", async () => {
    const jar = await asOwner();
    const res = await create(jar);
    expect(res.status, res.body).toBe(201);
    const { id } = res.json<{ id: number; number: string }>();

    const ticketCall = zammad.calls.find((c) => c.method === "POST" && c.path === "/api/v1/tickets")!;
    expect(ticketCall.onBehalfOf).toBe(owned.owner.email);
    expect(ticketCall.body).toMatchObject({ title: "Gäste bekommen keine Bestätigung", group: "Support" });

    const ticket = zammad.tickets.find((t) => t.id === id)!;
    expect(ticket.tags).toEqual(["reservierungen"]);
    const note = zammad.articles.find((a) => a.ticket_id === id && a.internal)!;
    expect(note.body).toContain("Trattoria am Markt");
    expect(note.body).toContain("/admin/reservations");
    expect(note.body).toContain("Testbrowser");
    // Written as the team, not as the customer.
    const noteCall = zammad.calls.find((c) => c.path === "/api/v1/ticket_articles" && c.body?.internal === true)!;
    expect(noteCall.onBehalfOf).toBeNull();

    // The customer was made, and put in their organisation.
    const customer = zammad.users.find((u) => u.email === owned.owner.email)!;
    const zOrg = zammad.orgs.find((o) => o.note.includes(orgId))!;
    expect(customer.organization_id).toBe(zOrg.id);
  });

  it("refuses an empty message and a file type it does not take", async () => {
    const jar = await asOwner();
    const empty = await create(jar, { body: "   " });
    expect(empty.status).toBe(400);
    expect(empty.json<{ errors: Record<string, string> }>().errors.body).toBeTruthy();
    const exe = await create(jar, { attachments: [{ name: "x.exe", type: "application/x-msdownload", data: PNG }] });
    expect(exe.status).toBe(400);
    expect(exe.json<{ errors: Record<string, string> }>().errors.attachments).toBeTruthy();
    expect(zammad.calls.filter((c) => c.method === "POST" && c.path === "/api/v1/tickets")).toHaveLength(0);
  });

  it("is not sent for an address that is not confirmed", async () => {
    const jar = await login(unverified.email, unverified.password);
    const res = await create(jar);
    expect(res.status).toBe(403);
    expect(res.json<{ code: string }>().code).toBe("SUPPORT_EMAIL_UNCONFIRMED");
    expect(zammad.calls).toHaveLength(0);
  });

  it("says so when the helpdesk is down", async () => {
    zammad.down = true;
    const jar = await asOwner();
    const res = await create(jar);
    expect(res.status).toBe(503);
    expect(res.json<{ code: string }>().code).toBe("SUPPORT_UNAVAILABLE");
  });
});

describe("the conversation", () => {
  it("shows the team's public answer, never an internal note or the automatic mail", async () => {
    const jar = await asOwner();
    const { id } = (await create(jar)).json<{ id: number }>();
    zammad.agentReply(id, "<p>Hallo,<br>bitte prüfen Sie <a href=\"https://www.platzeo.de/admin/settings\">die Einstellungen</a>.</p>");
    zammad.agentReply(id, "<p>Kunde wirkt genervt</p>", { internal: true });
    zammad.articles.push({
      ...zammad.articles[0],
      id: 9999,
      ticket_id: id,
      sender: "System",
      body: "Ihre Anfrage ist eingegangen",
      attachments: [],
    });

    const res = await request(`/api/admin/support/tickets/${id}`, { jar });
    expect(res.status, res.body).toBe(200);
    const { ticket } = res.json<{ ticket: { status: string; messages: { from: string; text: string; attachments: unknown[] }[] } }>();
    expect(ticket.status).toBe("answered");
    expect(ticket.messages.map((m) => m.from)).toEqual(["you", "team"]);
    expect(ticket.messages[0].attachments).toHaveLength(1);
    expect(ticket.messages[1].text).toBe("Hallo,\nbitte prüfen Sie die Einstellungen (https://www.platzeo.de/admin/settings).");
    expect(res.body).not.toContain("genervt");
    expect(res.body).not.toContain("eingegangen");

    const list = await request("/api/admin/support/tickets", { jar });
    expect(list.json<{ tickets: { id: number; status: string }[] }>().tickets).toEqual([
      expect.objectContaining({ id, status: "answered" }),
    ]);
  });

  it("takes a reply, can be closed, and opens again with the next reply", async () => {
    const jar = await asOwner();
    const { id } = (await create(jar)).json<{ id: number }>();
    const replied = await request(`/api/admin/support/tickets/${id}`, { method: "POST", jar, json: { body: "Noch eine Frage" } });
    expect(replied.status, replied.body).toBe(200);
    expect(zammad.calls.find((c) => c.method === "POST" && c.path === "/api/v1/ticket_articles" && c.body?.body === "Noch eine Frage")!.onBehalfOf).toBe(
      owned.owner.email,
    );

    const closed = await request(`/api/admin/support/tickets/${id}`, { method: "PATCH", jar, json: { status: "closed" } });
    expect(closed.json<{ ticket: { status: string } }>().ticket.status).toBe("closed");

    const reopened = await request(`/api/admin/support/tickets/${id}`, { method: "POST", jar, json: { body: "Doch nicht" } });
    expect(reopened.json<{ ticket: { status: string } }>().ticket.status).toBe("open");
  });

  it("serves an attachment of the person's own request", async () => {
    const jar = await asOwner();
    const { id } = (await create(jar)).json<{ id: number }>();
    const article = zammad.articles.find((a) => a.ticket_id === id && !a.internal)!;
    const res = await request(`/api/admin/support/tickets/${id}/attachments/${article.id}/${article.attachments[0].id}`, { jar });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("image/png");
    expect(res.headers["content-security-policy"]).toContain("sandbox");
    expect(res.buffer.toString("base64")).toBe(PNG);
  });
});

describe("someone else's request", () => {
  it("cannot be read, answered, closed or downloaded", async () => {
    const ownerJar = await asOwner();
    const { id } = (await create(ownerJar)).json<{ id: number }>();
    const article = zammad.articles.find((a) => a.ticket_id === id && !a.internal)!;

    const jar = await login(other.owner.email, other.owner.password);
    // The other person needs a customer record to be asked about at all.
    await create(jar);

    const read = await request(`/api/admin/support/tickets/${id}`, { jar });
    expect(read.status).toBe(404);
    const reply = await request(`/api/admin/support/tickets/${id}`, { method: "POST", jar, json: { body: "hallo" } });
    expect(reply.status).toBe(404);
    const close = await request(`/api/admin/support/tickets/${id}`, { method: "PATCH", jar, json: { status: "closed" } });
    expect(close.status).toBe(404);
    const file = await request(`/api/admin/support/tickets/${id}/attachments/${article.id}/${article.attachments[0].id}`, { jar });
    expect(file.status).toBe(404);
    expect(zammad.tickets.find((t) => t.id === id)!.state).toBe("new");

    const list = await request("/api/admin/support/tickets", { jar });
    expect(list.json<{ tickets: { id: number }[] }>().tickets.map((t) => t.id)).not.toContain(id);
  });

  it("needs a signed-in person", async () => {
    const res = await request("/api/admin/support/tickets");
    expect(res.status).toBe(401);
  });
});
