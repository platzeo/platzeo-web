import { beforeAll, describe, expect, it } from "vitest";
import { resetDb } from "../helpers/db";
import { TEST_PORT } from "../helpers/env";
import { createBookableRestaurant } from "../helpers/fixtures";
import { request } from "../helpers/http";

// proxy.ts decides from the Host header whether a request belongs to the
// main site or to a restaurant. The server is bound to `localhost`, so any
// Host header can be sent to it, production names included: rewrites stay
// internal and redirects are returned, not followed.
describe("host routing in proxy.ts", () => {
  let slug: string;

  beforeAll(async () => {
    await resetDb();
    ({ slug } = (await createBookableRestaurant({ name: "Hostprobe" })).restaurant);
  });

  const get = (host: string, path: string) => request(path, { host });

  describe("local hosts", () => {
    // `localhost` used to be a root host on port 3000 only; a server on any
    // other port treated its own address as a restaurant called "localhost".
    it.each([`localhost:${TEST_PORT}`, "localhost:3000", "localhost:8080", "localhost"])(
      "%s is a root host",
      async (host) => {
        const marketing = await get(host, "/preise");
        expect(marketing.status).toBe(200);
        const admin = await get(host, "/admin/dashboard");
        expect(admin.status).toBe(307);
        expect(admin.location).toMatch(/\/login$/);
      },
    );

    it.each([`localhost:${TEST_PORT}`, "localhost:3000", "localhost"])(
      "<slug>.%s is a tenant host",
      async (host) => {
        const page = await get(`${slug}.${host}`, "/");
        expect(page.status).toBe(200);
        expect(page.body).toContain("Hostprobe");
        // Marketing paths do not exist on a tenant host.
        expect((await get(`${slug}.${host}`, "/preise")).status).toBe(404);
      },
    );

    it("names that merely contain localhost are not root hosts", async () => {
      for (const host of [`xlocalhost:${TEST_PORT}`, "localhost.example.com"]) {
        expect((await get(host, "/preise")).status, host).toBe(404);
      }
      // No host name at all: refused before anything is looked up (S2CF-01).
      expect((await get(`localhost:${TEST_PORT}x`, "/preise")).status).toBe(400);
    });
  });

  describe("production hosts", () => {
    it.each(["platzeo.de", "www.platzeo.de"])("%s serves the main site", async (host) => {
      expect((await get(host, "/preise")).status).toBe(200);
      expect((await get(host, "/")).status).toBe(200);
      const admin = await get(host, "/admin/dashboard");
      expect(admin.status).toBe(307);
    });

    it.each(["platzeo.de", "www.platzeo.de"])(
      "%s redirects restaurant paths to the subdomain and keeps the query",
      async (host) => {
        const home = await get(host, `/${slug}`);
        expect(home.status).toBe(301);
        expect(home.location).toBe(`https://${slug}.platzeo.de/`);
        const manage = await get(host, `/${slug}/manage?token=abc%20def&x=1`);
        expect(manage.status).toBe(301);
        const target = new URL(manage.location!);
        expect(target.origin + target.pathname).toBe(`https://${slug}.platzeo.de/manage`);
        expect(target.searchParams.get("token")).toBe("abc def");
        expect(target.searchParams.get("x")).toBe("1");
      },
    );

    it("root-level files are not mistaken for restaurants", async () => {
      // A segment with a dot must not become a redirect to
      // https://sitemap.xml.platzeo.de/.
      for (const path of ["/widget.js", "/robots.txt", "/sitemap.xml"]) {
        expect((await get("www.platzeo.de", path)).status, path).toBe(200);
      }
    });

    it("<slug>.platzeo.de serves the restaurant", async () => {
      const page = await get(`${slug}.platzeo.de`, "/");
      expect(page.status).toBe(200);
      expect(page.body).toContain("Hostprobe");
      expect((await get(`${slug}.platzeo.de`, "/embed")).status).toBe(200);
      expect((await get("gibt-es-nicht.platzeo.de", "/")).status).toBe(404);
      expect((await get("preise.platzeo.de", "/")).status).toBe(404);
    });

    it("API paths pass through on a tenant host", async () => {
      expect((await get(`${slug}.platzeo.de`, "/api/health")).status).toBe(200);
    });
  });

  describe("MCP host", () => {
    const DOCS = "https://www.platzeo.de/dokumentation/ki-assistent";

    it("sends a browser to the help article", async () => {
      for (const path of ["/", "/mcp"]) {
        const page = await request(path, { host: "mcp.platzeo.de", headers: { accept: "text/html" } });
        expect(page.status, path).toBe(302);
        expect(page.location, path).toBe(DOCS);
      }
      const head = await request("/", { host: "mcp.platzeo.de", method: "HEAD" });
      expect(head.status).toBe(302);
    });

    it("leaves MCP clients alone", async () => {
      const stream = await request("/", {
        host: "mcp.platzeo.de",
        headers: { accept: "application/json, text/event-stream" },
      });
      expect(stream.status).not.toBe(302);
      const post = await request("/", { host: "mcp.platzeo.de", json: { jsonrpc: "2.0", id: 1, method: "ping" } });
      expect(post.status).toBe(401);
      expect(post.headers["www-authenticate"]).toContain("resource_metadata=");
      const metadata = await request("/.well-known/oauth-protected-resource", { host: "mcp.platzeo.de" });
      expect(metadata.status).toBe(200);
      expect(metadata.json<{ resource_documentation: string }>().resource_documentation).toBe(DOCS);
    });
  });

  describe("legacy rbm.systems hosts", () => {
    it("redirect page views to platzeo.de", async () => {
      const root = await get("platzeo.rbm.systems", "/preise?x=1");
      expect(root.status).toBe(301);
      expect(root.location).toBe("https://www.platzeo.de/preise?x=1");

      const tenant = await get(`${slug}.platzeo.rbm.systems`, "/manage?token=abc");
      expect(tenant.status).toBe(301);
      expect(tenant.location).toBe(`https://${slug}.platzeo.de/manage?token=abc`);

      const upper = await get(`${slug}.PLATZEO.RBM.SYSTEMS`, "/");
      expect(upper.status).toBe(301);
    });

    it("leave API calls and writes alone", async () => {
      expect((await get("platzeo.rbm.systems", "/api/health")).status).toBe(200);
      expect((await get(`${slug}.platzeo.rbm.systems`, "/api/health")).status).toBe(200);
      const post = await request("/preise", { host: "platzeo.rbm.systems", method: "POST", json: {} });
      expect(post.status).not.toBe(301);
    });

    it("leave the OAuth host alone", async () => {
      const res = await get("oauth.platzeo.rbm.systems", "/");
      expect(res.status).not.toBe(301);
      expect(res.location ?? "").not.toContain("platzeo.de");
    });
  });
});
