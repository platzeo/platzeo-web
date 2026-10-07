/**
 * Build URLs for per-restaurant pages and API endpoints.
 *
 * Restaurants are served from `{slug}.platzeo.de` subdomains (see proxy.ts).
 * Guest-facing pages like `/loyalty/{cardId}` get the slug prepended by the
 * subdomain middleware. API endpoints are passed through *without* rewrite,
 * so their URLs still include the `[slug]` path segment explicitly.
 */

/**
 * Protocol and host of the root site, taken from NEXT_PUBLIC_APP_URL
 * (default https://platzeo.de). Protocol and port are kept, so a local
 * `http://localhost:3000` yields `http://<slug>.localhost:3000` instead of
 * links to production.
 */
function rootBase(): { protocol: string; host: string } {
  const raw = process.env.NEXT_PUBLIC_APP_URL || "https://platzeo.de";
  try {
    const u = new URL(raw);
    return { protocol: u.protocol, host: u.host.replace(/^www\./, "") };
  } catch {
    return { protocol: "https:", host: "platzeo.de" };
  }
}

export function rootOrigin(): string {
  const { protocol, host } = rootBase();
  return `${protocol}//${host}`;
}

export function restaurantOrigin(slug: string): string {
  const { protocol, host } = rootBase();
  return `${protocol}//${slug}.${host}`;
}

export function cardPageUrl(slug: string, cardId: string): string {
  return `${restaurantOrigin(slug)}/loyalty/${cardId}`;
}

export function appleWalletUrl(slug: string, cardId: string): string {
  return `${restaurantOrigin(slug)}/api/${slug}/loyalty/cards/${cardId}/apple.pkpass`;
}

export function googleWalletUrl(slug: string, cardId: string): string {
  return `${restaurantOrigin(slug)}/api/${slug}/loyalty/cards/${cardId}/google-save`;
}
