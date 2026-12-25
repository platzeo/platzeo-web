/**
 * The MCP server for AI assistants, over HTTP: discovery, client
 * registration, the OAuth flow with the MCP server as resource, the tools
 * as the person who connected, and the walls around them (other tokens,
 * other restaurants, the admin routes outside a tool call).
 */
import { addDaysStr, todayStr } from "@/lib/dates";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db, resetDb, schema } from "../helpers/db";
import { request, requestUrl, type CookieJar, type TestResponse } from "../helpers/http";
import { buildRolesWorld, createOAuthToken, sessionOf, type RolesWorld } from "../helpers/roles";
import type { TestUser } from "../helpers/fixtures";

let world: RolesWorld;
let base: string;
let mcpUrl: string;

beforeAll(async () => {
  await resetDb();
  world = await buildRolesWorld();
  const metadata = (await request("/.well-known/oauth-protected-resource/api/mcp")).json<{ resource: string }>();
  mcpUrl = metadata.resource;
  base = new URL(mcpUrl).origin;
});

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";

function unescapeHtml(value: string): string {
  return value.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}

async function register(name = "Claude", redirectUris = [REDIRECT]): Promise<string> {
  const res = await request("/api/oauth/register", {
    method: "POST",
    json: { client_name: name, redirect_uris: redirectUris, token_endpoint_auth_method: "none" },
  });
  expect(res.status, res.body).toBe(201);
  return res.json<{ client_id: string }>().client_id;
}

type Consent = { consent: TestResponse; fields: Record<string, string>; verifier: string };

async function startConsent(jar: CookieJar, clientId: string, extra: Record<string, string> = {}): Promise<Consent> {
  const verifier = randomBytes(48).toString("base64url");
  const res = await request(
    "/api/oauth/authorize?" +
      new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: REDIRECT,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
        resource: mcpUrl,
        state: "st",
        ...extra,
      }),
    { jar },
  );
  expect(res.status, res.body).toBeGreaterThanOrEqual(300);
  const consentUrl = new URL(res.location!);
  const consent = await requestUrl(consentUrl.toString(), { jar });
  const fields: Record<string, string> = Object.fromEntries(consentUrl.searchParams);
  for (const input of consent.body.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"\/>/g)) {
    fields[input[1]] = unescapeHtml(input[2]);
  }
  return { consent, fields, verifier };
}

/** The whole flow as a person: a fresh registration, consent, tokens. */
async function connect(person: TestUser, options: { restaurantId?: string; name?: string } = {}) {
  const clientId = await register(options.name);
  const jar = await sessionOf(person);
  const started = await startConsent(jar, clientId);
  expect(started.consent.status, started.consent.body).toBe(200);
  const approved = await request("/api/oauth/authorize", {
    method: "POST",
    jar,
    form: { ...started.fields, action: "approve", ...(options.restaurantId ? { restaurant_id: options.restaurantId } : {}) },
  });
  const link = /<a[^>]*id="go"[^>]*href="([^"]+)"/.exec(approved.body);
  expect(link, approved.body).not.toBeNull();
  const code = new URL(unescapeHtml(link![1])).searchParams.get("code")!;
  const res = await request("/api/oauth/token", {
    method: "POST",
    form: {
      grant_type: "authorization_code",
      client_id: clientId,
      code,
      code_verifier: started.verifier,
      redirect_uri: REDIRECT,
      resource: mcpUrl,
    },
  });
  expect(res.status, res.body).toBe(200);
  const tokens = res.json<{ access_token: string; refresh_token: string; scope: string }>();
  const [row] = await db
    .select()
    .from(schema.oauthTokens)
    .where(eq(schema.oauthTokens.accessToken, sha256(tokens.access_token)));
  return { clientId, tokens, grantId: row.grantId!, jar };
}

let rpcId = 0;
async function rpc(token: string | null, method: string, params: unknown = {}): Promise<TestResponse> {
  return request("/api/mcp", {
    method: "POST",
    headers: { Accept: "application/json, text/event-stream" },
    ...(token ? { bearer: token } : {}),
    json: { jsonrpc: "2.0", id: ++rpcId, method, params },
  });
}

type ToolAnswer = { content: { type: string; text: string }[]; isError: boolean };

