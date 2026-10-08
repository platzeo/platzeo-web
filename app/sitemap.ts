import type { MetadataRoute } from "next";
import { getPublishedDocTree } from "@/lib/docs";
import { appBaseUrl } from "@/lib/security";
import { SITEMAP_PAGES } from "@/lib/seo";

// The help articles come from the database and the address of the site from
// the server's environment, so this is built per request, not at build time.
export const dynamic = "force-dynamic";

/**
 * /sitemap.xml of the root site: the marketing, help and legal pages
 * (lib/seo.ts) and every published help article.
 *
 * Not in it, on purpose:
 *  - login, signup, password and invitation forms, /admin, /platform, /my
 *    and the API (robots.txt keeps crawlers out of them as well);
 *  - the restaurants' booking pages. Each lives on its own host
 *    (`<slug>.platzeo.de`), and a sitemap may only list addresses of the
 *    host it is on unless the other host's robots.txt points to it. Listing
 *    them here would also publish the list of all customers, including
 *    restaurants that are still being set up or have switched their page
 *    off. A booking page is one page; a crawler finds it through the link
 *    on the restaurant's own website. On a restaurant's host /sitemap.xml
 *    answers 404 (proxy.ts) and robots.txt names no sitemap.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = appBaseUrl();
  const entries: MetadataRoute.Sitemap = SITEMAP_PAGES.map((path) => ({ url: `${base}${path}` }));

  try {
    for (const category of await getPublishedDocTree()) {
      for (const article of category.articles) {
        entries.push({ url: `${base}/dokumentation/${article.slug}` });
      }
    }
  } catch (err) {
    // The fixed pages are still worth serving.
    console.error("[sitemap] could not load the help articles:", err);
  }

  return entries;
}
