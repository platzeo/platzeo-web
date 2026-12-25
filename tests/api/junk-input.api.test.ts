/**
 * Junk that used to come back as a 500 on routes anybody can call (finding
 * VG-06): a NUL byte in a name or a note, a NUL byte in a path, a
 * percent-escape that does not decode. Every one is a 400 or a 404 now, and
 * nothing is written.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr } from "@/lib/dates";
import { apiKeyRequest, login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { DEFAULT_PASSWORD, createApiKey, createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, tenantRequest } from "../helpers/http";
import { TEST_ORIGIN, WEB_DIR } from "../../scripts/test-env.mjs";

let home: OwnedRestaurant;
let key: string;
const day = addDaysStr(todayStr(), 2);

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant();
  key = await createApiKey(home.owner.user.id, home.restaurant.id);
  await db.insert(schema.events).values({
    restaurantId: home.restaurant.id,
    title: "Weinabend",
    slug: "weinabend",
    startsAt: new Date(Date.now() + 5 * 86_400_000),
    endsAt: new Date(Date.now() + 5 * 86_400_000 + 3 * 3_600_000),
    published: true,
    signupEnabled: true,
    signupCapacity: 20,
  });
});

const NUL = "\u0000";

describe("a NUL byte in a body", () => {
  it("is refused by the booking, the activity booking and the event sign-up, in every text field", async () => {
    const slug = home.restaurant.slug;
    const guest = { firstName: "Nina", lastName: "Null", email: "nina.null@platzeo-test.example", phone: "+49 30 5550000" };
    const bodies: [string, string, Record<string, unknown>][] = [];
    for (const field of ["firstName", "lastName", "notes", "occasion"]) {
      bodies.push([
        `reserve ${field}`,
        `/api/booking/${slug}/reserve`,
        { date: day, time: "12:00", partySize: 2, ...guest, notes: "", occasion: "", [field]: `Ni${NUL}na` },
      ]);
    }
    for (const field of ["firstName", "lastName", "notes"]) {
      bodies.push([
        `activity ${field}`,
        `/api/booking/${slug}/resources/book`,
        { resourceId: "00000000-0000-4000-8000-000000000000", date: day, time: "18:00", durationMinutes: 60, partySize: 2, ...guest, [field]: `x${NUL}y` },
      ]);
      bodies.push([
        `sign-up ${field}`,
        `/api/booking/${slug}/events/weinabend/signup`,
        { partySize: 2, ...guest, [field]: `x${NUL}y` },
      ]);
    }
    // Nested and as a key, too.
    bodies.push(["reserve nested", `/api/booking/${slug}/reserve`, { date: day, time: "12:00", partySize: 2, ...guest, customFields: [{ id: "f", value: `a${NUL}` }] }]);
    bodies.push(["reserve key", `/api/booking/${slug}/reserve`, { date: day, time: "12:00", partySize: 2, ...guest, [`k${NUL}`]: 1 }]);

    for (const [what, path, json] of bodies) {
      const res = await request(path, { json });
      expect(res.status, `${what}: ${res.body.slice(0, 120)}`).toBe(400);
      expect(res.json<{ code: string }>().code, what).toBe("INVALID_JSON");
    }
    expect(await db.select().from(schema.reservations)).toEqual([]);
    expect(await db.select().from(schema.eventSignups)).toEqual([]);
    expect(await db.select().from(schema.guests)).toEqual([]);

    // The same body without the byte is taken.
    const ok = await request(`/api/booking/${slug}/reserve`, { json: { date: day, time: "12:00", partySize: 2, ...guest } });
    expect(ok.status, ok.body).toBe(201);
  });
});

// S2CF-04: half of a surrogate pair is no character. The driver stored
// U+FFFD in its place and the guest got a mail addressed to "a\uFFFDb".
describe("text that is no text in a body", () => {
  const guest = { lastName: "Halb", email: "halb@platzeo-test.example", phone: "+49 30 5550001" };

  it("a lone surrogate is refused like a NUL byte, in a value, nested and as a key", async () => {
    const slug = home.restaurant.slug;
    const reserve = { date: day, time: "12:30", partySize: 2, ...guest };
    const bodies: [string, string, string][] = [
      ["reserve, high half", `/api/booking/${slug}/reserve`, JSON.stringify({ ...reserve, firstName: "a\ud800b" })],
      ["reserve, low half", `/api/booking/${slug}/reserve`, JSON.stringify({ ...reserve, firstName: "a\udc00b" })],
      ["reserve, halves the wrong way round", `/api/booking/${slug}/reserve`, JSON.stringify({ ...reserve, firstName: "a\ude00\ud83db" })],
      ["reserve, upper-case escape", `/api/booking/${slug}/reserve`, `{"date":"${day}","time":"12:30","partySize":2,"firstName":"a\\uD800b","lastName":"Halb","email":"halb@platzeo-test.example","phone":"+49 30 5550001"}`],
      ["reserve, nested", `/api/booking/${slug}/reserve`, JSON.stringify({ ...reserve, firstName: "Hanna", customFields: [{ id: "f", value: "x\ud800" }] })],
      ["reserve, key", `/api/booking/${slug}/reserve`, JSON.stringify({ ...reserve, firstName: "Hanna", ["k\ud800"]: 1 })],
      ["sign-up", `/api/booking/${slug}/events/weinabend/signup`, JSON.stringify({ partySize: 2, ...guest, firstName: "a\ud800b" })],
      ["activity", `/api/booking/${slug}/resources/book`, JSON.stringify({ resourceId: "00000000-0000-4000-8000-000000000000", date: day, time: "18:00", durationMinutes: 60, partySize: 2, ...guest, firstName: "a\ud800b" })],
    ];
    for (const [what, path, body] of bodies) {
      // The escape is what travels: JSON.stringify writes a lone half so.
      expect(body, what).toMatch(/\\u[dD][89a-fA-F]/);
      const res = await request(path, { method: "POST", body, headers: { "content-type": "application/json" } });
      expect(res.status, `${what}: ${res.body.slice(0, 120)}`).toBe(400);
      expect(res.json<{ code: string }>().code, what).toBe("INVALID_JSON");
    }
    expect((await db.select().from(schema.guests)).filter((g) => g.lastName === "Halb")).toEqual([]);
    expect(await db.select().from(schema.eventSignups)).toEqual([]);
  });

  it("bytes that are not UTF-8 are refused, with or without a login", async () => {
    const slug = home.restaurant.slug;
    const head = Buffer.from(`{"date":"${day}","time":"12:30","partySize":2,"lastName":"Halb","email":"halb@platzeo-test.example","phone":"+49 30 5550001","firstName":"a`);
    // A surrogate half as bytes (CESU-8), a byte that starts nothing, a cut sequence.
    for (const junk of [[0xed, 0xa0, 0x80], [0xff], [0xc3]]) {
      const body = Buffer.concat([head, Buffer.from(junk), Buffer.from('b"}')]);
      const res = await request(`/api/booking/${slug}/reserve`, { method: "POST", body, headers: { "content-type": "application/json" } });
      expect(res.status, `${junk}: ${res.body.slice(0, 120)}`).toBe(400);
      expect(res.json<{ code: string }>().code).toBe("INVALID_JSON");
    }
    const ownerJar = await login(home.owner.email, DEFAULT_PASSWORD);
    const tag = await request("/api/admin/tags", { method: "POST", jar: ownerJar, body: '{"name":"a\\ud800b"}', headers: { "content-type": "application/json" } });
    expect([tag.status, tag.json<{ code: string }>().code]).toEqual([400, "INVALID_JSON"]);
    expect((await db.select().from(schema.guests)).filter((g) => g.lastName === "Halb")).toEqual([]);
  });

  it("an emoji is taken, as a character and as a pair of escapes", async () => {
    const slug = home.restaurant.slug;
    const literal = await request(`/api/booking/${slug}/reserve`, {
      json: { date: addDaysStr(day, 1), time: "13:00", partySize: 2, firstName: "Emil \u{1F600}", lastName: "Ganz", email: "emil.ganz@platzeo-test.example", phone: "+49 30 5550002" },
    });
    expect(literal.status, literal.body).toBe(201);
    const escaped = await request(`/api/booking/${slug}/reserve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: `{"date":"${addDaysStr(day, 2)}","time":"13:30","partySize":2,"firstName":"Emma \\ud83d\\ude00","lastName":"Ganz","email":"emma.ganz@platzeo-test.example","phone":"+49 30 5550003","notes":"Pfad C:\\\\ud800 als Text"}`,
    });
    expect(escaped.status, escaped.body).toBe(201);
    const stored = (await db.select().from(schema.guests)).filter((g) => g.lastName === "Ganz").map((g) => g.firstName).sort();
    expect(stored).toEqual(["Emil \u{1F600}", "Emma \u{1F600}"]);
  });
});

// S2CI-2 and the rest of S2CF-04: a route's `request.json()` parses a body
// whatever its Content-Type says. The same junk sent as a form, as text or
// without a type was stored as U+FFFD, or answered 500 from the database.
describe("junk in a body that is not declared as JSON", () => {
  const TYPES: [string, Record<string, string>][] = [
    ["form", { "content-type": "application/x-www-form-urlencoded" }],
    ["text/plain", { "content-type": "text/plain;charset=UTF-8" }],
    ["no type", {}],
    ["multipart that is none", { "content-type": "multipart/form-data; boundary=x" }],
    ["octet-stream", { "content-type": "application/octet-stream" }],
  ];

  it("is refused like the same body declared as JSON, on public and on admin routes", async () => {
    const slug = home.restaurant.slug;
    const ownerJar = await login(home.owner.email, DEFAULT_PASSWORD);
    const guest = `"lastName":"Getarnt","email":"getarnt@platzeo-test.example","phone":"+49 30 5550009"`;
    // One body with a lone surrogate and one with a NUL escape per route.
    const routes: [string, string, string, (junk: string) => string, boolean][] = [
      ["reserve", "POST", `/api/booking/${slug}/reserve`, (j) => `{"date":"${day}","time":"12:30","partySize":2,"firstName":"a${j}b",${guest}}`, false],
      ["sign-up", "POST", `/api/booking/${slug}/events/weinabend/signup`, (j) => `{"partySize":2,"firstName":"a${j}b",${guest}}`, false],
      ["activity", "POST", `/api/booking/${slug}/resources/book`, (j) => `{"resourceId":"00000000-0000-4000-8000-000000000000","date":"${day}","time":"18:00","durationMinutes":60,"partySize":2,"firstName":"a${j}b",${guest}}`, false],
      ["tags", "POST", "/api/admin/tags", (j) => `{"name":"a${j}b"}`, true],
      ["roles", "POST", "/api/admin/roles", (j) => `{"name":"a${j}b","permissions":["reservations.read"]}`, true],
      ["restaurant", "PUT", "/api/admin/restaurant", (j) => `{"description":"a${j}b"}`, true],
      ["oauth token", "POST", "/api/oauth/token", (j) => `{"grant_type":"refresh_token","client_id":"wordpress-plugin","refresh_token":"plz_rt_${j}"}`, false],
    ];
    const wrong: string[] = [];
    for (const [what, method, path, body, admin] of routes) {
      for (const [junkName, junk] of [["surrogate", "\\ud800"], ["NUL", "\\u0000"]]) {
        for (const [typeName, headers] of TYPES) {
          // The token endpoint reads a form as a form: such a body is one
          // odd field name to it and it refuses in its own words (below).
          if (path.startsWith("/api/oauth/") && typeName === "form") continue;
          const res = await request(path, { method, body: body(junk), headers, jar: admin ? ownerJar : undefined });
          const answer = res.status === 400 ? (JSON.parse(res.body) as { code?: string; error?: string }) : {};
          const refused = path.startsWith("/api/oauth/") ? answer.error === "invalid_request" : answer.code === "INVALID_JSON";
          if (!refused) wrong.push(`${what}, ${junkName}, ${typeName} -> ${res.status} ${res.body.slice(0, 80)}`);
        }
      }
    }
    // Bytes that are not UTF-8, as a form.
    const raw = Buffer.concat([Buffer.from(`{"date":"${day}","time":"12:30","partySize":2,${guest},"firstName":"a`), Buffer.from([0xff]), Buffer.from('b"}')]);
    const bytes = await request(`/api/booking/${slug}/reserve`, { method: "POST", body: raw, headers: TYPES[0][1] });
    if (bytes.status !== 400) wrong.push(`reserve, byte FF, form -> ${bytes.status}`);
    expect(wrong).toEqual([]);

    expect((await db.select().from(schema.guests)).filter((g) => g.lastName === "Getarnt")).toEqual([]);
    expect((await db.select().from(schema.customRoles)).filter((r) => r.name.startsWith("a"))).toEqual([]);
    const [restaurant] = await db.select({ description: schema.restaurants.description }).from(schema.restaurants);
    expect(restaurant.description ?? "").not.toContain("�");
  });

  it("leaves a real form, a real upload and a clean body of any type alone", async () => {
    const slug = home.restaurant.slug;
    const ownerJar = await login(home.owner.email, DEFAULT_PASSWORD);
    // A clean JSON body sent as text is taken as before.
    const clean = await request(`/api/booking/${slug}/reserve`, {
      method: "POST",
      headers: { "content-type": "text/plain;charset=UTF-8" },
      body: JSON.stringify({ date: addDaysStr(day, 3), time: "12:00", partySize: 2, firstName: "Klara", lastName: "Klartext", email: "klara.klartext@platzeo-test.example", phone: "+49 30 5550010" }),
    });
    expect(clean.status, clean.body).toBe(201);
    // A multipart body is binary and is the upload route's to judge.
    const boundary = "----platzeotest";
    const upload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="x.png"\r\nContent-Type: image/png\r\n\r\n`),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00, 0xed, 0xa0, 0x80]),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const uploaded = await request("/api/admin/upload", {
      method: "POST",
      jar: ownerJar,
      body: upload,
      headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    });
    expect(uploaded.body).not.toContain("INVALID_JSON");
    expect(uploaded.status).toBeLessThan(500);
    // The token endpoint reads a form as a form and answers in its own words.
    const token = await request("/api/oauth/token", { form: { grant_type: "refresh_token", client_id: "wordpress-plugin", refresh_token: "plz_rt_nichts" } });
    expect(token.status).toBe(400);
    expect(token.json<{ error: string }>().error).toBe("invalid_grant");
    // JSON sent to it as a form is no JSON to it: nothing is looked up.
    const odd = await request("/api/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: '{"grant_type":"refresh_token","client_id":"wordpress-plugin","refresh_token":"plz_rt_\\u0000"}',
    });
    expect([odd.status, odd.json<{ error: string }>().error]).toEqual([400, "unsupported_grant_type"]);
  });
});

// S2CF-01: `a%00b.localhost` was taken for the restaurant "a<NUL>b": 404,
// but only after a query the database refused, with a stack in the log.
describe("a Host header that is no host name", () => {
  it("is a 400 before anything is looked up, for pages and for the API", async () => {
    const port = new URL(TEST_ORIGIN).port;
    for (const host of [`a%00b.localhost:${port}`, `a%2Fb.localhost:${port}`, `a b.localhost:${port}`, `a"<b.localhost:${port}`]) {
      for (const path of ["/", "/manage?token=x", "/embed"]) {
        const page = await request(path, { host });
        expect(page.status, `${host} ${path}`).toBe(400);
        expect(page.body).toBe("Bad Request");
      }
      const api = await request("/api/booking/x", { host });
      expect(api.status, host).toBe(400);
      expect(api.json<{ code: string }>().code).toBe("INVALID_PATH");
    }
    // A restaurant's host, an unknown restaurant's host and the root host answer as before.
    expect((await tenantRequest(home.restaurant.slug, "/")).status).toBe(200);
    expect((await request("/", { host: `gibt-es-nicht.localhost:${port}` })).status).toBe(404);
    expect((await request("/api/booking/" + home.restaurant.slug)).status).toBe(200);
  });
});

describe("a path that cannot be one", () => {
  it("is a 400 or a 404 on every public route, never a 500", async () => {
    const paths = [
      "/%E0%A4%A",
      "/a%00b",
      "/dokumentation/%E0%A4%A",
      "/dokumentation/a%00b",
      "/api/booking/a%00b",
      "/api/booking/a%00b/slots?date=2026-10-09&partySize=2",
      "/api/booking/a%00b/events",
      "/api/booking/a%00b/resources",
      "/api/booking/a%00b/availability?month=2026-10&partySize=2",
      "/api/booking/a%00b/manage?token=x",
      "/api/booking/a%00b/verify?token=x",
      "/api/booking/%E0%A4%A",
      `/api/booking/${home.restaurant.slug}/events/%00/signup`,
      "/api/a%00b/loyalty/program",
      "/api/a%00b/loyalty/cards/abc/apple.pkpass",
      "/api/a%00b/loyalty/cards/abc/google-save",
      "/api/v1/restaurant/a%00b/info",
      "/api/v1/restaurant/%E0%A4%A/availability",
      "/api/oauth/fonts/a%00b",
      "/my/a%00b",
    ];
    for (const path of paths) {
      for (const method of ["GET", "POST"] as const) {
        const res = await apiKeyRequest(key, path, method === "POST" ? { method, json: {} } : {});
        expect(res.status, `${method} ${path}`).toBeGreaterThanOrEqual(400);
        expect(res.status, `${method} ${path}`).toBeLessThan(500);
      }
    }
    // On a restaurant's own host as well.
    for (const path of ["/%E0%A4%A", "/a%00b", "/manage%00", "/api/booking/a%00b"]) {
      const res = await tenantRequest(home.restaurant.slug, path);
      expect([400, 404], `tenant ${path} -> ${res.status}`).toContain(res.status);
    }
  });

  it("a NUL byte in what an OAuth client sends is a 400", async () => {
    for (const json of [
      { grant_type: "refresh_token", client_id: `wordpress-plugin${NUL}`, refresh_token: "plz_rt_x" },
      { grant_type: "refresh_token", client_id: "wordpress-plugin", refresh_token: `plz_rt_${NUL}` },
      { grant_type: "authorization_code", client_id: "wordpress-plugin", code: `c${NUL}`, code_verifier: "v".repeat(43), redirect_uri: "https://x.example/cb" },
    ]) {
      const res = await request("/api/oauth/token", { method: "POST", json });
      expect(res.status, JSON.stringify(json)).toBe(400);
    }
  });
});

/**
 * Every route below app/api that takes a write, found on disk so that a new
 * route is part of the sweep the day it is added: `[slug]` becomes the
 * restaurant, every other parameter an id nobody has.
 */
