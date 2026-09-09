import type { MetadataRoute } from "next";

// Served on every host (proxy.ts passes /robots.txt through on tenant
// subdomains). Root-only paths are harmless there; the last three exist only
// under app/[slug]/ and cover the tenant-side private pages.
// No `sitemap` entry: the app has no sitemap route yet.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/admin",
        "/platform",
        "/my",
        "/api",
        "/login",
        "/signup",
        "/invite",
        "/reset-password",
        "/forgot-password",
        "/embed",
        "/manage",
        "/verify",
      ],
    },
  };
}
