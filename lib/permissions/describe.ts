/**
 * How permissions are shown and picked in the admin: which permission needs
 * which other one to be of any use, short phrases for summaries, the presets
 * for staff devices and the German sentence for every refusal of the team,
 * role, device and API-key routes.
 *
 * Nothing here decides access. The server checks every request against the
 * catalogue and the roles; this file only keeps the screens readable.
 * No imports besides the catalogue and the roles: client components use it.
 */
import {
  DEVICE_PERMISSIONS,
  PERMISSIONS,
  PERMISSION_GROUPS,
  RESTAURANT_PERMISSIONS,
  isPermission,
  type Permission,
  type PermissionGroupKey,
  type RestaurantPermission,
} from "./catalogue";
import { BUILT_IN_ROLES } from "./roles";

// ── Dependencies ──────────────────────────────────────────────────

/**
 * What a permission needs to be usable: changing something needs seeing it.
 * The pickers select these along with the permission and drop the dependants
 * when a needed one is removed. The first entry of the same group is the
 * parent the permission is listed under.
 */
export const PERMISSION_REQUIRES: Partial<Record<RestaurantPermission, readonly RestaurantPermission[]>> = {
  "reservations.read_all": ["reservations.read"],
  "reservations.create": ["reservations.read"],
  "reservations.status": ["reservations.read"],
  "reservations.update": ["reservations.read"],
  "reservations.cancel": ["reservations.read"],
  "tables.set_status": ["tables.read"],
  "tables.manage": ["tables.read"],
  "floorplan.edit": ["tables.read"],
  "guests.update": ["guests.read"],
  "guests.export": ["guests.read"],
  "guests.delete": ["guests.read"],
  "guests.manage": ["guests.read"],
  "events.manage": ["events.read"],
  "events.signups.read": ["events.read"],
  "events.signups.manage": ["events.signups.read"],
  "resources.manage": ["resources.read"],
  "resources.bookings.read": ["resources.read"],
  "resources.bookings.update": ["resources.bookings.read"],
  "resources.bookings.delete": ["resources.bookings.read"],
  "loyalty.stamp": ["loyalty.scan"],
  "loyalty.redeem": ["loyalty.scan"],
  "loyalty.adjust": ["loyalty.read"],
  "loyalty.cards.issue": ["loyalty.read"],
  "loyalty.cards.update": ["loyalty.read"],
  "loyalty.cards.delete": ["loyalty.read"],
  "loyalty.export": ["loyalty.read"],
  "loyalty.manage": ["loyalty.read"],
  "vouchers.sell": ["vouchers.read"],
  "vouchers.manage": ["vouchers.read"],
  "settings.profile": ["settings.read"],
  "settings.hours": ["settings.read"],
  "settings.booking_rules": ["settings.read"],
  "settings.booking_page": ["settings.read"],
  "webhooks.manage": ["webhooks.read"],
  "api.reservations.write": ["api.reservations.read"],
  "apikeys.manage": ["apikeys.read"],
  "devices.manage": ["devices.read"],
  "devices.pair": ["devices.read", "staff.read"],
  "staff.manage": ["staff.read"],
  "roles.manage": ["staff.read"],
  "billing.manage": ["billing.read"],
};

function requirementsOf(permission: Permission): readonly Permission[] {
  return (PERMISSION_REQUIRES as Partial<Record<Permission, readonly Permission[]>>)[permission] ?? [];
}

/** Everything `permission` needs, directly or through another permission. */
export function allRequirementsOf(permission: Permission): Permission[] {
  const out = new Set<Permission>();
  const walk = (p: Permission) => {
    for (const needed of requirementsOf(p)) {
      if (out.has(needed)) continue;
      out.add(needed);
      walk(needed);
    }
  };
  walk(permission);
  return [...out];
}

/** The permissions in `selected` that cannot do without `permission`. */
export function dependantsOf(permission: Permission, selected: Iterable<Permission>): Permission[] {
  return [...selected].filter((p) => p !== permission && allRequirementsOf(p).includes(permission));
}

export type ToggleResult = {
  next: Set<Permission>;
  /** Selected along with the permission because it needs them. */
  added: Permission[];
  /** Removed along with the permission because they need it. */
  removed: Permission[];
};

/**
 * Select or clear one permission and keep the selection consistent. Only
 * permissions in `available` are ever added; when a needed one is not
 * available the permission itself cannot be selected (see `blockedBy`).
 */
