/**
 * Build URLs for per-restaurant pages and API endpoints.
 *
 * Restaurants are served from `{slug}.platzeo.de` subdomains (see proxy.ts).
 * Guest-facing pages like `/loyalty/{cardId}` get the slug prepended by the
 * subdomain middleware. API endpoints are passed through *without* rewrite,
 * so their URLs still include the `[slug]` path segment explicitly.
 */

function rootHost(): string {
  const raw = process.env.NEXT_PUBLIC_APP_URL || "https://platzeo.de";
  try {
    const u = new URL(raw);
    return u.host.replace(/^www\./, "");
  } catch {
    return "platzeo.de";
  }
}

export function rootOrigin(): string {
  return `https://${rootHost()}`;
}

export function restaurantOrigin(slug: string): string {
  return `https://${slug}.${rootHost()}`;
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
