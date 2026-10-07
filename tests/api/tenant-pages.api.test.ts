import { beforeAll, describe, expect, it } from "vitest";
import { resetDb } from "../helpers/db";
import { createBookableRestaurant, createRestaurant, type Restaurant } from "../helpers/fixtures";
import { request, tenantRequest } from "../helpers/http";

// Regression: tenant pages used to fetch their own API over HTTP with the
// request's Host header and answered 500 behind the proxy rewrite. They now
// read the database directly (commit 1e610ee).
const TENANT_PAGES = ["/", "/embed", "/manage?token=x", "/verify?token=x"];

describe("pages on a restaurant's own host", () => {
  let restaurant: Restaurant;

  beforeAll(async () => {
    await resetDb();
    ({ restaurant } = await createBookableRestaurant({ name: "Gasthaus Zur Linde" }));
  });

  it.each(TENANT_PAGES)("%s answers 200 for an existing restaurant", async (path) => {
    const res = await tenantRequest(restaurant.slug, path);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
  });

  it("the booking page and the embed show the restaurant", async () => {
    for (const path of ["/", "/embed"]) {
      const res = await tenantRequest(restaurant.slug, path);
      expect(res.body, path).toContain("Gasthaus Zur Linde");
    }
  });

  it.each(TENANT_PAGES)("%s answers 404 for an unknown slug", async (path) => {
    const res = await tenantRequest("gibt-es-nicht", path);
    expect(res.status).toBe(404);
  });

  it.each(TENANT_PAGES)("%s answers 404 for the reserved slug preise", async (path) => {
    const res = await tenantRequest("preise", path);
    expect(res.status).toBe(404);
  });

  it.each(["admin", "api", "login"])(
    "the reserved slug %s never shows a marketing or admin page",
    async (slug) => {
      const res = await tenantRequest(slug, "/");
      expect(res.status).toBe(404);
    },
  );

  it("a reserved slug stays 404 even when a restaurant row has it", async () => {
    await createRestaurant({ slug: "features", name: "Sollte nie sichtbar sein" });
    const res = await tenantRequest("features", "/");
    expect(res.status).toBe(404);
    expect(res.body).not.toContain("Sollte nie sichtbar sein");
  });

  it("paths that are not restaurant pages answer 404 on a tenant host", async () => {
    for (const path of ["/admin/dashboard", "/login", "/preise", "/platform", "/foo"]) {
      const res = await tenantRequest(restaurant.slug, path);
      expect(res.status, path).toBe(404);
    }
  });

  it("the same pages work under /<slug>/… on the root host", async () => {
    for (const path of TENANT_PAGES) {
      const res = await request(`/${restaurant.slug}${path === "/" ? "" : path}`);
      expect(res.status, path).toBe(200);
    }
    expect((await request("/gibt-es-nicht")).status).toBe(404);
  });

  it("the public booking API is reachable on a tenant host", async () => {
    const res = await tenantRequest(restaurant.slug, `/api/booking/${restaurant.slug}`);
    expect(res.status).toBe(200);
    expect(res.json<{ name: string }>().name).toBe("Gasthaus Zur Linde");
    expect((await tenantRequest(restaurant.slug, "/api/booking/gibt-es-nicht")).status).toBe(404);
  });

  it("robots.txt is served on a tenant host", async () => {
    const res = await tenantRequest(restaurant.slug, "/robots.txt");
    expect(res.status).toBe(200);
  });
});

describe("framing headers", () => {
  let slug: string;

  beforeAll(async () => {
    ({ slug } = (await createBookableRestaurant()).restaurant);
  });

  it("the embed may be framed from anywhere", async () => {
    for (const res of [await tenantRequest(slug, "/embed"), await request(`/${slug}/embed`)]) {
      expect(res.headers["x-frame-options"]).toBeUndefined();
      expect(res.headers["content-security-policy"]).toContain("frame-ancestors *");
    }
  });

  it("every other page forbids framing", async () => {
    for (const res of [await tenantRequest(slug, "/"), await request("/login"), await request("/")]) {
      expect(res.headers["x-frame-options"]).toBe("DENY");
      expect(res.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    }
  });
});