function writeRoutes(slug: string): { method: string; path: string }[] {
  const out: { method: string; path: string }[] = [];
  const walk = (dir: string, url: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const name = entry.name;
        const segment = name === "[slug]"
          ? slug
          : name.startsWith("[...")
            ? "x"
            : name.startsWith("[")
              ? "00000000-0000-4000-8000-000000000000"
              : name;
        walk(join(dir, name), `${url}/${segment}`);
      } else if (entry.name === "route.ts") {
        const source = readFileSync(join(dir, entry.name), "utf8");
        for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
          if (new RegExp(`export\\s+(?:async\\s+function|const)\\s+${method}\\b`).test(source)) out.push({ method, path: url });
        }
      }
    }
  };
  walk(join(WEB_DIR, "app", "api"), "/api");
  return out;
}

describe("a NUL character in a JSON body, on every route (VG-06)", () => {
  it("is a 400 before any route reads it, with or without a login", async () => {
    const routes = writeRoutes(home.restaurant.slug);
    const ownerJar = await login(home.owner.email, DEFAULT_PASSWORD);
    const guestsBefore = (await db.select().from(schema.guests)).length;
    expect(routes.length).toBeGreaterThan(150);
    const json = { name: `a${NUL}b`, firstName: "Nina", email: "nina.null@platzeo-test.example", nested: { note: [`x${NUL}`] } };
    const wrong: string[] = [];
    for (const { method, path } of routes) {
      // The payment provider's events are judged by their signature first.
      if (path === "/api/billing/webhook" || path === "/api/payments/webhook") continue;
      for (const jar of [undefined, ownerJar]) {
        const res = await request(path, { method, json, jar });
        const answer = res.status === 400 ? (JSON.parse(res.body) as { code?: string; error?: string }) : {};
        // The OAuth endpoints refuse in the words of RFC 6749.
        const refused = path.startsWith("/api/oauth/") ? answer.error === "invalid_request" : answer.code === "INVALID_JSON";
        if (!refused) wrong.push(`${method} ${path}${jar ? " (owner)" : ""} -> ${res.status} ${res.body.slice(0, 80)}`);
      }
    }
    expect(wrong).toEqual([]);
    expect((await db.select().from(schema.guests)).length).toBe(guestsBefore);

    const signed = await request("/api/billing/webhook", { json });
    // 400 without a signature, 503 where no payment provider is configured
    // (the test server): the route's own answer, not the proxy's.
    expect(signed.body).not.toContain("INVALID_JSON");
    expect([400, 503]).toContain(signed.status);
  });

  it("takes the six characters of the escape when they are text", async () => {
    // A backslash followed by "u0000" is text a guest may type, not a NUL.
    const res = await request(`/api/booking/${home.restaurant.slug}/reserve`, {
      json: { date: day, time: "12:30", partySize: 2, firstName: "Nora", lastName: "Null", email: "nora.null@platzeo-test.example", phone: "+49 30 5550001", notes: "Pfad C:\\u0000 und \\\\u0000" },
    });
    expect(res.status, res.body).toBe(201);
    const rows = await db.select({ notes: schema.reservations.notes }).from(schema.reservations);
    expect(rows.map((row) => row.notes)).toContain("Pfad C:\\u0000 und \\\\u0000");
  });
});