export function togglePermission(
  selected: ReadonlySet<Permission>,
  permission: Permission,
  on: boolean,
  available: ReadonlySet<Permission>,
): ToggleResult {
  const next = new Set(selected);
  if (on) {
    const needed = allRequirementsOf(permission).filter((p) => available.has(p));
    const added = needed.filter((p) => !next.has(p));
    next.add(permission);
    for (const p of added) next.add(p);
    return { next, added, removed: [] };
  }
  const removed = dependantsOf(permission, next);
  next.delete(permission);
  for (const p of removed) next.delete(p);
  return { next, added: [], removed };
}

/** Needed permissions that `available` does not offer. Empty: selectable. */
export function blockedBy(permission: Permission, available: ReadonlySet<Permission>): Permission[] {
  return allRequirementsOf(permission).filter((p) => !available.has(p));
}

/** Needed permissions missing from a selection (a role made outside the picker). */
export function missingRequirements(selected: ReadonlySet<Permission>): Array<{
  permission: Permission;
  needs: Permission[];
}> {
  const out: Array<{ permission: Permission; needs: Permission[] }> = [];
  for (const p of selected) {
    const needs = allRequirementsOf(p).filter((r) => !selected.has(r));
    if (needs.length > 0) out.push({ permission: p, needs });
  }
  return out;
}

// ── Groups ────────────────────────────────────────────────────────

export type PermissionRow = {
  key: Permission;
  label: string;
  /** 0 for a permission that stands by itself, 1 and 2 for what builds on it. */
  depth: number;
};

export type PermissionGroup = {
  key: PermissionGroupKey;
  label: string;
  rows: PermissionRow[];
};

function parentInGroup(permission: Permission): Permission | null {
  const group = PERMISSIONS[permission].group;
  return requirementsOf(permission).find((p) => PERMISSIONS[p].group === group) ?? null;
}

/**
 * The permissions of `universe` by catalogue group, each group ordered so
 * that a permission follows the one it builds on.
 */
export function groupPermissions(universe: readonly Permission[]): PermissionGroup[] {
  const wanted = new Set(universe);
  const groups: PermissionGroup[] = [];
  for (const [groupKey, label] of Object.entries(PERMISSION_GROUPS) as [PermissionGroupKey, string][]) {
    const members = RESTAURANT_PERMISSIONS.filter(
      (p) => wanted.has(p) && PERMISSIONS[p].group === groupKey,
    ) as Permission[];
    if (members.length === 0) continue;
    const rows: PermissionRow[] = [];
    const place = (p: Permission) => {
      rows.push({ key: p, label: PERMISSIONS[p].label, depth: 0 });
      for (const child of members) if (parentInGroup(child) === p) place(child);
    };
    for (const p of members) {
      const parent = parentInGroup(p);
      // A parent outside the universe (not offered here) leaves the child a root.
      if (!parent || !wanted.has(parent)) place(p);
    }
    // Depth counts from the nearest listed ancestor.
    const listed = new Set(rows.map((r) => r.key));
    for (const row of rows) {
      let depth = 0;
      for (let p = parentInGroup(row.key); p && listed.has(p); p = parentInGroup(p)) depth += 1;
      row.depth = depth;
    }
    groups.push({ key: groupKey, label, rows });
  }
  return groups;
}

// ── Summaries in plain words ──────────────────────────────────────

