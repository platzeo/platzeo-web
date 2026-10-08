/**
 * OAuth as an application and a person use it, over HTTP: the whole flow up
 * to the tokens, the grant behind them ("Verbundene Anwendungen"), ending a
 * grant from the admin, from the application and by time, refresh tokens
 * that are presented twice, and who may connect at all (findings MA-05,
 * MA-06, MA-10, MA-12, MA-13, MA-14).
 *
 * What a browser enforces (the consent form and the Content-Security-Policy,
 * MA-01) is in tests/e2e/oauth-connect.spec.ts.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db, resetDb, schema } from "../helpers/db";
import { auditMark, auditSince, secretsIn } from "../helpers/events";
import { request, requestUrl, type CookieJar, type TestResponse } from "../helpers/http";
import { buildRolesWorld, sessionOf, type RolesWorld } from "../helpers/roles";
import type { TestUser } from "../helpers/fixtures";

let world: RolesWorld;

beforeAll(async () => {
  await resetDb();
  world = await buildRolesWorld();
});

const json = <T>(res: TestResponse) => res.json<T>();
const DAY = 86_400_000;

type Tokens = { access_token: string; refresh_token: string; token_type: string; expires_in: number; scope?: string };

function unescapeHtml(value: string): string {
  return value.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}

/** Where the page after "Erlauben" or "Ablehnen" sends the browser. */
function forwardTarget(res: TestResponse): URL {
  expect(res.status, res.body).toBe(200);
  expect(res.headers["content-type"]).toContain("text/html");
  expect(res.headers["cache-control"]).toContain("no-store");
  const link = /<a[^>]*id="go"[^>]*href="([^"]+)"/.exec(res.body);
  expect(link, res.body).not.toBeNull();
  return new URL(unescapeHtml(link![1]));
}

type Started = {
  verifier: string;
  redirectUri: string;
  consent: TestResponse;
  consentUrl: URL;
  /** Hidden fields of the consent form. */
  fields: Record<string, string>;
};

/** The application's request up to the consent page. */
async function start(jar: CookieJar, options: { scope?: string; site?: string; state?: string } = {}): Promise<Started> {
  const verifier = randomBytes(48).toString("base64url");
  const site = options.site ?? "https://www.kunde.example";
  const redirectUri = `${site}/wp-admin/admin-post.php?action=platzeo_oauth_callback`;
  const res = await request(
    "/api/oauth/authorize?" +
      new URLSearchParams({
        response_type: "code",
        client_id: "wordpress-plugin",
        redirect_uri: redirectUri,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
        scope: options.scope ?? "reservations restaurants",
        state: options.state ?? "s1",
      }),
    { jar },
  );
  expect(res.status, res.body).toBeGreaterThanOrEqual(300);
  expect(res.status).toBeLessThan(400);
  const consentUrl = new URL(res.location!);
  const consent = await requestUrl(consentUrl.toString(), { jar });
  // What the form posts back: the page's hidden fields, or for a person who
  // gets no form the same values from the address of the page.
  const fields: Record<string, string> = Object.fromEntries(consentUrl.searchParams);
  for (const input of consent.body.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"\/>/g)) {
    fields[input[1]] = unescapeHtml(input[2]);
  }
  return { verifier, redirectUri, consent, consentUrl, fields };
}

async function approve(jar: CookieJar, started: Started, extra: Record<string, string> = {}): Promise<TestResponse> {
  return request("/api/oauth/authorize", {
    method: "POST",
    jar,
    form: { ...started.fields, action: "approve", ...extra },
  });
}

async function exchange(started: Started, code: string): Promise<TestResponse> {
  return request("/api/oauth/token", {
    method: "POST",
    json: {
      grant_type: "authorization_code",
      client_id: "wordpress-plugin",
      code,
      code_verifier: started.verifier,
      redirect_uri: started.redirectUri,
    },
  });
}

/** The whole flow for a person: tokens and the grant they belong to. */
async function connect(person: TestUser, options: { site?: string; restaurantId?: string } = {}) {
  const jar = await sessionOf(person);
  const started = await start(jar, options);
  expect(started.consent.status, started.consent.body).toBe(200);
  const forward = forwardTarget(
    await approve(jar, started, options.restaurantId ? { restaurant_id: options.restaurantId } : {}),
  );
  const res = await exchange(started, forward.searchParams.get("code")!);
  expect(res.status, res.body).toBe(200);
  const tokens = json<Tokens>(res);
  const [token] = await db
    .select()
    .from(schema.oauthTokens)
    .where(eq(schema.oauthTokens.accessToken, createHash("sha256").update(tokens.access_token).digest("hex")));
  return { tokens, grantId: token.grantId!, jar };
}