async function callTool(token: string, name: string, args: unknown = {}): Promise<{ isError: boolean; data: unknown; text: string }> {
  const res = await rpc(token, "tools/call", { name, arguments: args });
  expect(res.status, res.body).toBe(200);
  const body = res.json<{ result?: ToolAnswer; error?: { message: string } }>();
  if (body.error) return { isError: true, data: null, text: body.error.message };
  const text = body.result!.content[0].text;
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    // a plain message
  }
  return { isError: body.result!.isError, data, text };
}

async function toolNames(token: string): Promise<string[]> {
  const res = await rpc(token, "tools/list");
  expect(res.status, res.body).toBe(200);
  return res.json<{ result: { tools: { name: string }[] } }>().result.tools.map((t) => t.name);
}

/** A token for the MCP server, written straight into the database. */
async function mcpTokenFor(person: TestUser, restaurantId: string, scope: string): Promise<string> {
  const value = await createOAuthToken(person.user.id, restaurantId, scope);
  await db
    .update(schema.oauthTokens)
    .set({ resource: mcpUrl })
    .where(eq(schema.oauthTokens.accessToken, sha256(value)));
  return value;
}

describe("discovery", () => {
  it("publishes where tokens come from and which server they are for", async () => {
    const resource = await request("/.well-known/oauth-protected-resource/api/mcp");
    expect(resource.status).toBe(200);
    const prm = resource.json<{ resource: string; authorization_servers: string[]; scopes_supported: string[] }>();
    expect(prm.resource).toBe(`${base}/api/mcp`);
    expect(prm.scopes_supported.sort()).toEqual(["bookings", "insights", "offers", "setup"]);

    const server = await request("/.well-known/oauth-authorization-server");
    expect(server.status).toBe(200);
    const meta = server.json<Record<string, unknown>>();
    expect(meta.issuer).toBe(prm.authorization_servers[0]);
    expect(meta.registration_endpoint).toBe(`${meta.issuer}/api/oauth/register`);
    expect(meta.code_challenge_methods_supported).toEqual(["S256"]);
    expect(meta.token_endpoint_auth_methods_supported).toEqual(["none"]);
  });

  it("answers a request without a token with 401 and the way to get one", async () => {
    const res = await rpc(null, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    expect(res.status).toBe(401);
    const header = String(res.headers["www-authenticate"]);
    expect(header).toContain(`resource_metadata="${base}/.well-known/oauth-protected-resource/api/mcp"`);
    expect(res.setCookies).toEqual([]);
  });
});

describe("client registration", () => {
  it("registers a public client with https, loopback and app redirect URIs", async () => {
    const res = await request("/api/oauth/register", {
      method: "POST",
      json: {
        client_name: "Cursor",
        redirect_uris: ["http://127.0.0.1:33418/callback", "cursor://anysphere.cursor-retrieval/oauth/callback"],
        grant_types: ["authorization_code", "refresh_token"],
        token_endpoint_auth_method: "client_secret_post",
      },
    });
    expect(res.status, res.body).toBe(201);
    const client = res.json<{ client_id: string; token_endpoint_auth_method: string }>();
    expect(client.token_endpoint_auth_method).toBe("none");
    const [row] = await db.select().from(schema.oauthClients).where(eq(schema.oauthClients.clientId, client.client_id));
    expect(row.dynamic).toBe(true);
    expect(row.name).toBe("Cursor");
  });

  it("refuses redirect URIs a browser would run or that are plain http", async () => {
    for (const uri of ["javascript:alert(1)", "data:text/html,hi", "http://evil.example/cb", "https://a.example/cb#x", "file:///etc/passwd"]) {
      const res = await request("/api/oauth/register", { method: "POST", json: { redirect_uris: [uri] } });
      expect(res.status, uri).toBe(400);
      expect(res.json<{ error: string }>().error).toBe("invalid_redirect_uri");
    }
    const none = await request("/api/oauth/register", { method: "POST", json: { client_name: "x" } });
    expect(none.status).toBe(400);
  });
});

describe("connecting an assistant", () => {
  it("asks for every MCP scope, says the name is claimed, and issues tokens bound to the MCP server", async () => {
    const owner = world.members.restaurant_owner;
    const clientId = await register("Claude <script>");
    const jar = await sessionOf(owner);
    const { consent } = await startConsent(jar, clientId);
    expect(consent.status, consent.body).toBe(200);
    expect(consent.body).toContain("Einrichtung");
    expect(consent.body).toContain("Reservierungen mit Namen und Kontaktdaten der Gäste");
    expect(consent.body).toContain('data-testid="oauth-claimed-name"');
    expect(consent.body).not.toContain("<script>");

    const { tokens, grantId } = await connect(owner);
    expect(tokens.scope.split(" ").sort()).toEqual(["bookings", "insights", "offers", "setup"]);
    const [grant] = await db.select().from(schema.oauthGrants).where(eq(schema.oauthGrants.id, grantId));
    expect(grant.resource).toBe(mcpUrl);
    expect(grant.restaurantId).toBe(world.a1.restaurant.id);

    // A refresh keeps the resource.
    const refreshed = await request("/api/oauth/token", {
      method: "POST",
      form: { grant_type: "refresh_token", client_id: grant.clientId, refresh_token: tokens.refresh_token },
    });
    expect(refreshed.status, refreshed.body).toBe(200);
    const next = refreshed.json<{ access_token: string }>().access_token;
    const [row] = await db.select().from(schema.oauthTokens).where(eq(schema.oauthTokens.accessToken, sha256(next)));
    expect(row.resource).toBe(mcpUrl);
  });

  it("refuses MCP scopes for a request that is not for the MCP server", async () => {
    const jar = await sessionOf(world.members.restaurant_owner);
    const res = await request(
      "/api/oauth/authorize?" +
        new URLSearchParams({
          response_type: "code",
          client_id: "wordpress-plugin",
          redirect_uri: "https://www.kunde.example/wp-admin/admin-post.php?action=platzeo_oauth_callback",
          code_challenge: createHash("sha256").update("x".repeat(43)).digest("base64url"),
          code_challenge_method: "S256",
          scope: "restaurants setup",
        }),
      { jar, headers: { Accept: "application/json" } },
    );
    expect(res.status).toBe(400);
    expect(res.json<{ error: string }>().error).toBe("invalid_scope");
  });

  it("refuses a resource that is not the MCP server", async () => {
    const clientId = await register();
    const jar = await sessionOf(world.members.restaurant_owner);
    const res = await request(
      "/api/oauth/authorize?" +
        new URLSearchParams({
          response_type: "code",
          client_id: clientId,
          redirect_uri: REDIRECT,
          code_challenge: createHash("sha256").update("y".repeat(43)).digest("base64url"),
          code_challenge_method: "S256",
          resource: "https://evil.example/mcp",
        }),
      { jar, headers: { Accept: "application/json" } },
    );
    expect(res.status).toBe(400);
    expect(res.json<{ error: string }>().error).toBe("invalid_target");
  });

  it("replaces the earlier connection when the same person connects the same assistant again", async () => {
    const owner = world.members.restaurant_owner;
    const first = await connect(owner);
    const second = await connect(owner);
    const [old] = await db.select().from(schema.oauthGrants).where(eq(schema.oauthGrants.id, first.grantId));
    expect(old.revokedReason).toBe("replaced");
    expect((await rpc(first.tokens.access_token, "ping")).status).toBe(401);
    expect((await rpc(second.tokens.access_token, "ping")).status).toBe(200);
  });
});

describe("the tools", () => {
  let token: string;

  beforeAll(async () => {
    token = (await connect(world.members.restaurant_owner, { name: "Claude" })).tokens.access_token;
  });

  it("introduces itself and lists the tools the token can use", async () => {
    const init = await rpc(token, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    expect(init.status, init.body).toBe(200);
    const result = init.json<{ result: { protocolVersion: string; instructions: string; capabilities: object } }>().result;
    expect(result.protocolVersion).toBe("2025-06-18");
    expect(result.instructions).toContain(world.a1.restaurant.name);

    const names = await toolNames(token);
    for (const name of ["get_setup_status", "set_opening_hours", "create_tables", "go_live", "list_reservations", "cancel_reservation"]) {
      expect(names, name).toContain(name);
    }
    // A notification gets no answer.
    const note = await request("/api/mcp", {
      method: "POST",
      bearer: token,
      json: { jsonrpc: "2.0", method: "notifications/initialized" },
    });
    expect(note.status).toBe(202);
  });

  it("sets up opening hours and tables through the admin routes, logged as the assistant", async () => {
    const status = await callTool(token, "get_setup_status");
    expect(status.isError, status.text).toBe(false);
    expect(status.data).toMatchObject({ slug: world.a1.restaurant.slug });

    const hours = await callTool(token, "set_opening_hours", {
      shifts: [
        { dayOfWeek: 1, name: "Abend", startTime: "17:00", endTime: "22:00" },
        { dayOfWeek: 5, startTime: "11:30", endTime: "23:00" },
      ],
    });
    expect(hours.isError, hours.text).toBe(false);
    const shifts = await db.select().from(schema.shifts).where(eq(schema.shifts.restaurantId, world.a1.restaurant.id));
    expect(shifts.map((s) => s.dayOfWeek).sort()).toEqual([1, 5]);

    const tables = await callTool(token, "create_tables", {
      tables: [
        { name: "MCP-1", minCapacity: 1, maxCapacity: 2 },
        { name: "MCP-2", minCapacity: 2, maxCapacity: 4, areaId: world.a1.area.id },
      ],
    });
    expect(tables.isError, tables.text).toBe(false);
    expect(tables.data).toHaveLength(2);
    const made = await db
      .select()
      .from(schema.tables)
      .where(and(eq(schema.tables.restaurantId, world.a1.restaurant.id), eq(schema.tables.name, "MCP-2")));
    expect(made[0].areaId).toBe(world.a1.area.id);

    const [entry] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.restaurantId, world.a1.restaurant.id), eq(schema.auditLog.action, "settings.hours.updated")))
      .orderBy(schema.auditLog.id);
    expect(entry.actorKind).toBe("oauth");
    expect(entry.actorName).toContain("Claude");
  });

  it("passes the route's German message on when Platzeo refuses", async () => {
    const res = await callTool(token, "set_opening_hours", {
      shifts: [{ dayOfWeek: 2, startTime: "22:00", endTime: "18:00" }],
    });
    expect(res.isError).toBe(true);
    expect(res.text).toContain("Ende einer Öffnungszeit");
  });

  it("checks the arguments and asks for a confirmation before cancelling", async () => {
    const res = await callTool(token, "cancel_reservation", { id: world.a1.reservation.id });
    expect(res.isError).toBe(true);
    const [still] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, world.a1.reservation.id));
    expect(still.status).not.toBe("cancelled");
  });

  it("reads reservations of its own restaurant only", async () => {
    const own = await callTool(token, "get_reservation", { id: world.a1.reservation.id });
    expect(own.isError, own.text).toBe(false);
    const foreign = await callTool(token, "get_reservation", { id: world.b1.reservation.id });
    expect(foreign.isError).toBe(true);
    const today = await callTool(token, "list_reservations", { date: world.a1.reservation.date });
    expect(JSON.stringify(today.data)).toContain(world.a1.reservation.id);
    expect(JSON.stringify(today.data)).not.toContain(world.b1.reservation.id);
  });

  it("lists every tool once, with an input schema", async () => {
    const res = await rpc(token, "tools/list");
    expect(res.status, res.body).toBe(200);
    const tools = res.json<{ result: { tools: { name: string; inputSchema: { type: string } }[] } }>().result.tools;
    const names = tools.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const t of tools) expect(t.inputSchema.type, t.name).toBe("object");
    for (const name of ["update_booking_page", "move_tables", "create_event", "create_activity", "update_loyalty_program", "get_reservation_statistics"]) {
      expect(names, name).toContain(name);
    }
  });

  it("designs the booking page", async () => {
    const res = await callTool(token, "update_booking_page", {
      primaryColor: "#7a2e1d",
      fontFamily: "Lora",
      welcomeText: "Schön, dass Sie da sind.",
      occasionOptions: ["Geburtstag", "Jahrestag"],
    });
    expect(res.isError, res.text).toBe(false);
    const [row] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.id, world.a1.restaurant.id));
    expect(row.primaryColor).toBe("#7a2e1d");
    expect(row.fontFamily).toBe("Lora");
    expect(row.welcomeText).toBe("Schön, dass Sie da sind.");

    const refused = await callTool(token, "update_booking_page", { fontFamily: "Comic Sans" });
    expect(refused.isError).toBe(true);
    const page = await callTool(token, "get_booking_page");
    expect(page.data).toMatchObject({ primaryColor: "#7a2e1d", fontFamily: "Lora" });
  });

  it("places tables on the floor plan", async () => {
    const res = await callTool(token, "move_tables", { tables: [{ id: world.a1.table.id, posX: 12, posY: -7, rotation: 90 }] });
    expect(res.isError, res.text).toBe(false);
    const [table] = await db.select().from(schema.tables).where(eq(schema.tables.id, world.a1.table.id));
    expect([table.posX, table.posY, table.rotation]).toEqual([12, -7, 90]);
  });

  it("creates an event and lists it without the guests who signed up", async () => {
    const created = await callTool(token, "create_event", {
      title: "Weinabend",
      slug: "mcp-weinabend",
      startsAt: "2030-03-14T19:00",
      endsAt: "2030-03-14T23:00",
      signupEnabled: true,
      signupCapacity: 30,
    });
    expect(created.isError, created.text).toBe(false);
    const listed = await callTool(token, "list_events");
    expect(listed.isError, listed.text).toBe(false);
    expect(JSON.stringify(listed.data)).toContain("mcp-weinabend");
  });

  it("tells the assistant when a reservation is entered for a closed day", async () => {
    const date = addDaysStr(todayStr(), 20);
    expect((await callTool(token, "add_closure", { startDate: date, note: "Umbau" })).isError).toBe(false);
    const made = await callTool(token, "create_reservation", { date, time: "19:00", partySize: 2, guestFirstName: "Ute", guestPhone: "069 1234567" });
    expect(made.isError, made.text).toBe(false);
    expect((made.data as { warnings: string[] }).warnings).toEqual(["An diesem Tag ist das Restaurant geschlossen (Umbau)."]);
  });

  it("creates an activity with its own hours", async () => {
    const created = await callTool(token, "create_activity", {
      name: "Bowlingbahn",
      quantity: 2,
      useRestaurantHours: false,
      hours: [{ dayOfWeek: 4, startTime: "18:00", endTime: "25:00" }],
    });
    expect(created.isError, created.text).toBe(false);
    const id = (created.data as { id: string }).id;
    const hours = await db.select().from(schema.resourceOpeningHours).where(eq(schema.resourceOpeningHours.resourceId, id));
    expect(hours).toHaveLength(1);
  });

  it("gives statistics without naming a guest", async () => {
    const res = await callTool(token, "get_reservation_statistics", { from: "2020-01-01", to: "2020-12-31" });
    expect(res.isError, res.text).toBe(false);
    expect(res.data).toHaveProperty("totals");
    expect(res.data).not.toHaveProperty("topGuests");
  });

  it("is not a way into the admin routes outside a tool call", async () => {
    const res = await request("/api/admin/setup", { bearer: token });
    expect(res.status).toBe(401);
  });
});