/** Short phrases that read well in a row after the group's name. */
const PHRASES: Record<RestaurantPermission, string> = {
  "reservations.read": "Tagesplan ansehen",
  "reservations.read_all": "alle Tage ansehen",
  "reservations.create": "anlegen",
  "reservations.status": "Status ändern",
  "reservations.update": "bearbeiten",
  "reservations.cancel": "stornieren",
  "tables.read": "ansehen",
  "tables.set_status": "Tischstatus ändern",
  "tables.manage": "Tische und Bereiche anlegen und löschen",
  "floorplan.edit": "Raumplan bearbeiten",
  "guests.read": "Gästeliste und Profile ansehen",
  "guests.update": "Gästedaten bearbeiten",
  "guests.export": "Gästedaten exportieren",
  "guests.delete": "Gäste löschen",
  "guests.manage": "Gäste importieren und zusammenführen",
  "events.read": "ansehen",
  "events.manage": "anlegen und bearbeiten",
  "events.signups.read": "Anmeldungen mit Kontaktdaten ansehen",
  "events.signups.manage": "Anmeldungen bearbeiten",
  "resources.read": "ansehen",
  "resources.manage": "einrichten",
  "resources.bookings.read": "Buchungen ansehen",
  "resources.bookings.update": "Buchungen bearbeiten",
  "resources.bookings.delete": "Buchungen löschen",
  "loyalty.read": "Programm und Karten ansehen",
  "loyalty.scan": "Karten scannen",
  "loyalty.stamp": "Stempel oder Punkte gutschreiben",
  "loyalty.redeem": "Belohnungen einlösen",
  "loyalty.adjust": "Guthaben korrigieren",
  "loyalty.cards.issue": "Karten ausstellen",
  "loyalty.cards.update": "Karten sperren und ändern",
  "loyalty.cards.delete": "Karten sperren",
  "loyalty.export": "Kartenliste exportieren",
  "loyalty.manage": "Programm einrichten",
  "vouchers.redeem": "einlösen",
  "vouchers.read": "verkaufte ansehen",
  "vouchers.sell": "verkaufen, drucken und erneut senden",
  "vouchers.manage": "einrichten, auszahlen, Codes und Adressen ändern, exportieren",
  "analytics.read": "ansehen",
  "settings.read": "Restaurantdaten und Öffnungszeiten ansehen",
  "settings.profile": "Stammdaten ändern",
  "settings.hours": "Öffnungszeiten ändern",
  "settings.booking_rules": "Buchungsregeln ändern",
  "settings.booking_page": "Buchungsseite gestalten",
  "settings.export": "alle Daten exportieren",
  "webhooks.read": "Webhooks ansehen",
  "webhooks.manage": "Webhooks verwalten",
  "apikeys.read": "API-Schlüssel ansehen",
  "apikeys.manage": "API-Schlüssel erstellen und widerrufen",
  "integrations.oauth.authorize": "externe Anwendungen verbinden",
  "api.restaurants.read": "Restaurantprofil über die API abrufen",
  "api.availability.read": "freie Zeiten über die API abrufen",
  "api.reservations.read": "Reservierungen über die API abrufen",
  "api.reservations.write": "Reservierungen über die API anlegen und ändern",
  "api.guests.read": "Gäste über die API suchen",
  "api.webhooks.manage": "Webhooks über die API einrichten",
  "devices.read": "Geräte ansehen",
  "devices.manage": "Geräte sperren, entfernen und ihre Rechte festlegen",
  "devices.pair": "Geräte koppeln",
  "staff.read": "Team und Rollen ansehen",
  "staff.manage": "Mitarbeitende einladen, Rolle ändern und entfernen",
  "roles.manage": "eigene Rollen verwalten",
  "billing.read": "Tarif, Verbrauch und Rechnungen ansehen",
  "billing.manage": "Tarif und Zahlungsdaten ändern, kündigen",
  "payments.read": "Zahlungen und Auszahlungen ansehen",
  "payments.manage": "Gebühren einziehen, Beträge erstatten",
  "audit.read": "Änderungsprotokoll ansehen",
};

export function permissionLabel(permission: string): string {
  return isPermission(permission) ? PERMISSIONS[permission].label : permission;
}

export type GroupSummary = {
  key: PermissionGroupKey;
  label: string;
  /** "Alles" or the held permissions as one phrase. */
  text: string;
  held: number;
  total: number;
};

export type PermissionSummary = {
  /** Groups in which something is held. */
  groups: GroupSummary[];
  /** Labels of the groups in which nothing is held. */
  without: string[];
};

function capitalise(text: string): string {
  return text.charAt(0).toLocaleUpperCase("de-DE") + text.slice(1);
}

/**
 * A permission set as one line per group. `universe` is what could be held
 * at all in this place (everything in a restaurant, or only what a device or
 * an API key may hold); groups outside it are not mentioned.
 */
export function summarisePermissions(
  held: Iterable<Permission>,
  universe: readonly Permission[] = RESTAURANT_PERMISSIONS,
): PermissionSummary {
  const has = new Set(held);
  const groups: GroupSummary[] = [];
  const without: string[] = [];
  for (const group of groupPermissions(universe)) {
    const mine = group.rows.filter((r) => has.has(r.key));
    if (mine.length === 0) {
      without.push(group.label);
      continue;
    }
    const all = mine.length === group.rows.length;
    const phrases = mine.map((r) => PHRASES[r.key as RestaurantPermission] ?? r.label);
    groups.push({
      key: group.key,
      label: group.label,
      text: all && group.rows.length > 1 ? "Alles" : capitalise(phrases.join(", ")),
      held: mine.length,
      total: group.rows.length,
    });
  }
  return { groups, without };
}

// ── Staff devices ─────────────────────────────────────────────────

export const DEVICE_PERMISSION_LIST = RESTAURANT_PERMISSIONS.filter((p) =>
  DEVICE_PERMISSIONS.has(p),
) as Permission[];

