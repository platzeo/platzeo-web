/**
 * What search engines are told about the root site: the pages in
 * /sitemap.xml (app/sitemap.ts) and the paths in /robots.txt (app/robots.ts).
 * No imports, so the lists can be checked without a server or a database
 * (tests/unit/sitemap.test.ts).
 *
 * A new page directly under app/ has to be put into one of the two lists
 * below; the test fails until it is.
 */

/** Root pages that are meant to be found. Paths as a visitor types them. */
export const SITEMAP_PAGES = [
  "/",
  "/features",
  "/preise",
  "/wechseln",
  "/tarif-finder",
  "/integrationen",
  "/wordpress-plugin",
  "/api-referenz",
  "/dokumentation",
  "/support",
  "/ueber-uns",
  // The search of the directory. Its towns and restaurants: app/sitemap.ts.
  "/restaurants",
  // The sign-up form is the page the site sends everybody to: it is meant
  // to be found, unlike the forms for people who already have an account.
  "/signup",
  "/impressum",
  "/datenschutz",
  "/agb",
] as const;

/**
 * Folders directly under app/ that have pages and are left out on purpose:
 * forms and private areas, and `[slug]`, the restaurants' own pages. Those
 * live on `<slug>.platzeo.de`, each a host of its own; see app/sitemap.ts
 * for why they are not listed.
 */
export const NOT_IN_SITEMAP = [
  "admin",
  "platform",
  "my",
  "login",
  "invite",
  "forgot-password",
  "reset-password",
  "[slug]",
] as const;

/**
 * Paths crawlers are asked to stay out of. Served on every host: the root
 * paths are harmless on a restaurant's host, and the last five exist only
 * there (app/[slug]/embed, /manage, /verify, /pay, /r).
 */
export const ROBOTS_DISALLOW = [
  "/admin",
  "/platform",
  "/my",
  // With the slash: robots.txt matches by prefix, and "/api" also kept
  // crawlers out of /api-referenz, a page the sitemap lists.
  "/api/",
  "/login",
  "/invite",
  "/reset-password",
  "/forgot-password",
  "/embed",
  "/manage",
  "/verify",
  "/pay",
  // With the slash, or it would cover /restaurants.
  "/r/",
] as const;