function refresh(refreshToken: string): Promise<TestResponse> {
  return request("/api/oauth/token", {
    method: "POST",
    form: { grant_type: "refresh_token", client_id: "wordpress-plugin", refresh_token: refreshToken },
  });
}

const info = () => `/api/v1/restaurant/${world.a1.restaurant.slug}/info`;

async function grantRow(id: string) {
  const [row] = await db.select().from(schema.oauthGrants).where(eq(schema.oauthGrants.id, id));
  return row;
}

type Listing = {
  applications: {
    id: string;
    name: string;
    host: string | null;
    site: string | null;
    scopes: string[];
    connectedAt: string;
    connectedBy: string;
    lastUsedAt: string | null;
    endsIfUnusedAt: string;
  }[];
  idleDays: number;
};

async function listed(jar: CookieJar): Promise<Listing["applications"]> {
  const res = await request("/api/admin/connected-apps", { jar });
  expect(res.status, res.body).toBe(200);
  return json<Listing>(res).applications;
}

describe("connecting", () => {
  it("one approval gives one code, one audit entry and a grant with the site it was made for", async () => {
    const owner = world.members.restaurant_owner;
    const jar = await sessionOf(owner);
    const mark = await auditMark();
    const started = await start(jar, { state: "abc 123" });

    expect(started.consent.status).toBe(200);
    expect(started.consent.headers["cache-control"]).toContain("no-store");
    // Nothing from a font host or from production, no label in capitals.
    expect(started.consent.body).not.toMatch(/fonts\.googleapis|fonts\.gstatic|platzeo\.de/);
    expect(started.consent.body).not.toContain("text-transform");
    expect(started.consent.body).toContain("www.kunde.example");
    expect(started.consent.body).toContain(world.a1.restaurant.name);
    // The scope without endpoints is not offered and not carried on.
    expect(started.fields.scope).toBe("restaurants");
    expect(started.consent.body).not.toContain("Reservierungen lesen und erstellen");

    const forward = forwardTarget(await approve(jar, started));
    expect(forward.origin).toBe("https://www.kunde.example");
    expect(forward.searchParams.get("state")).toBe("abc 123");
    const code = forward.searchParams.get("code")!;
    expect(code).toBeTruthy();

    const codes = await db
      .select()
      .from(schema.oauthAuthorizationCodes)
      .where(eq(schema.oauthAuthorizationCodes.userId, owner.user.id));
    expect(codes).toHaveLength(1);
    // A consent is not a connection yet: the log says nothing (V2M-O2).
    expect((await auditSince(mark)).filter((e) => e.action === "oauth.granted")).toEqual([]);

    // The form sent a second time (a double click) answers with the same
    // code and writes no second one (V2M-O1).
    const again = forwardTarget(await approve(jar, started));
    expect(again.searchParams.get("code")).toBe(code);
    expect(
      await db.select().from(schema.oauthAuthorizationCodes).where(eq(schema.oauthAuthorizationCodes.userId, owner.user.id)),
    ).toHaveLength(1);

    const res = await exchange(started, code);
    expect(res.status, res.body).toBe(200);
    expect(res.headers["cache-control"]).toContain("no-store");
    const tokens = json<Tokens>(res);
    expect(tokens).toMatchObject({ token_type: "Bearer", expires_in: 3600, scope: "restaurants" });

    // Now the application is connected, by the person who gave consent.
    const granted = (await auditSince(mark)).filter((e) => e.action === "oauth.granted");
    expect(granted).toHaveLength(1);
    expect(granted[0]).toMatchObject({
      restaurantId: world.a1.restaurant.id,
      actorKind: "user",
      actorUserId: owner.user.id,
      entityLabel: "platzeo WordPress Plugin (www.kunde.example)",
    });
    expect(secretsIn(granted, [code, tokens.access_token, tokens.refresh_token])).toEqual([]);

    // Once the code is used, the form is used up: a page, no code, no entry.
    const late = await approve(jar, started);
    expect(late.status).toBe(400);
    expect(json<{ error: string }>(late).error).toBe("invalid_request");
    expect(late.body).not.toContain(code);
    const latePage = await request("/api/oauth/authorize", {
      method: "POST",
      jar,
      form: { ...started.fields, action: "approve" },
      headers: { accept: "text/html" },
    });
    expect(latePage.status).toBe(400);
    expect(latePage.body).toContain("Diese Seite ist nicht mehr gültig");
    expect(latePage.body).not.toContain(code);
    // And the code itself works once.
    const second = await exchange(started, code);
    expect(second.status).toBe(400);
    expect(json<{ error: string }>(second).error).toBe("invalid_grant");
    expect((await auditSince(mark)).filter((e) => e.action === "oauth.granted")).toHaveLength(1);

    const api = await request(info(), { bearer: tokens.access_token });
    expect(api.status).toBe(200);
    expect(api.headers["cache-control"]).toContain("no-store");

    const apps = await listed(jar);
    expect(apps).toHaveLength(1);
    expect(apps[0]).toMatchObject({
      name: "platzeo WordPress Plugin",
      host: "www.kunde.example",
      scopes: ["Name, Adresse, Öffnungszeiten und freie Zeiten lesen"],
      connectedBy: `${owner.user.firstName} ${owner.user.lastName}`,
    });
    // Used by the API call a moment ago.
    await expect.poll(async () => (await listed(jar))[0].lastUsedAt).not.toBeNull();
    const ends = new Date(apps[0].endsIfUnusedAt).getTime() - Date.now();
    expect(ends).toBeGreaterThan(364 * DAY);
    expect(ends).toBeLessThan(366 * DAY);

    await request("/api/oauth/revoke", { method: "POST", bearer: tokens.access_token });
  });

  it("two posts of the form at the same moment get the same code, and one row is written (V2M-O1)", async () => {
    const manager = world.members.manager;
    const jar = await sessionOf(manager);
    const mark = await auditMark();
    const started = await start(jar, { site: "https://doppelklick.example" });
    const answers = await Promise.all([approve(jar, started), approve(jar, started), approve(jar, started)]);
    const codes = answers.map((res) => forwardTarget(res).searchParams.get("code"));
    expect(new Set(codes).size).toBe(1);
    expect(codes[0]).toBeTruthy();
    expect(
      await db.select().from(schema.oauthAuthorizationCodes).where(eq(schema.oauthAuthorizationCodes.userId, manager.user.id)),
    ).toHaveLength(1);

    // The same form with another challenge in it is not the same consent.
    const changed = await approve(jar, started, {
      code_challenge: createHash("sha256").update("x".repeat(50)).digest("base64url"),
    });
    expect(changed.status).toBe(400);
    expect(changed.body).not.toContain(codes[0]!);

    const [first, second] = await Promise.all([exchange(started, codes[0]!), exchange(started, codes[0]!)]);
    expect([first.status, second.status].sort()).toEqual([200, 400]);
    expect((await auditSince(mark)).filter((e) => e.action === "oauth.granted")).toHaveLength(1);
    const ok = first.status === 200 ? first : second;
    await request("/api/oauth/revoke", { method: "POST", bearer: json<Tokens>(ok).access_token });
  });

  it("a consent whose code never reaches the application connects nothing and is not in the log (V2M-O2)", async () => {
    const owner = world.members.restaurant_owner;
    const jar = await sessionOf(owner);
    const mark = await auditMark();
    const started = await start(jar, { site: "https://kommt-nie-an.example" });
    expect(forwardTarget(await approve(jar, started)).searchParams.get("code")).toBeTruthy();
    expect((await auditSince(mark)).filter((e) => e.action.startsWith("oauth."))).toEqual([]);
    expect((await listed(jar)).some((a) => a.host === "kommt-nie-an.example")).toBe(false);
  });

  it("connecting the same site again replaces the earlier connection; another install on the host keeps its own (V2M-O3, FA-5)", async () => {
    const owner = world.members.restaurant_owner;
    const first = await connect(owner, { site: "https://zweimal.example" });
    const other = await connect(owner, { site: "https://zweimal.example/blog" });
    expect((await request(info(), { bearer: first.tokens.access_token })).status).toBe(200);

    const mark = await auditMark();
    const again = await connect(world.members.manager, { site: "https://zweimal.example" });
    expect(again.grantId).not.toBe(first.grantId);

    // The earlier pair of tokens is over, the grant says why.
    expect(await grantRow(first.grantId)).toMatchObject({ revokedReason: "replaced" });
    expect((await request(info(), { bearer: first.tokens.access_token })).status).toBe(401);
    expect(json<{ error: string }>(await refresh(first.tokens.refresh_token)).error).toBe("invalid_grant");
    // The new one and the install in the folder work.
    expect((await request(info(), { bearer: again.tokens.access_token })).status).toBe(200);
    expect((await request(info(), { bearer: other.tokens.access_token })).status).toBe(200);
    expect((await grantRow(other.grantId)).revokedAt).toBeNull();

    const rows = (await listed(again.jar)).filter((a) => a.host === "zweimal.example");
    expect(rows.map((a) => a.id).sort()).toEqual([again.grantId, other.grantId].sort());
    // The two rows can be told apart: the folder of the install is shown (S2CF-02).
    expect(rows.map((a) => a.site).sort()).toEqual(["zweimal.example", "zweimal.example/blog"]);

    // One "getrennt" for the earlier connection, then one "verbunden", both by the person who reconnected.
    const entries = (await auditSince(mark)).filter((e) => e.action.startsWith("oauth."));
    expect(entries.map((e) => e.action)).toEqual(["oauth.revoked", "oauth.granted"]);
    expect(entries[0]).toMatchObject({
      actorKind: "user",
      actorUserId: world.members.manager.user.id,
      summary: "Frühere Verbindung beendet, weil die Website neu verbunden wurde: platzeo WordPress Plugin (zweimal.example)",
    });
    expect(entries[1]).toMatchObject({ actorUserId: world.members.manager.user.id });

    // A grant from before the redirect URI was stored is left alone.
    await db.update(schema.oauthGrants).set({ redirectUri: null }).where(eq(schema.oauthGrants.id, again.grantId));
    const third = await connect(owner, { site: "https://zweimal.example" });
    expect((await grantRow(again.grantId)).revokedAt).toBeNull();
    for (const tokens of [again.tokens, other.tokens, third.tokens]) {
      await request("/api/oauth/revoke", { method: "POST", bearer: tokens.access_token });
    }
  });

  it("\"Ablehnen\" sends access_denied to the application and writes nothing", async () => {
    const owner = world.members.restaurant_owner;
    const jar = await sessionOf(owner);
    const mark = await auditMark();
    const started = await start(jar);
    const forward = forwardTarget(
      await request("/api/oauth/authorize", { method: "POST", jar, form: { ...started.fields, action: "deny" } }),
    );
    expect(forward.origin).toBe("https://www.kunde.example");
    expect(forward.searchParams.get("error")).toBe("access_denied");
    expect(forward.searchParams.get("state")).toBe("s1");
    expect(forward.searchParams.get("code")).toBeNull();
    expect((await auditSince(mark)).filter((e) => e.action === "oauth.granted")).toEqual([]);
  });

  it("only owners and managers may connect; everybody else gets a page in a browser and access_denied as a script", async () => {
    for (const role of ["restaurant_owner", "manager"] as const) {
      const started = await start(await sessionOf(world.members[role]));
      expect(started.consent.status, role).toBe(200);
    }
    for (const person of [
      world.members.host,
      world.members.service,
      world.members.accountant,
      world.members.viewer,
      world.platformAdmin,
      world.platformSupport,
    ]) {
      const jar = await sessionOf(person);
      const started = await start(jar);
      expect(started.consent.status, person.user.lastName).toBe(403);
      expect(json<{ error: string }>(started.consent).error).toBe("access_denied");

      const page = await requestUrl(started.consentUrl.toString(), { jar, headers: { accept: "text/html" } });
      expect(page.status).toBe(403);
      expect(page.headers["content-type"]).toContain("text/html");
      expect(page.body).toContain("Mit diesem Konto ist keine Verbindung möglich");
      const back = /class="btn btn-primary" href="([^"]+)"/.exec(page.body);
      expect(back, page.body).not.toBeNull();
      const target = new URL(unescapeHtml(back![1]));
      expect(target.origin).toBe("https://www.kunde.example");
      expect(target.searchParams.get("error")).toBe("access_denied");
      expect(target.searchParams.get("state")).toBe("s1");

      // The form itself refuses them too, whatever restaurant it names.
      const forced = await approve(jar, { ...started, fields: { ...started.fields, restaurant_id: world.a1.restaurant.id } });
      expect(forced.status, person.user.lastName).toBe(403);
      expect(
        await db.select().from(schema.oauthAuthorizationCodes).where(eq(schema.oauthAuthorizationCodes.userId, person.user.id)),
      ).toEqual([]);
    }
  });

  it("an organisation owner without a membership chooses the restaurant, and cannot name one of another organisation", async () => {
    const jar = await sessionOf(world.orgOwner);
    const started = await start(jar);
    expect(started.consent.status).toBe(200);
    expect(started.consent.body).toContain("Für welches Restaurant?");
    expect(started.consent.body).toContain(world.a1.restaurant.name);
    expect(started.consent.body).toContain(world.a2.restaurant.name);
    expect(started.consent.body).not.toContain(world.b1.restaurant.name);

    const foreign = await approve(jar, started, { restaurant_id: world.b1.restaurant.id });
    expect(foreign.status).toBe(403);

    const connected = await connect(world.orgOwner, { restaurantId: world.a2.restaurant.id });
    expect((await grantRow(connected.grantId)).restaurantId).toBe(world.a2.restaurant.id);
    expect((await request(`/api/v1/restaurant/${world.a2.restaurant.slug}/info`, { bearer: connected.tokens.access_token })).status).toBe(200);
    expect((await request(info(), { bearer: connected.tokens.access_token })).status).toBe(404);
    await request("/api/oauth/revoke", { method: "POST", bearer: connected.tokens.access_token });
  });

  it("a scope without endpoints alone is refused, and a request that is wrong is a page with the way back", async () => {
    const jar = await sessionOf(world.members.restaurant_owner);
    const query = (scope: string, redirect = "https://www.kunde.example/wp-admin/admin-post.php?action=platzeo_oauth_callback") =>
      "/api/oauth/authorize?" +
      new URLSearchParams({
        response_type: "code",
        client_id: "wordpress-plugin",
        redirect_uri: redirect,
        code_challenge: "x".repeat(43),
        code_challenge_method: "S256",
        scope,
        state: "zustand",
      });

    const script = await request(query("reservations"), { jar });
    expect(script.status).toBe(400);
    expect(json<{ error: string }>(script).error).toBe("invalid_scope");

    const page = await request(query("reservations"), { jar, headers: { accept: "text/html" } });
    expect(page.status).toBe(400);
    expect(page.body).toContain("Die Verbindung kann nicht hergestellt werden");
    const back = new URL(unescapeHtml(/class="btn btn-primary" href="([^"]+)"/.exec(page.body)![1]));
    expect(back.searchParams.get("error")).toBe("invalid_scope");
    expect(back.searchParams.get("state")).toBe("zustand");

    // A redirect URI that is not the plugin's callback: a page, and no link there.
    const bad = await request(query("restaurants", "https://www.kunde.example/anderswo"), {
      jar,
      headers: { accept: "text/html" },
    });
    expect(bad.status).toBe(400);
    expect(bad.body).toContain("nicht zugelassen");
    expect(bad.body).not.toContain("kunde.example");
  });
});