/** What a device never gets, in the words of the Staff App page (R8). */
export const DEVICE_NEVER =
  "Ein Gerät bekommt nie Zugriff auf Abrechnung, API-Schlüssel, Webhooks, Team, Rollen oder Einstellungen, auch wenn die Person selbst diese Rechte hat.";

export type DevicePresetKey = "service" | "host" | "lead";

export type DevicePreset = {
  key: DevicePresetKey;
  label: string;
  description: string;
  /** The set stored for the device; null means no limit beyond the role. */
  permissions: Permission[] | null;
};

function deviceSetOfRole(role: "service" | "host"): Permission[] {
  const held = new Set<Permission>(BUILT_IN_ROLES[role].permissions);
  return DEVICE_PERMISSION_LIST.filter((p) => held.has(p));
}

export const DEVICE_PRESETS: readonly DevicePreset[] = [
  {
    key: "service",
    label: "Service",
    description:
      "Den Tagesplan sehen, Reservierungen und Tische auf besetzt, frei oder abgeschlossen setzen, Treuekarten scannen und stempeln.",
    permissions: deviceSetOfRole("service"),
  },
  {
    key: "host",
    label: "Empfang",
    description:
      "Wie Service, dazu Reservierungen aller Tage anlegen, bearbeiten und stornieren, Gäste, Anmeldungen und Treuekarten betreuen.",
    permissions: deviceSetOfRole("host"),
  },
  {
    key: "lead",
    label: "Leitung",
    description:
      "Alles, was die Rolle der Person auf einem Gerät erlaubt, zum Beispiel auch Tische, Veranstaltungen und Aktivitäten einrichten.",
    permissions: null,
  },
];