describe("looking things up", () => {
  const SLUG = `mcp-probe-${randomBytes(4).toString("hex")}`;
  let token: string;

  beforeAll(async () => {
    // Only the reservations scope: looking things up needs none.
    token = await mcpTokenFor(world.members.host, world.a1.restaurant.id, "bookings");
    const [category] = await db
      .insert(schema.docCategories)
      .values({ slug: `${SLUG}-cat`, title: "Probe", published: true })
      .returning();
    await db.insert(schema.docArticles).values([
      {
        categoryId: category.id,
        slug: SLUG,
        title: "Zauberwürfel einrichten",
        summary: "Wie der Zauberwürfel funktioniert.",
        body: "# Zauberwürfel\n\nMehr unter [Tische](/dokumentation/tische-bereiche).",
        published: true,
      },
      {
        categoryId: category.id,
        slug: `${SLUG}-draft`,
        title: "Zauberwürfel Entwurf",
        body: "Noch nicht veröffentlicht.",
        published: false,
      },
    ]);
  });

  it("is open to every token", async () => {
    const names = await toolNames(token);
    for (const name of ["search_help", "get_help_article", "get_plans"]) expect(names, name).toContain(name);
  });

  it("finds published help articles and reads one with absolute links", async () => {
    const found = await callTool(token, "search_help", { query: "Zauberwürfel" });
    expect(found.isError, found.text).toBe(false);
    const results = (found.data as { results: { slug: string; url: string }[] }).results;
    expect(results.map((r) => r.slug)).toEqual([SLUG]);
    expect(results[0].url).toBe(`https://www.platzeo.de/dokumentation/${SLUG}`);

    const article = await callTool(token, "get_help_article", { slug: SLUG });
    expect(article.isError, article.text).toBe(false);
    expect((article.data as { body: string }).body).toContain("](https://www.platzeo.de/dokumentation/tische-bereiche)");

    const draft = await callTool(token, "get_help_article", { slug: `${SLUG}-draft` });
    expect(draft.isError).toBe(true);
  });

  it("lists the plans as the pricing page has them", async () => {
    const res = await callTool(token, "get_plans");
    expect(res.isError, res.text).toBe(false);
    const plans = (res.data as { plans: { name: string; pricePerMonth: number }[] }).plans;
    expect(plans.map((p) => p.name)).toEqual(["Starter", "Pro", "Max"]);
    expect(plans[0].pricePerMonth).toBe(8);
  });

  it("tells the assistant what Platzeo is and where to look things up", async () => {
    const init = await rpc(token, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    const { instructions } = init.json<{ result: { instructions: string } }>().result;
    expect(instructions).toContain("search_help");
    expect(instructions).toContain("get_plans");
  });
});

describe("what a token can reach", () => {
  it("lists only the tools the granting person may use", async () => {
    // A host may work with reservations but not change the opening hours.
    const host = await mcpTokenFor(world.members.host, world.a1.restaurant.id, "setup bookings");
    const names = await toolNames(host);
    expect(names).toContain("list_reservations");
    expect(names).not.toContain("set_opening_hours");
    const refused = await callTool(host, "set_opening_hours", { shifts: [] });
    expect(refused.isError).toBe(true);
    const shifts = await db.select().from(schema.shifts).where(eq(schema.shifts.restaurantId, world.a1.restaurant.id));
    expect(shifts.length).toBeGreaterThan(0);
  });

  it("lists only the tools of the scopes granted", async () => {
    const owner = await mcpTokenFor(world.members.restaurant_owner, world.a1.restaurant.id, "bookings");
    const names = await toolNames(owner);
    expect(names).toContain("create_reservation");
    expect(names).not.toContain("set_opening_hours");
    expect(names).not.toContain("go_live");
    expect(names).not.toContain("update_booking_page");
    expect(names).not.toContain("create_event");
    expect(names).not.toContain("get_reservation_statistics");
  });

  it("refuses a token that was not issued for the MCP server", async () => {
    const website = await createOAuthToken(world.members.restaurant_owner.user.id, world.a1.restaurant.id, "setup bookings");
    const res = await rpc(website, "tools/list");
    expect(res.status).toBe(401);
    expect(String(res.headers["www-authenticate"])).toContain('error="invalid_token"');
  });

  it("stops working when the person leaves the restaurant", async () => {
    const leaver = world.members.manager;
    const token = await mcpTokenFor(leaver, world.a1.restaurant.id, "setup bookings");
    expect((await rpc(token, "ping")).status).toBe(200);
    await db
      .delete(schema.userRestaurants)
      .where(and(eq(schema.userRestaurants.userId, leaver.user.id), eq(schema.userRestaurants.restaurantId, world.a1.restaurant.id)));
    expect((await rpc(token, "ping")).status).toBe(401);
  });
});

describe("the first-steps guide", () => {
  it("stores the chosen way and shows the connected assistant", async () => {
    const jar = await sessionOf(world.members.restaurant_owner);
    const chosen = await request("/api/admin/setup", { method: "POST", jar, json: { setupMethod: "assistant" } });
    expect(chosen.status, chosen.body).toBe(200);
    const wrong = await request("/api/admin/setup", { method: "POST", jar, json: { setupMethod: "magic" } });
    expect(wrong.status).toBe(400);

    const state = (await request("/api/admin/setup", { jar })).json<{
      setupMethod: string;
      mcpUrl: string;
      assistant: { name: string } | null;
    }>();
    expect(state.setupMethod).toBe("assistant");
    expect(state.mcpUrl).toBe(mcpUrl);
    expect(state.assistant?.name).toBe("Claude");

    // Ended connections do not count.
    await db
      .update(schema.oauthGrants)
      .set({ revokedAt: new Date(), revokedReason: "disconnected" })
      .where(and(eq(schema.oauthGrants.restaurantId, world.a1.restaurant.id), isNull(schema.oauthGrants.revokedAt)));
    const after = (await request("/api/admin/setup", { jar })).json<{ assistant: unknown }>();
    expect(after.assistant).toBeNull();
  });
});