describe("connected applications in the admin", () => {
  it("a manager sees and ends a connection; a host, another restaurant and a stranger cannot", async () => {
    const connected = await connect(world.members.restaurant_owner, { site: "https://bistro.example" });
    const manager = await sessionOf(world.members.manager);
    const apps = await listed(manager);
    const app = apps.find((a) => a.id === connected.grantId);
    expect(app).toMatchObject({ host: "bistro.example", name: "platzeo WordPress Plugin" });

    for (const role of ["host", "service", "accountant", "viewer"] as const) {
      const jar = await sessionOf(world.members[role]);
      expect((await request("/api/admin/connected-apps", { jar })).status, role).toBe(403);
      expect(
        (await request(`/api/admin/connected-apps/${connected.grantId}`, { method: "DELETE", jar })).status,
        role,
      ).toBe(403);
    }
    const foreign = await sessionOf(world.foreignOwner);
    expect(await listed(foreign)).toEqual([]);
    expect((await request(`/api/admin/connected-apps/${connected.grantId}`, { method: "DELETE", jar: foreign })).status).toBe(404);
    expect((await request("/api/admin/connected-apps/not-an-id", { method: "DELETE", jar: manager })).status).toBe(404);
    expect((await request("/api/admin/connected-apps")).status).toBe(401);
    expect((await request(info(), { bearer: connected.tokens.access_token })).status).toBe(200);

    const mark = await auditMark();
    const ended = await request(`/api/admin/connected-apps/${connected.grantId}`, { method: "DELETE", jar: manager });
    expect(ended.status, ended.body).toBe(200);

    expect((await request(info(), { bearer: connected.tokens.access_token })).status).toBe(401);
    const refused = await refresh(connected.tokens.refresh_token);
    expect(refused.status).toBe(400);
    expect(json<{ error: string }>(refused).error).toBe("invalid_grant");
    expect((await listed(manager)).find((a) => a.id === connected.grantId)).toBeUndefined();
    expect(await grantRow(connected.grantId)).toMatchObject({ revokedReason: "disconnected" });

    const entries = (await auditSince(mark)).filter((e) => e.action === "oauth.revoked");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      restaurantId: world.a1.restaurant.id,
      actorKind: "user",
      actorUserId: world.members.manager.user.id,
      summary: "Verbindung einer Anwendung getrennt: platzeo WordPress Plugin (bistro.example)",
    });
    expect(secretsIn(entries, [connected.tokens.access_token, connected.tokens.refresh_token])).toEqual([]);

    // A second click finds nothing to end.
    expect((await request(`/api/admin/connected-apps/${connected.grantId}`, { method: "DELETE", jar: manager })).status).toBe(404);
  });

  it("a connection whose tokens were revoked (a password change of its person) is not listed", async () => {
    const connected = await connect(world.members.manager, { site: "https://alt.example" });
    const owner = await sessionOf(world.members.restaurant_owner);
    expect((await listed(owner)).some((a) => a.id === connected.grantId)).toBe(true);
    await db
      .update(schema.oauthTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(schema.oauthTokens.userId, world.members.manager.user.id), isNull(schema.oauthTokens.revokedAt)));
    expect((await listed(owner)).some((a) => a.id === connected.grantId)).toBe(false);
  });

  it("the application's own revoke ends the grant, with one entry that names nobody as the actor", async () => {
    const connected = await connect(world.members.restaurant_owner, { site: "https://selbst.example" });
    const mark = await auditMark();
    expect((await request("/api/oauth/revoke", { form: { token: connected.tokens.refresh_token } })).status).toBe(200);
    expect(await grantRow(connected.grantId)).toMatchObject({ revokedReason: "application" });
    expect((await request(info(), { bearer: connected.tokens.access_token })).status).toBe(401);
    const entries = (await auditSince(mark)).filter((e) => e.action === "oauth.revoked");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      actorKind: "system",
      summary: "Anwendung hat ihre Verbindung selbst getrennt: platzeo WordPress Plugin (selbst.example)",
    });
  });
});

