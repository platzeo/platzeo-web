import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { WEB_DIR, testServerEnv } from "../../scripts/test-env.mjs";
import { TEST_DATABASE_URL, TEST_HOST, TEST_ORIGIN, uniqueEmail, uniqueSlug } from "../helpers/env";
import { CookieJar } from "../helpers/http";
import { extractLinks, toTestUrl } from "../helpers/mailpit";
import { apiRoutes, routeCalls } from "../helpers/routes";

// The parts of the test tooling that are pure. Whatever needs the server or
// the database is covered in tests/api/helpers.api.test.ts.

describe("environment of the test server", () => {
  const env: Record<string, string | undefined> = testServerEnv();

  it("points at the test database and at Mailpit", () => {
    expect(env.DATABASE_URL).toBe(TEST_DATABASE_URL);
    expect(env.DATABASE_URL).toMatch(/@127\.0\.0\.1:54329\/platzeo_test(_[1-9])?$/);
    expect(env.SMTP_HOST).toBe("127.0.0.1");
    expect(env.SMTP_PORT).toBe("1025");
    expect(env.AUTH_URL).toBe(TEST_ORIGIN);
  });

  it("has no Stripe, Apple or Google credentials", () => {
    for (const [key, value] of Object.entries(env)) {
      if (/^(STRIPE(?!_CONNECT)|APPLE|GOOGLE_WALLET)_/.test(key)) expect(value, key).toBe("");
    }
    // Guest payments go to the stand-in on this machine.
    expect(env.STRIPE_CONNECT_SECRET_KEY).toBe("sk_test_fake");
    expect(env.STRIPE_CONNECT_API_URL).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(env.STRIPE_SECRET_KEY).toBe("");
    expect(env.STRIPE_WEBHOOK_SECRET).toBe("");
  });

  it("overrides every variable that an .env file defines", () => {
    // Names only; the values of these files are never read.
    for (const file of [".env", ".env.local", ".env.production"]) {
      let content: string;
      try {
        content = readFileSync(join(WEB_DIR, file), "utf8");
      } catch {
        continue;
      }
      for (const line of content.split(/\r?\n/)) {
        const key = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)?.[1];
        if (key) expect(env[key], `${file}: ${key}`).toBeTypeOf("string");
      }
    }
  });

  it("leaves NODE_ENV to next", () => {
    expect(env.NODE_ENV).toBeUndefined();
  });
});

describe("unique names", () => {
  it("are valid slugs and addresses and do not repeat", () => {
    const slugs = Array.from({ length: 200 }, () => uniqueSlug("bistro"));
    expect(new Set(slugs).size).toBe(200);
    for (const slug of slugs) expect(slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    expect(uniqueEmail("gast")).toMatch(/^gast-[a-z0-9]+@platzeo-test(-\d+)?\.example$/);
  });
});

describe("CookieJar", () => {
  it("stores cookies regardless of Domain and Secure", () => {
    const jar = new CookieJar();
    jar.store([
      "__Secure-authjs.session-token=abc.def; Path=/; Domain=.platzeo.de; HttpOnly; Secure; SameSite=Lax",
      "authjs.csrf-token=tok%7Chash; Path=/; HttpOnly",
    ]);
    expect(jar.get("__Secure-authjs.session-token")).toBe("abc.def");
    expect(jar.find(/session-token$/)?.value).toBe("abc.def");
    expect(jar.header()).toBe("__Secure-authjs.session-token=abc.def; authjs.csrf-token=tok%7Chash");
  });

  it("keeps values that contain an equals sign", () => {
    const jar = new CookieJar();
    jar.store(["token=a=b==; Path=/"]);
    expect(jar.get("token")).toBe("a=b==");
  });

  it("drops cookies the server deletes", () => {
    const jar = new CookieJar();
    jar.store(["a=1; Path=/", "b=2; Path=/", "c=3; Path=/"]);
    jar.store([
      "a=; Path=/; Max-Age=0",
      "b=gone; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    ]);
    expect(jar.names()).toEqual(["c"]);
  });
});

describe("mail links", () => {
  it("extractLinks returns every href, with entities decoded", () => {
    const html = `<a href="https://x.platzeo.de/manage?token=a&amp;lang=de">x</a> <a href='/relativ'>y</a><img src="z.png">`;
    expect(extractLinks(html)).toEqual(["https://x.platzeo.de/manage?token=a&lang=de", "/relativ"]);
  });

  it("toTestUrl maps production hosts onto the test server", () => {
    expect(toTestUrl("https://bistro.platzeo.de/manage?token=abc")).toBe(`http://bistro.${TEST_HOST}/manage?token=abc`);
    expect(toTestUrl("https://www.platzeo.de/invite?token=abc")).toBe(`${TEST_ORIGIN}/invite?token=abc`);
    expect(toTestUrl("https://platzeo.de/my/magic/abc")).toBe(`${TEST_ORIGIN}/my/magic/abc`);
  });

  it("toTestUrl keeps links that already point at the test server", () => {
    expect(toTestUrl(`${TEST_ORIGIN}/bistro/manage?token=abc`)).toBe(`${TEST_ORIGIN}/bistro/manage?token=abc`);
    expect(toTestUrl(`http://bistro.${TEST_HOST}/verify?token=abc`)).toBe(`http://bistro.${TEST_HOST}/verify?token=abc`);
  });

  it("toTestUrl does not touch other hosts", () => {
    expect(toTestUrl("https://example.com/x")).toBe("https://example.com/x");
    expect(toTestUrl("http://localhost:3000/invite?token=abc")).toBe("http://localhost:3000/invite?token=abc");
  });
});

describe("route discovery", () => {
  const admin = apiRoutes("app/api/admin");

  it("finds route files with their methods", () => {
    const tables = admin.find((r) => r.pattern === "/api/admin/tables/[id]");
    expect(tables).toBeDefined();
    expect(tables!.methods.length).toBeGreaterThan(0);
    expect(admin.every((r) => r.pattern.startsWith("/api/admin/"))).toBe(true);
  });

  it("fills dynamic segments with a UUID", () => {
    for (const route of admin) expect(route.path, route.pattern).not.toMatch(/[[\]]/);
    const calls = routeCalls(admin);
    expect(calls.length).toBeGreaterThanOrEqual(admin.length);
    expect(calls[0].label).toMatch(/^(GET|POST|PUT|PATCH|DELETE) \/api\/admin\//);
  });
});
