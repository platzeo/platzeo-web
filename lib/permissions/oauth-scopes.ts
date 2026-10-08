/**
 * OAuth scopes and the catalogue permissions they stand for (decision R9).
 *
 * A scope string is a space-separated list of these names. Anything else is
 * refused when a grant is requested and grants nothing on an old token.
 * No imports besides the catalogue, so the consent page can use the labels.
 */
import type { Permission } from "./catalogue";

export const OAUTH_SCOPES = {
  restaurants: {
    label: "Restaurantdaten",
    description: "Name, Adresse, Öffnungszeiten und freie Zeiten lesen",
    permissions: ["api.restaurants.read", "api.availability.read"],
  },
  reservations: {
    label: "Reservierungen",
    description: "Reservierungen lesen und erstellen",
    permissions: ["reservations.read", "reservations.read_all", "reservations.create"],
  },
} as const satisfies Record<
  string,
  { label: string; description: string; permissions: readonly Permission[] }
>;

export type OAuthScope = keyof typeof OAUTH_SCOPES;

export function isOAuthScope(value: string): value is OAuthScope {
  return Object.prototype.hasOwnProperty.call(OAUTH_SCOPES, value);
}

/** Splits a scope string. OAuth separates with spaces; `+` arrives from forms. */
export function splitScopeString(scope: string | null | undefined): string[] {
  return (scope ?? "").split(/[\s+]+/).filter(Boolean);
}

/**
 * Validates a requested scope string. Returns the normalised scopes, or the
 * unknown names so the caller can refuse the request.
 */
export function parseRequestedScopes(
  scope: string | null | undefined,
): { ok: true; scopes: OAuthScope[] } | { ok: false; unknown: string[] } {
  const names = splitScopeString(scope);
  const unknown = names.filter((n) => !isOAuthScope(n));
  if (unknown.length > 0) return { ok: false, unknown };
  return { ok: true, scopes: [...new Set(names)] as OAuthScope[] };
}

/** Permissions a stored scope string stands for. Unknown names grant nothing. */
export function permissionsOfScopeString(scope: string | null | undefined): Set<Permission> {
  const out = new Set<Permission>();
  for (const name of splitScopeString(scope)) {
    if (!isOAuthScope(name)) continue;
    for (const p of OAUTH_SCOPES[name].permissions) out.add(p);
  }
  return out;
}