describe("refresh tokens", () => {
  it("a refresh keeps the grant, and the old access token stops", async () => {
    const connected = await connect(world.members.restaurant_owner, { site: "https://dreh.example" });
    const res = await refresh(connected.tokens.refresh_token);
    expect(res.status, res.body).toBe(200);
    expect(res.headers["cache-control"]).toContain("no-store");
    const next = json<Tokens>(res);
    expect(next.scope).toBe("restaurants");
    expect((await request(info(), { bearer: connected.tokens.access_token })).status).toBe(401);
    expect((await request(info(), { bearer: next.access_token })).status).toBe(200);
    const rows = await db.select().from(schema.oauthTokens).where(eq(schema.oauthTokens.grantId, connected.grantId));
    expect(rows).toHaveLength(2);
    expect(rows.filter((r) => r.revokedAt === null)).toHaveLength(1);
    await request("/api/oauth/revoke", { method: "POST", bearer: next.access_token });
  });

  it("two refreshes at the same moment: one pair, and the other request is not told the grant is gone", async () => {
    const connected = await connect(world.members.restaurant_owner, { site: "https://gleichzeitig.example" });
    const answers = await Promise.all([refresh(connected.tokens.refresh_token), refresh(connected.tokens.refresh_token)]);
    const won = answers.filter((a) => a.status === 200);
    const lost = answers.filter((a) => a.status !== 200);
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    expect(lost[0].status).toBe(409);
    expect(json<{ error: string }>(lost[0]).error).toBe("temporarily_unavailable");
    // The grant lives on in the pair of the request that won.
    expect((await request(info(), { bearer: json<Tokens>(won[0]).access_token })).status).toBe(200);
    expect((await grantRow(connected.grantId)).revokedAt).toBeNull();
    await request("/api/oauth/revoke", { method: "POST", bearer: json<Tokens>(won[0]).access_token });
  });

  it("a refresh token that comes back long after it was exchanged ends the grant for everybody", async () => {
    const connected = await connect(world.members.restaurant_owner, { site: "https://kopie.example" });
    const next = json<Tokens>(await refresh(connected.tokens.refresh_token));
    expect((await request(info(), { bearer: next.access_token })).status).toBe(200);
    // The exchange was two minutes ago.
    await db
      .update(schema.oauthTokens)
      .set({ revokedAt: new Date(Date.now() - 120_000) })
      .where(eq(schema.oauthTokens.refreshToken, createHash("sha256").update(connected.tokens.refresh_token).digest("hex")));

    const mark = await auditMark();
    const replay = await refresh(connected.tokens.refresh_token);
    expect(replay.status).toBe(400);
    expect(json<{ error: string }>(replay).error).toBe("invalid_grant");

    expect(await grantRow(connected.grantId)).toMatchObject({ revokedReason: "replayed" });
    expect((await request(info(), { bearer: next.access_token })).status).toBe(401);
    expect(json<{ error: string }>(await refresh(next.refresh_token)).error).toBe("invalid_grant");
    const entries = (await auditSince(mark)).filter((e) => e.action === "oauth.revoked");
    expect(entries).toHaveLength(1);
    expect(entries[0].summary).toContain("bereits getauschtes Token");

    // Once more: nothing left to end, no second entry.
    expect((await refresh(connected.tokens.refresh_token)).status).toBe(400);
    expect((await auditSince(mark)).filter((e) => e.action === "oauth.revoked")).toHaveLength(1);
  });

  it("a grant that was not used for twelve months ends; one day less and it still works", async () => {
    const owner = await sessionOf(world.members.restaurant_owner);
    const fresh = await connect(world.members.restaurant_owner, { site: "https://winter.example" });
    const idle = await connect(world.members.restaurant_owner, { site: "https://vergessen.example" });
    const ago = (days: number) => new Date(Date.now() - days * DAY);
    await db.update(schema.oauthGrants).set({ createdAt: ago(500), lastUsedAt: ago(364) }).where(eq(schema.oauthGrants.id, fresh.grantId));
    await db.update(schema.oauthGrants).set({ createdAt: ago(500), lastUsedAt: ago(366) }).where(eq(schema.oauthGrants.id, idle.grantId));

    const mark = await auditMark();
    const kept = await refresh(fresh.tokens.refresh_token);
    expect(kept.status, kept.body).toBe(200);
    const gone = await refresh(idle.tokens.refresh_token);
    expect(gone.status).toBe(400);
    expect(json<{ error: string; error_description: string }>(gone)).toMatchObject({
      error: "invalid_grant",
      error_description: expect.stringContaining("twelve months"),
    });
    expect(await grantRow(idle.grantId)).toMatchObject({ revokedReason: "idle" });
    expect((await grantRow(fresh.grantId)).revokedAt).toBeNull();
    const entries = (await auditSince(mark)).filter((e) => e.action === "oauth.revoked");
    expect(entries).toHaveLength(1);
    expect(entries[0].summary).toBe(
      "Verbindung nach zwölf Monaten ohne Nutzung beendet: platzeo WordPress Plugin (vergessen.example)",
    );

    // Reading the list ends idle grants as well, before anybody refreshes.
    const sleeping = await connect(world.members.restaurant_owner, { site: "https://schlaf.example" });
    await db.update(schema.oauthGrants).set({ createdAt: ago(400), lastUsedAt: null }).where(eq(schema.oauthGrants.id, sleeping.grantId));
    const apps = await listed(owner);
    expect(apps.some((a) => a.id === sleeping.grantId)).toBe(false);
    expect(apps.some((a) => a.id === fresh.grantId)).toBe(true);
    expect((await request(info(), { bearer: sleeping.tokens.access_token })).status).toBe(401);
    await request("/api/oauth/revoke", { method: "POST", bearer: json<Tokens>(kept).access_token });
  });

  it("junk in the token request is a 400, never a 500", async () => {
    const nul = await request("/api/oauth/token", {
      method: "POST",
      json: { grant_type: "refresh_token", client_id: "wordpress-plugin\u0000", refresh_token: "plz_rt_x" },
    });
    expect(nul.status).toBe(400);
    expect(json<{ error: string }>(nul).error).toBe("invalid_request");
    expect((await request("/api/oauth/revoke", { form: { token: "plz_at_\u0000" } })).status).toBe(200);
  });
});
