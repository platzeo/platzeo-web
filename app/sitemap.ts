import type { MetadataRoute } from "next";
import { getPublishedDocTree } from "@/lib/docs";
import { allListed, townPages } from "@/lib/directory/entries";
import { restaurantPath } from "@/lib/directory/search";
import { appBaseUrl } from "@/lib/security";
import { SITEMAP_PAGES } from "@/lib/seo";

// The help articles come from the database and the address of the site from
// the server's environment, so this is built per request, not at build time.
export const dynamic = "force-dynamic";

/**
 * /sitemap.xml of the root site: the marketing, help and legal pages
 * (lib/seo.ts), every published help article, and the towns and restaurants
 * of the directory (lib/directory).
 *
 * Not in it, on purpose:
 *  - login, password and invitation forms, /admin, /platform, /my
 *    and the API (robots.txt keeps crawlers out of them as well);
 *  - the restaurants' booking pages. Each lives on its own host
 *    (`<slug>.platzeo.de`), and a sitemap may only list addresses of the
 *    host it is on unless the other host's robots.txt points to it. A
 *    crawler finds it through the restaurant's own website and, if the
 *    restaurant wants that, through its page of the directory. Everybody
 *    else stays off the list: it would publish all customers. On a
 *    restaurant's host /sitemap.xml answers 404 (proxy.ts) and robots.txt
 *    names no sitemap.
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

  try {
    const listed = await allListed();
    for (const town of townPages(listed)) entries.push({ url: `${base}/restaurants/${town.slug}` });
    for (const entry of listed) entries.push({ url: `${base}${restaurantPath(entry)}`, lastModified: entry.updatedAt });
  } catch (err) {
    console.error("[sitemap] could not load the directory:", err);
  }

  return entries;
}