describe("folders of files (VG-06, V2M-3)", () => {
  it("answer a NUL byte or a broken escape in the path with 400, on both kinds of host", async () => {
    const paths = [
      "/uploads/%E0%A4%A",
      "/uploads/x/%E0%A4%A",
      "/uploads/%zz",
      "/uploads/x/a%",
      "/uploads/%00",
      "/uploads/x/%00.webp",
      "/logos/%E0%A4%A",
      "/photos/%zz",
      "/fonts/%00.woff2",
      "/_next/static/%E0%A4%A",
      "/_next/static/chunks/a%00.js",
      "/favicon.ico/%E0%A4%A",
    ];
    for (const path of paths) {
      for (const method of ["GET", "POST"]) {
        const root = await request(path, { method });
        expect(root.status, `${method} ${path}`).toBe(400);
        const tenant = await tenantRequest(home.restaurant.slug, path, { method });
        expect(tenant.status, `tenant ${method} ${path}`).toBe(400);
      }
    }
  });

  it("serve a file to GET and HEAD and answer every other method with 405", async () => {
    const files = ["/widget.js", "/logos/platzeo-header.svg", "/favicon.ico", "/platzeo-reservations.zip", "/fonts/inter-latin.woff2"];
    for (const path of files) {
      for (const method of ["GET", "HEAD"]) {
        const res = await request(path, { method });
        expect(res.status, `${method} ${path}`).toBe(200);
        expect(res.setCookies, `${method} ${path}`).toEqual([]);
      }
      for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
        const res = await request(path, { method });
        expect(res.status, `${method} ${path}`).toBe(405);
        expect(res.headers.allow, `${method} ${path}`).toBe("GET, HEAD, OPTIONS");
      }
      const options = await request(path, { method: "OPTIONS" });
      expect(options.status, `OPTIONS ${path}`).toBe(204);
      expect(options.headers.allow).toBe("GET, HEAD, OPTIONS");
    }
    // Files that do not exist, a file below a restaurant's host, generated files.
    for (const path of ["/_next/static/chunks/nope.js", "/photos/nope.jpg", "/uploads/x/logo.webp", "/robots.txt", "/sitemap.xml"]) {
      const res = await request(path, { method: "POST" });
      expect(res.status, `POST ${path}`).toBe(405);
    }
    const tenant = await tenantRequest(home.restaurant.slug, "/widget.js", { method: "POST" });
    expect(tenant.status).toBe(405);
  });

  it("answer a dotfile below /uploads with 404, not with the file or a 500 (S2GU-06)", async () => {
    for (const path of ["/uploads/.gitkeep", "/uploads/%2Egitkeep", "/uploads/x/.env", "/uploads/.hidden/logo.webp"]) {
      for (const method of ["GET", "HEAD"]) {
        const root = await request(path, { method });
        expect(root.status, `${method} ${path}`).toBe(404);
        const tenant = await tenantRequest(home.restaurant.slug, path, { method });
        expect(tenant.status, `tenant ${method} ${path}`).toBe(404);
      }
    }
  });
});
