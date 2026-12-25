/**
 * The permission catalogue: every action a person, a staff device, an API key
 * or an OAuth client can be allowed to do in Platzeo.
 *
 * This file is the single source of truth. Roles (roles.ts) are sets of these
 * keys, custom roles are built from them, and every API route names the key it
 * needs when it calls `authorize()` (authorize.ts). Nothing else in the code
 * base may decide access by comparing role names.
 *
 * It has no imports on purpose, so client components can use the labels.
 */

export type PermissionScope = "restaurant" | "organisation" | "platform";

/** "read" never changes data. Read-only roles and paused tenants rely on it. */
export type PermissionAccess = "read" | "write";

export type PermissionDefinition = {
  scope: PermissionScope;
  /** Key of the group the permission is listed under (see PERMISSION_GROUPS). */
  group: PermissionGroupKey;
  /** German label for the roles UI. */
  label: string;
  access: PermissionAccess;
  /** May a paired staff-app device ever hold it (decision R8)? */
  device: boolean;
  /** May an API key carry it as a scope (decision R9)? */
  apiKey: boolean;
  /** Can an OAuth scope grant it (decision R9)? */
  oauth: boolean;
};

export const PERMISSION_GROUPS = {
  reservations: "Reservierungen",
  tables: "Tische und Raumplan",
  guests: "Gäste",
  events: "Veranstaltungen",
  resources: "Aktivitäten",
  loyalty: "Treueprogramm",
  vouchers: "Gutscheine",
  analytics: "Auswertungen",
  settings: "Einstellungen",
  integrations: "Integrationen",
  devices: "Team-App",
  team: "Team und Rollen",
  billing: "Abrechnung",
  payments: "Zahlungen von Gästen",
  audit: "Protokoll",
  organisation: "Organisation",
  platform: "Plattform",
} as const;

export type PermissionGroupKey = keyof typeof PERMISSION_GROUPS;

type Flags = Partial<Pick<PermissionDefinition, "device" | "apiKey" | "oauth">>;

function def<S extends PermissionScope>(
  scope: S,
  group: PermissionGroupKey,
  access: PermissionAccess,
  label: string,
  flags: Flags = {},
): PermissionDefinition & { scope: S } {
  return {
    scope,
    group,
    label,
    access,
    device: flags.device ?? false,
    apiKey: flags.apiKey ?? false,
    oauth: flags.oauth ?? false,
  };
}

// Shorthands for the three kinds of non-human holders.
const DEVICE: Flags = { device: true };
const DEVICE_KEY: Flags = { device: true, apiKey: true };
const DEVICE_KEY_OAUTH: Flags = { device: true, apiKey: true, oauth: true };
const KEY_OAUTH: Flags = { apiKey: true, oauth: true };
// Held through the scopes of the MCP server (oauth-scopes.ts). The public
// API uses none of these, and an OAuth token reaches the admin routes only
// inside a call of the MCP server (lib/mcp/context.ts).
const DEVICE_OAUTH: Flags = { device: true, oauth: true };
const OAUTH: Flags = { oauth: true };

