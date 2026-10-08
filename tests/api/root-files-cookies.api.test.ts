import { describe, expect, it } from "vitest";
import { TEST_PORT } from "../helpers/env";
import { request } from "../helpers/http";

// A file at the root of the site is fetched by other websites (widget.js)
// and by crawlers. proxy.ts used to pass it through the login wrapper, which
// set the CSRF and callback cookies on every answer (V2G-101).
describe("files at the root of the site set no cookie", () => {
  const hosts = [`localhost:${TEST_PORT}`, "platzeo.de", "www.platzeo.de"];

  it.each(["/widget.js", "/robots.txt", "/sitemap.xml"])("%s", async (path) => {
    for (const host of hosts) {
      const res = await request(path, { host });
      expect(res.status, `${host}${path}`).toBe(200);
      expect(res.setCookies, `${host}${path}`).toEqual([]);
    }
  });

  it("a file that does not exist answers 404 without a cookie", async () => {
    const res = await request("/no-such-file.txt", { host: `localhost:${TEST_PORT}` });
    expect(res.status).toBe(404);
    expect(res.setCookies).toEqual([]);
  });

  it("pages still go through the login check", async () => {
    const admin = await request("/admin/dashboard", { host: `localhost:${TEST_PORT}` });
    expect(admin.status).toBe(307);
    expect(admin.location).toMatch(/\/login$/);
  });
});
