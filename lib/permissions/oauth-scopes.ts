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
    available: true,
  },
  "reservations.read": {
    label: "Reservierungen ansehen",
    description: "Reservierungen mit den Namen der Gäste lesen",
    permissions: ["api.reservations.read"],
    available: true,
  },
  "reservations.write": {
    label: "Reservierungen ändern",
    description: "Reservierungen lesen, anlegen, ändern und stornieren",
    permissions: ["api.reservations.read", "api.reservations.write"],
    available: true,
  },
  "guests.read": {
    label: "Gäste",
    description: "Gäste suchen und ihre Kontaktdaten lesen",
    permissions: ["api.guests.read"],
    available: true,
  },
  // An old name without an endpoint. It stays known, because the WordPress
  // plugin asks for "reservations restaurants" and must not be refused, but
  // it is not shown on the consent page and not stored with a new grant.
  // Tokens from before carry it, so it must never start to open anything:
  // the endpoints have the names above.
  reservations: {
    label: "Reservierungen",
    description: "Reservierungen lesen und erstellen",
    permissions: ["reservations.read", "reservations.read_all", "reservations.create"],
    available: false,
  },
  // The scopes of the MCP server (lib/mcp). Only a request for the MCP
  // server as its resource may ask for them (`mcpOnly`), and a request for
  // the MCP server that names no scope gets all of them. None reaches the
  // guest list, event signups, activity bookings or loyalty cards.
  setup: {
    label: "Einrichtung",
    description:
      "Restaurantdaten, Öffnungszeiten, Schließtage, Bereiche, Tische, Raumplan und Buchungsregeln ansehen und ändern, die Buchungsseite gestalten und einschalten",
    permissions: [
      "settings.read",
      "settings.profile",
      "settings.hours",
      "settings.booking_rules",
      "settings.booking_page",
      "tables.read",
      "tables.manage",
      "floorplan.edit",
    ],
    available: true,
    mcpOnly: true,
  },
  bookings: {
    label: "Reservierungen",
    description:
      "Reservierungen mit Namen und Kontaktdaten der Gäste ansehen, anlegen, bestätigen, ändern und stornieren",
    permissions: [
      "reservations.read",
      "reservations.read_all",
      "reservations.create",
      "reservations.status",
      "reservations.update",
      "reservations.cancel",
      "tables.read",
    ],
    available: true,
    mcpOnly: true,
  },
  offers: {
    label: "Angebote",
    description:
      "Veranstaltungen, Aktivitäten und das Treueprogramm mit seinen Belohnungen ansehen und einrichten, ohne Anmeldungen, Buchungen und Treuekarten der Gäste",
    permissions: ["events.read", "events.manage", "resources.read", "resources.manage", "loyalty.read", "loyalty.manage"],
    available: true,
    mcpOnly: true,
  },
  insights: {
    label: "Auswertungen",
    // Not the activity log: its entries name guests.
    description: "Auswertungen zu Reservierungen, Buchungsseite und Treueprogramm ansehen, ohne Namen von Gästen",
    permissions: ["analytics.read"],
    available: true,
    mcpOnly: true,
  },
} as const satisfies Record<
  string,
  {
    label: string;
    description: string;
    permissions: readonly Permission[];
    available: boolean;
    mcpOnly?: boolean;
  }
>;

/** What a request for the MCP server gets when it names no scope. */
export const MCP_DEFAULT_SCOPES = ["setup", "bookings", "offers", "insights"] as const satisfies readonly (keyof typeof OAUTH_SCOPES)[];

/** May only be asked for together with the MCP server as the resource. */
export function isMcpOnlyScope(name: OAuthScope): boolean {
  const scope = OAUTH_SCOPES[name];
  return "mcpOnly" in scope && scope.mcpOnly === true;
}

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

/** The scopes of a request that a grant can carry today (see `available`). */
export function grantableScopes(scopes: readonly OAuthScope[]): OAuthScope[] {
  return scopes.filter((name) => OAUTH_SCOPES[name].available);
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