export const PERMISSIONS = {
  // ── Reservations ────────────────────────────────────────────────
  "reservations.read": def("restaurant", "reservations", "read", "Tagesplan ansehen (Reservierungen von heute)", DEVICE_KEY_OAUTH),
  "reservations.read_all": def("restaurant", "reservations", "read", "Reservierungen aller Tage ansehen", DEVICE_KEY_OAUTH),
  "reservations.create": def("restaurant", "reservations", "write", "Reservierungen und Walk-ins anlegen", DEVICE_KEY_OAUTH),
  "reservations.status": def("restaurant", "reservations", "write", "Status ändern (bestätigen, platzieren, abschließen, No-Show)", DEVICE_KEY_OAUTH),
  "reservations.update": def("restaurant", "reservations", "write", "Reservierungen bearbeiten (Zeit, Tisch, Personen, Notizen)", DEVICE_KEY_OAUTH),
  "reservations.cancel": def("restaurant", "reservations", "write", "Reservierungen stornieren oder ablehnen", DEVICE_KEY_OAUTH),

  // ── Tables and floor plan ───────────────────────────────────────
  "tables.read": def("restaurant", "tables", "read", "Tische, Bereiche und Verfügbarkeit ansehen", DEVICE_KEY_OAUTH),
  "tables.set_status": def("restaurant", "tables", "write", "Tischstatus ändern (frei, besetzt, reserviert, gesperrt)", DEVICE),
  "tables.manage": def("restaurant", "tables", "write", "Tische, Bereiche und Merkmale anlegen, bearbeiten und löschen", DEVICE_OAUTH),
  "floorplan.edit": def("restaurant", "tables", "write", "Raumplan bearbeiten (Positionen, Wände, Vorlagen)", DEVICE_OAUTH),

  // ── Guests ──────────────────────────────────────────────────────
  "guests.read": def("restaurant", "guests", "read", "Gästeliste und Gästeprofile ansehen", DEVICE_KEY),
  "guests.update": def("restaurant", "guests", "write", "Gästedaten und Notizen bearbeiten", DEVICE_KEY),
  // Requests under data protection law (access, erasure). People only: no
  // device, API key or OAuth client ever holds them.
  "guests.export": def("restaurant", "guests", "read", "Gästedaten exportieren"),
  // Changes many guests at once: people only as well.
  "guests.manage": def("restaurant", "guests", "write", "Gäste importieren und zusammenführen"),
  "guests.delete": def("restaurant", "guests", "write", "Gäste löschen (Daten anonymisieren)"),

  // ── Events ──────────────────────────────────────────────────────
  "events.read": def("restaurant", "events", "read", "Veranstaltungen ansehen", DEVICE_KEY_OAUTH),
  "events.manage": def("restaurant", "events", "write", "Veranstaltungen anlegen, bearbeiten, veröffentlichen und löschen", DEVICE_OAUTH),
  "events.signups.read": def("restaurant", "events", "read", "Anmeldungen mit Kontaktdaten ansehen", DEVICE_KEY),
  "events.signups.manage": def("restaurant", "events", "write", "Anmeldungen bearbeiten und löschen", DEVICE),

  // ── Resources (activities) ──────────────────────────────────────
  "resources.read": def("restaurant", "resources", "read", "Aktivitäten und Kategorien ansehen", DEVICE_KEY_OAUTH),
  "resources.manage": def("restaurant", "resources", "write", "Aktivitäten, Kategorien und Zeiten verwalten", DEVICE_OAUTH),
  "resources.bookings.read": def("restaurant", "resources", "read", "Buchungen von Aktivitäten ansehen", DEVICE_KEY),
  "resources.bookings.update": def("restaurant", "resources", "write", "Buchungen von Aktivitäten bearbeiten", DEVICE),
  "resources.bookings.delete": def("restaurant", "resources", "write", "Buchungen von Aktivitäten endgültig löschen", DEVICE),

  // ── Loyalty ─────────────────────────────────────────────────────
  "loyalty.read": def("restaurant", "loyalty", "read", "Treueprogramm, Belohnungen und Karten ansehen", DEVICE_KEY_OAUTH),
  "loyalty.scan": def("restaurant", "loyalty", "read", "Treuekarten scannen", DEVICE_KEY),
  "loyalty.stamp": def("restaurant", "loyalty", "write", "Stempel oder Punkte gutschreiben", DEVICE_KEY),
  "loyalty.redeem": def("restaurant", "loyalty", "write", "Belohnungen einlösen", DEVICE_KEY),
  "loyalty.adjust": def("restaurant", "loyalty", "write", "Guthaben manuell korrigieren, Startguthaben vergeben", DEVICE),
  "loyalty.cards.issue": def("restaurant", "loyalty", "write", "Treuekarten ausstellen", DEVICE),
  "loyalty.cards.update": def("restaurant", "loyalty", "write", "Karten sperren, entsperren, Ablauf und Notizen ändern, Karten-E-Mail erneut senden", DEVICE),
  "loyalty.cards.delete": def("restaurant", "loyalty", "write", "Treuekarten sperren", DEVICE),
  "loyalty.export": def("restaurant", "loyalty", "read", "Kartenliste mit Kontaktdaten exportieren"),
  "loyalty.manage": def("restaurant", "loyalty", "write", "Treueprogramm und Belohnungen einrichten", OAUTH),

  // ── Gift vouchers ───────────────────────────────────────────────
  "vouchers.redeem": def("restaurant", "vouchers", "write", "Gutscheine einlösen und eine Einlösung bis 4 Uhr am nächsten Morgen zurücknehmen", DEVICE),
  "vouchers.read": def("restaurant", "vouchers", "read", "Verkaufte Gutscheine mit den Käufern ansehen, ohne den ganzen Code", DEVICE),
  "vouchers.sell": def("restaurant", "vouchers", "write", "Gutscheine im Restaurant verkaufen, drucken und erneut senden", DEVICE),
  // Money goes out, and the books: people only.
  "vouchers.manage": def("restaurant", "vouchers", "write", "Verkauf von Gutscheinen einrichten, Beträge auszahlen, neue Codes und andere Adressen vergeben, Listen exportieren"),

  // ── Analytics ───────────────────────────────────────────────────
  "analytics.read": def("restaurant", "analytics", "read", "Auswertungen ansehen", DEVICE_KEY_OAUTH),

  // ── Settings ────────────────────────────────────────────────────
  "settings.read": def("restaurant", "settings", "read", "Restaurantdaten und Öffnungszeiten ansehen", DEVICE_KEY_OAUTH),
  "settings.profile": def("restaurant", "settings", "write", "Stammdaten ändern (Name, Adresse, Kontakt, Web-Adresse)", OAUTH),
  "settings.hours": def("restaurant", "settings", "write", "Öffnungszeiten ändern", OAUTH),
  "settings.booking_rules": def("restaurant", "settings", "write", "Buchungsregeln ändern (wie weit im Voraus, Abstand der Uhrzeiten, Bestätigung)", OAUTH),
  "settings.booking_page": def("restaurant", "settings", "write", "Buchungsseite gestalten und aktivieren", OAUTH),
  // Everything of the restaurant as one download (S3PR-05, AGB § 15). The
  // owner's: people only, no manager, and not the platform's either. "read",
  // so it still works while the restaurant is paused or after the contract.
  "settings.export": def("restaurant", "settings", "read", "Alle Daten des Restaurants exportieren"),

  // ── Integrations ────────────────────────────────────────────────
  "webhooks.read": def("restaurant", "integrations", "read", "Webhooks, Team-Nachrichten und Zustellprotokoll ansehen"),
  "webhooks.manage": def("restaurant", "integrations", "write", "Webhooks und Team-Nachrichten einrichten, testen und löschen"),
  "apikeys.read": def("restaurant", "integrations", "read", "API-Schlüssel ansehen"),
  "apikeys.manage": def("restaurant", "integrations", "write", "API-Schlüssel erstellen und widerrufen"),
  "integrations.oauth.authorize": def("restaurant", "integrations", "write", "Externe Anwendungen verbinden (z. B. WordPress)"),
  "api.restaurants.read": def("restaurant", "integrations", "read", "API: Restaurantprofil und Öffnungszeiten abrufen", KEY_OAUTH),
  "api.availability.read": def("restaurant", "integrations", "read", "API: freie Zeiten abrufen", KEY_OAUTH),
  // Names of their own instead of `reservations.*` and `guests.*`: old keys
  // carry those from a time when they opened nothing in the API.
  "api.reservations.read": def("restaurant", "integrations", "read", "API: Reservierungen mit den Namen der Gäste abrufen", KEY_OAUTH),
  "api.reservations.write": def("restaurant", "integrations", "write", "API: Reservierungen anlegen, ändern und stornieren", KEY_OAUTH),
  "api.guests.read": def("restaurant", "integrations", "read", "API: Gäste suchen und ihre Kontaktdaten abrufen", KEY_OAUTH),
  "api.webhooks.manage": def("restaurant", "integrations", "write", "API: eigene Webhooks der Anwendung einrichten", { apiKey: true }),

  // ── Staff app devices ───────────────────────────────────────────
  "devices.read": def("restaurant", "devices", "read", "Geräte und ihre Sitzungen ansehen"),
  "devices.manage": def("restaurant", "devices", "write", "Geräte sperren, umbenennen, entfernen und Rechte festlegen"),
  "devices.pair": def("restaurant", "devices", "write", "Geräte koppeln (QR-Login erzeugen)"),

  // ── Team and roles ──────────────────────────────────────────────
  "staff.read": def("restaurant", "team", "read", "Team und Rollen ansehen"),
  "staff.manage": def("restaurant", "team", "write", "Mitarbeitende einladen, Rolle ändern und entfernen"),
  "roles.manage": def("restaurant", "team", "write", "Eigene Rollen anlegen, bearbeiten und löschen"),

  // ── Billing ─────────────────────────────────────────────────────
  "billing.read": def("restaurant", "billing", "read", "Tarif, Verbrauch und Rechnungen ansehen"),
  "billing.manage": def("restaurant", "billing", "write", "Tarif ändern, Zahlungsdaten verwalten, kündigen"),

  // ── Payments by guests ──────────────────────────────────────────
  // People only: no device, API key or assistant moves money.
  "payments.read": def("restaurant", "payments", "read", "Zahlungen von Gästen, Gebühren und Auszahlungen ansehen"),
  "payments.manage": def("restaurant", "payments", "write", "Gebühren einziehen und Beträge erstatten"),

  // ── Audit log ───────────────────────────────────────────────────
  "audit.read": def("restaurant", "audit", "read", "Änderungsprotokoll ansehen"),

  // ── Organisation scope ──────────────────────────────────────────
  "org.read": def("organisation", "organisation", "read", "Eigene Organisation ansehen"),
  "org.restaurants.read": def("organisation", "organisation", "read", "Restaurants der Organisation ansehen"),
  // Decision B19: self-service up to the plan's restaurant limit.
  "org.restaurants.create": def("organisation", "organisation", "write", "Restaurants in der eigenen Organisation anlegen"),
  "org.restaurants.enter": def("organisation", "organisation", "write", "Restaurants der Organisation mit Inhaberrechten öffnen"),
  "org.users.read": def("organisation", "organisation", "read", "Nutzer der Organisation ansehen"),
  "org.users.manage": def("organisation", "organisation", "write", "Nutzer der Organisation einladen, bearbeiten und löschen"),
  "org.users.set_password": def("organisation", "organisation", "write", "Passwörter von Nutzern der Organisation setzen"),
  "org.memberships.manage": def("organisation", "organisation", "write", "Nutzer Restaurants der Organisation zuordnen"),

  "org.payments.manage": def("organisation", "organisation", "write", "Stripe-Konto für Zahlungen von Gästen verbinden und trennen"),

  // ── Platform scope ──────────────────────────────────────────────
  "platform.restaurants.read": def("platform", "platform", "read", "Alle Restaurants ansehen"),
  "platform.restaurants.create": def("platform", "platform", "write", "Restaurants anlegen"),
  "platform.restaurants.manage": def("platform", "platform", "write", "Restaurants bearbeiten (Tarif, Organisation, Domain, Testphase)"),
  "platform.restaurants.suspend": def("platform", "platform", "write", "Restaurants sperren und entsperren"),
  "platform.organisations.read": def("platform", "platform", "read", "Alle Organisationen ansehen"),
  "platform.organisations.manage": def("platform", "platform", "write", "Organisationen anlegen, bearbeiten und löschen"),
  "platform.users.read": def("platform", "platform", "read", "Alle Nutzer ansehen"),
  "platform.users.manage": def("platform", "platform", "write", "Alle Nutzer verwalten, auch Plattformrollen"),
  "platform.users.set_password": def("platform", "platform", "write", "Passwörter beliebiger Nutzer setzen"),
  "platform.memberships.manage": def("platform", "platform", "write", "Beliebige Restaurant-Zuordnungen verwalten"),
  "platform.impersonate": def("platform", "platform", "write", "Jedes Restaurant mit vollen Rechten öffnen"),
  "platform.support.enter": def("platform", "platform", "read", "Jedes Restaurant nur lesend öffnen"),
  "platform.billing.read": def("platform", "platform", "read", "Umsatz und Abonnements der Plattform ansehen"),
  "platform.billing.manage": def("platform", "platform", "write", "Abrechnung von Organisationen ändern (Freistellung, Rabatt)"),
  "platform.docs.read": def("platform", "platform", "read", "Dokumentation im Redaktionsbereich ansehen"),
  "platform.docs.manage": def("platform", "platform", "write", "Dokumentation schreiben und veröffentlichen"),
  "platform.audit.read": def("platform", "platform", "read", "Änderungsprotokoll aller Restaurants ansehen"),
} as const satisfies Record<string, PermissionDefinition>;

