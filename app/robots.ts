import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { appBaseUrl } from "@/lib/security";
import { ROBOTS_DISALLOW } from "@/lib/seo";

// Served on every host (proxy.ts passes /robots.txt through on tenant
// subdomains). The rules are the same everywhere (lib/seo.ts). The sitemap
// is named on the root site only: it lists the root site's pages, and a
// restaurant's host has no sitemap (see app/sitemap.ts).
export default async function robots(): Promise<MetadataRoute.Robots> {
  const base = appBaseUrl();
  const host = ((await headers()).get("host") ?? "").toLowerCase();
  const rootHost = new URL(base).host.toLowerCase();
  // platzeo.de and www.platzeo.de are the same site.
  const bare = (h: string) => h.replace(/^www\./, "");
  const onRootSite = host !== "" && bare(host) === bare(rootHost);

  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [...ROBOTS_DISALLOW],
    },
    ...(onRootSite ? { sitemap: `${base}/sitemap.xml` } : {}),
  };
}
