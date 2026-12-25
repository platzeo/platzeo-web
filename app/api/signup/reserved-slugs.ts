/**
 * Slugs a restaurant may not take. A slug becomes a host name
 * (`<slug>.platzeo.de`) and, on the root host, a first path segment.
 *
 * The first block mirrors SYSTEM_PREFIXES in proxy.ts (first path segments
 * of the main site, which answer 404 as a tenant host); keep the two in
 * step. The second block is host names the platform itself uses or may use.
 */
const SITE_PATHS = [
  "admin",
  "platform",
  "login",
  "signup",
  "forgot-password",
  "reset-password",
  "invite",
  "api",
  "logos",
  "photos",
  "uploads",
  "verify",
  "my",
  "features",
  "integrationen",
  "preise",
  "status",
  "dokumentation",
  "api-referenz",
  "wordpress-plugin",
  "support",
  "ueber-uns",
  "restaurants",
  "wechseln",
  "datenschutz",
  "agb",
  "impressum",
];

const HOST_NAMES = [
  "www",
  "oauth",
  "mcp",
  "mail",
  "smtp",
  "imap",
  "ftp",
  "cdn",
  "static",
  "assets",
  "app",
  "staging",
  "test",
  "dev",
  "localhost",
  "platzeo",
  "billing",
  "auth",
  "docs",
  "help",
  "blog",
  // <code>.kunden.platzeo.de: where restaurants point their own domains.
  "kunden",
];

const RESERVED = new Set([...SITE_PATHS, ...HOST_NAMES]);

export const SLUG_MIN_LENGTH = 3;
/** A DNS label has at most 63 characters. */
export const SLUG_MAX_LENGTH = 63;

export function isReservedSlug(slug: string): boolean {
  return RESERVED.has(slug.toLowerCase());
}