export type Permission = keyof typeof PERMISSIONS;

type KeysOfScope<S extends PermissionScope> = {
  [K in Permission]: (typeof PERMISSIONS)[K]["scope"] extends S ? K : never;
}[Permission];

export type RestaurantPermission = KeysOfScope<"restaurant">;
export type OrganisationPermission = KeysOfScope<"organisation">;
export type PlatformPermission = KeysOfScope<"platform">;

export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export function isPermission(value: unknown): value is Permission {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(PERMISSIONS, value);
}

export function permissionsOfScope<S extends PermissionScope>(scope: S): KeysOfScope<S>[] {
  return ALL_PERMISSIONS.filter((p) => PERMISSIONS[p].scope === scope) as KeysOfScope<S>[];
}

export const RESTAURANT_PERMISSIONS = permissionsOfScope("restaurant");
export const ORGANISATION_PERMISSIONS = permissionsOfScope("organisation");
export const PLATFORM_PERMISSIONS = permissionsOfScope("platform");

export function isRestaurantPermission(value: unknown): value is RestaurantPermission {
  return isPermission(value) && PERMISSIONS[value].scope === "restaurant";
}

/** Hard limit for staff devices (R8). A device never holds anything else. */
export const DEVICE_PERMISSIONS: ReadonlySet<Permission> = new Set(
  ALL_PERMISSIONS.filter((p) => PERMISSIONS[p].device),
);

