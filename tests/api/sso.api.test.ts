/**
 * Single sign-on with a Platzeo account (OpenID Connect at /api/sso), the
 * way the helpdesk (Zammad) uses it: discovery, the code with PKCE, the ID
 * token checked against the published key, userinfo, and the cases where no
 * sign-in may happen.
 */
import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db, resetDb, schema } from "../helpers/db";
import { login } from "../helpers/auth";
import { CookieJar, request, type TestResponse } from "../helpers/http";
import { createUser, type TestUser } from "../helpers/fixtures";
import { TEST_ORIGIN } from "../helpers/env";

const ISSUER = `${TEST_ORIGIN}/api/sso`;
const CLIENT = "zammad";
const REDIRECT = "https://support.platzeo.de/auth/openid_connect/callback";

let person: TestUser;
let unverified: TestUser;

beforeAll(async () => {
  await resetDb();
  person = await createUser({ firstName: "Lena", lastName: "Kraus" });
  unverified = await createUser();
  await db.update(schema.users).set({ emailVerifiedAt: null }).where(eq(schema.users.id, unverified.user.id));
});

type Started = { verifier: string; nonce: string; state: string; res: TestResponse };

async function authorize(jar: CookieJar | undefined, overrides: Record<string, string> = {}): Promise<Started> {
  const verifier = randomBytes(48).toString("base64url");
  const nonce = randomBytes(12).toString("base64url");
  const state = randomBytes(8).toString("base64url");
  const params = {
    response_type: "code",
    client_id: CLIENT,
    redirect_uri: REDIRECT,
    scope: "openid email profile",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    nonce,
    state,
    ...overrides,
  };
  const res = await request(`/api/sso/authorize?${new URLSearchParams(params)}`, { jar });
  return { verifier, nonce, state, res };
}

function codeFrom(res: TestResponse, state: string): string {
  expect(res.status, res.body).toBe(302);
  const target = new URL(res.location!);
  expect(`${target.origin}${target.pathname}`).toBe(REDIRECT);
  expect(target.searchParams.get("state")).toBe(state);
  const code = target.searchParams.get("code");
  expect(code).toBeTruthy();
  return code!;
}

function exchange(code: string, verifier: string, extra: Record<string, string> = {}) {
  return request("/api/sso/token", {
    method: "POST",
    form: { grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: CLIENT, code_verifier: verifier, ...extra },
  });
}

function decode(part: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
}

describe("discovery", () => {
  it("names this server as issuer and the endpoints under it", async () => {
    const res = await request("/api/sso/.well-known/openid-configuration");
    expect(res.status).toBe(200);
    const doc = res.json<Record<string, unknown>>();
    expect(doc.issuer).toBe(ISSUER);
    expect(doc.token_endpoint).toBe(`${ISSUER}/token`);
    expect(doc.jwks_uri).toBe(`${ISSUER}/jwks`);
    expect(doc.code_challenge_methods_supported).toEqual(["S256"]);
  });
});

describe("sign-in", () => {
  it("sends someone who is not signed in to the login and back", async () => {
    const { res } = await authorize(undefined);
    expect(res.status).toBe(302);
    const target = new URL(res.location!);
    expect(target.pathname).toBe("/login");
    expect(target.searchParams.get("callbackUrl")).toMatch(/^\/api\/sso\/authorize\?/);
  });

  it("gives a signed-in person an ID token the published key verifies", async () => {
    const jar = await login(person.email, person.password);
    const started = await authorize(jar);
    const res = await exchange(codeFrom(started.res, started.state), started.verifier);
    expect(res.status, res.body).toBe(200);
    expect(res.headers["cache-control"]).toContain("no-store");
    const tokens = res.json<{ id_token: string; access_token: string; token_type: string }>();
    expect(tokens.token_type).toBe("Bearer");

    const [head, body, signature] = tokens.id_token.split(".");
    const jwks = (await request("/api/sso/jwks")).json<{ keys: (Record<string, string> & { kid: string })[] }>();
    const header = decode(head);
    const jwk = jwks.keys.find((k) => k.kid === header.kid);
    expect(jwk, "the key the token names is published").toBeTruthy();
    const ok = verify(
      "RSA-SHA256",
      Buffer.from(`${head}.${body}`),
      createPublicKey({ key: jwk!, format: "jwk" }),
      Buffer.from(signature, "base64url"),
    );
    expect(ok).toBe(true);

    const claims = decode(body);
    expect(claims).toMatchObject({
      iss: ISSUER,
      aud: CLIENT,
      sub: person.user.id,
      nonce: started.nonce,
      email: person.email,
      email_verified: true,
      given_name: "Lena",
      family_name: "Kraus",
    });
    expect(Number(claims.exp)).toBeGreaterThan(Date.now() / 1000);

    const info = await request("/api/sso/userinfo", { headers: { Authorization: `Bearer ${tokens.access_token}` } });
    expect(info.status).toBe(200);
    expect(info.json()).toMatchObject({ sub: person.user.id, email: person.email });
  });

  it("refuses a code with the wrong PKCE verifier", async () => {
    const jar = await login(person.email, person.password);
    const started = await authorize(jar);
    const res = await exchange(codeFrom(started.res, started.state), randomBytes(48).toString("base64url"));
    expect(res.status).toBe(400);
    expect(res.json<{ error: string }>().error).toBe("invalid_grant");
  });

  it("refuses a code that was changed", async () => {
    const jar = await login(person.email, person.password);
    const started = await authorize(jar);
    const code = codeFrom(started.res, started.state);
    const [body, mac] = code.split(".");
    const forged = decode(body);
    forged.sub = unverified.user.id;
    const res = await exchange(`${Buffer.from(JSON.stringify(forged)).toString("base64url")}.${mac}`, started.verifier);
    expect(res.status).toBe(400);
    expect(res.json<{ error: string }>().error).toBe("invalid_grant");
  });

  it("refuses a code sent with another redirect URI", async () => {
    const jar = await login(person.email, person.password);
    const started = await authorize(jar);
    const res = await exchange(codeFrom(started.res, started.state), started.verifier, {
      redirect_uri: "https://evil.example/callback",
    });
    expect(res.status).toBe(400);
  });

  it("never sends anything to a redirect URI the client does not have", async () => {
    const jar = await login(person.email, person.password);
    const { res } = await authorize(jar, { redirect_uri: "https://evil.example/callback" });
    expect(res.status).toBe(400);
    expect(res.location).toBeNull();
  });

  it("requires PKCE", async () => {
    const jar = await login(person.email, person.password);
    const { res } = await authorize(jar, { code_challenge: "", code_challenge_method: "" });
    expect(res.status).toBe(302);
    expect(new URL(res.location!).searchParams.get("error")).toBe("invalid_request");
  });

  it("does not sign in a person whose address is not confirmed", async () => {
    const jar = await login(unverified.email, unverified.password);
    const { res } = await authorize(jar);
    expect(res.status).toBe(403);
    expect(res.location).toBeNull();
    expect(res.body).toContain("E-Mail-Adresse");
  });

  it("refuses userinfo without a valid token", async () => {
    const res = await request("/api/sso/userinfo", { headers: { Authorization: "Bearer plz_sso_nonsense.x" } });
    expect(res.status).toBe(401);
  });
});