function sameSet(a: readonly Permission[], b: readonly Permission[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((p) => set.has(p));
}

/** The preset a stored device set corresponds to, or "custom". */
export function devicePresetOf(stored: readonly Permission[] | null): DevicePresetKey | "custom" {
  if (stored === null) return "lead";
  const match = DEVICE_PRESETS.find((p) => p.permissions !== null && sameSet(p.permissions, stored));
  return match ? match.key : "custom";
}

/** What a device ends up with: the person's role, cut to devices and its set. */
export function effectiveDevicePermissions(
  rolePermissions: Iterable<Permission>,
  stored: readonly Permission[] | null,
): Permission[] {
  const role = new Set(rolePermissions);
  const limit = stored === null ? null : new Set(stored);
  return DEVICE_PERMISSION_LIST.filter((p) => role.has(p) && (limit === null || limit.has(p)));
}

// ── API keys ──────────────────────────────────────────────────────

/**
 * The scopes the public API (/api/v1) asks for today. A key may carry more
 * (everything flagged `apiKey` in the catalogue); those have no endpoint yet.
 * tests/unit/describe.test.ts compares this list with the route manifest.
 */
export const API_SCOPES_IN_USE: readonly Permission[] = [
  "api.restaurants.read",
  "api.availability.read",
  "api.reservations.read",
  "api.reservations.write",
  "api.guests.read",
  "api.webhooks.manage",
];

/** What a new key starts with. Everything about guests is chosen on purpose. */
export const DEFAULT_API_SCOPES: readonly Permission[] = ["api.restaurants.read", "api.availability.read"];

// ── Refusals ──────────────────────────────────────────────────────

export const NETWORK_ERROR_MESSAGE =
  "Die Verbindung zum Server ist fehlgeschlagen. Bitte prüfen Sie Ihre Internetverbindung und versuchen Sie es erneut.";

function listOf(body: Record<string, unknown>, field: string): string[] {
  const value = body[field];
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function labels(keys: string[]): string {
  return keys.map((k) => `„${permissionLabel(k)}“`).join(", ");
}

/** A server text that can be shown as it is: not one of the older English ones. */
function looksGerman(text: string): boolean {
  return /[äöüßÄÖÜ]|\b(ist|nicht|bitte|muss|sie|ein|eine|kein|keine|wurde|oder|und)\b/i.test(text);
}

/**
 * The sentence to show for a refused request of the team, role, device and
 * API-key routes. Known codes get their own text; anything else falls back
 * to the server's German message.
 */
export function accessErrorMessage(status: number, body: unknown): string {
  const data = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const code = typeof data.code === "string" ? data.code : null;
  const serverText = typeof data.error === "string" && data.error.trim() ? data.error.trim() : null;

  switch (code) {
    case "CANNOT_GRANT": {
      const missing = listOf(data, "missing");
      if (missing.length === 0) {
        return "Sie können nur Berechtigungen vergeben, die Sie selbst haben.";
      }
      return missing.length === 1
        ? `Sie können nur Berechtigungen vergeben, die Sie selbst haben. Ihnen fehlt: ${labels(missing)}.`
        : `Sie können nur Berechtigungen vergeben, die Sie selbst haben. Ihnen fehlen: ${labels(missing)}.`;
    }
    case "CANNOT_MANAGE_MEMBER":
      return "Diese Person hat in diesem Restaurant mehr Rechte als Sie. Ihren Zugang kann nur jemand mit mindestens denselben Rechten ändern.";
    case "LAST_OWNER":
      return "Jedes Restaurant braucht mindestens eine Inhaberin oder einen Inhaber. Geben Sie zuerst einer anderen Person die Rolle Inhaber.";
    case "ROLE_IN_USE": {
      const members = typeof data.members === "number" ? data.members : null;
      if (members === 1) {
        return "Eine Person hat diese Rolle noch. Geben Sie ihr zuerst eine andere Rolle, dann lässt sich diese löschen.";
      }
      return members
        ? `${members} Personen haben diese Rolle noch. Geben Sie ihnen zuerst eine andere Rolle, dann lässt sich diese löschen.`
        : "Diese Rolle ist noch vergeben. Geben Sie den Personen zuerst eine andere Rolle.";
    }
    case "ROLE_NAME_TAKEN":
      return "Eine Rolle mit diesem Namen gibt es in diesem Restaurant schon. Bitte wählen Sie einen anderen Namen.";
    case "PERMISSION_OUT_OF_SCOPE":
      return "Eigene Rollen können nur Berechtigungen innerhalb des Restaurants enthalten, keine für die Organisation oder die Plattform.";
    case "UNKNOWN_PERMISSION":
      return "Die Auswahl enthält eine Berechtigung, die es nicht mehr gibt. Bitte laden Sie die Seite neu und versuchen Sie es erneut.";
    case "INVALID_ROLE":
      return "Diese Rolle kann in einem Restaurant nicht vergeben werden. Bitte wählen Sie eine der angebotenen Rollen.";
    case "NO_RESTAURANT":
      return "Es ist kein Restaurant ausgewählt, oder Ihr Zugang dazu wurde entfernt. Bitte laden Sie die Seite neu und wählen Sie ein Restaurant.";
    case "TENANT_LOCKED":
      return "Dieses Restaurant ist gesperrt. Änderungen sind erst wieder möglich, wenn der Platzeo-Support es freigeschaltet hat.";
    case "ALREADY_MEMBER":
      return "Diese Person gehört bereits zum Team. Ihre Rolle können Sie in der Liste ändern.";
    case "ALREADY_ACTIVE":
      return "Dieses Konto ist bereits aktiviert. Eine neue Einladung ist nicht nötig.";
    case "OWN_ROLE":
      return "Ihre eigene Rolle können Sie nicht ändern. Das kann eine andere Person mit Zugriff auf das Team tun.";
    case "OWN_MEMBERSHIP":
      return "Sie können sich nicht selbst aus dem Team entfernen. Das kann eine andere Person mit Zugriff auf das Team tun.";
    case "NOT_A_DEVICE_PERMISSION":
      return "Die Auswahl enthält etwas, das ein Gerät nie bekommt (zum Beispiel Abrechnung, Team oder Einstellungen).";
    case "NOT_AN_API_KEY_PERMISSION":
      return "Die Auswahl enthält etwas, das ein API-Schlüssel nicht bekommen kann.";
    case "FORBIDDEN":
      return "Dafür reicht Ihre Rolle in diesem Restaurant nicht aus.";
    case "NOT_FOUND":
      return serverText && looksGerman(serverText)
        ? serverText
        : "Der Eintrag wurde nicht gefunden. Vielleicht hat ihn inzwischen jemand gelöscht. Bitte laden Sie die Seite neu.";
    case "UNAUTHENTICATED":
      return "Sie sind nicht mehr angemeldet. Bitte melden Sie sich erneut an.";
  }

  if (status === 429) {
    return serverText ?? "Das waren zu viele Versuche in kurzer Zeit. Bitte warten Sie einen Moment.";
  }
  if (status === 401) return "Sie sind nicht mehr angemeldet. Bitte melden Sie sich erneut an.";
  if (status >= 500) {
    return "Das hat auf unserer Seite nicht funktioniert. Bitte versuchen Sie es in einem Moment erneut.";
  }
  // The routes answer in German except for a few older English texts.
  if (serverText && looksGerman(serverText)) return serverText;
  return "Das hat nicht funktioniert. Bitte prüfen Sie Ihre Eingaben und versuchen Sie es erneut.";
}