/** Everything an API key scope may name (R9). */
export const API_KEY_PERMISSIONS: ReadonlySet<Permission> = new Set(
  ALL_PERMISSIONS.filter((p) => PERMISSIONS[p].apiKey),
);

/** Everything an OAuth scope may grant (R9). */
export const OAUTH_PERMISSIONS: ReadonlySet<Permission> = new Set(
  ALL_PERMISSIONS.filter((p) => PERMISSIONS[p].oauth),
);

/** Read-only permissions: what a support entry and a paused tenant keep. */
export const READ_PERMISSIONS: ReadonlySet<Permission> = new Set(
  ALL_PERMISSIONS.filter((p) => PERMISSIONS[p].access === "read"),
);

/**
 * Keeps the valid permission keys of an untrusted list (a JSON column, a
 * request body) and drops everything else. Never throws.
 */
export function sanitizePermissions(input: unknown): Permission[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<Permission>();
  for (const value of input) {
    if (isPermission(value)) seen.add(value);
  }
  return ALL_PERMISSIONS.filter((p) => seen.has(p));
}

export function intersect(
  a: Iterable<Permission>,
  b: ReadonlySet<Permission>,
): Set<Permission> {
  const out = new Set<Permission>();
  for (const p of a) if (b.has(p)) out.add(p);
  return out;
}

/** The permissions in `wanted` that `held` does not cover. */
export function missingFrom(
  wanted: Iterable<Permission>,
  held: ReadonlySet<Permission>,
): Permission[] {
  const out: Permission[] = [];
  for (const p of wanted) if (!held.has(p)) out.push(p);
  return out;
}
