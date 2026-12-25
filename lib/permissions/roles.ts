/**
 * Built-in roles as sets of catalogue permissions.
 *
 * A role name is only a label for a permission set. Code that needs to know
 * whether somebody may do something asks for the permission, never for the
 * role. No imports besides the catalogue, so client components can use it.
 */
import {
  ORGANISATION_PERMISSIONS,
  PERMISSIONS,
  PLATFORM_PERMISSIONS,
  READ_PERMISSIONS,
  RESTAURANT_PERMISSIONS,
  type Permission,
  type RestaurantPermission,
} from "./catalogue";

/** Where a role lives. Only "restaurant" roles can be a membership role. */
export type RoleLevel = "platform" | "organisation" | "restaurant";

export type BuiltInRoleDefinition = {
  level: RoleLevel;
  /** German label for the UI. */
  label: string;
  /** One German sentence for the role picker. */
  description: string;
  permissions: readonly Permission[];
};

function without<P extends Permission>(all: readonly P[], removed: readonly Permission[]): P[] {
  const drop = new Set<Permission>(removed);
  return all.filter((p) => !drop.has(p));
}

// ── Restaurant-level sets ─────────────────────────────────────────

const OWNER: RestaurantPermission[] = [...RESTAURANT_PERMISSIONS];

// Decision R6: billing is for owners, managers lose checkout and portal, and
// with the portal the invoices. That a restaurant is paused is told to every
// member anyway (the summary of GET /api/billing/status). Custom roles and
// the audit log are owner matters; everything else a manager could do before
// stays. Deleting a guest cannot be undone and answers a legal request, so
// it is the owner's; a manager can hand out the data (`guests.export`).
const MANAGER: RestaurantPermission[] = without(OWNER, [
  "billing.read",
  "billing.manage",
  // The page "Zahlungen". A manager collects and gives back in the reservation.
  "payments.read",
  "roles.manage",
  "audit.read",
  "guests.delete",
  // The export of all the restaurant's data is the owner's (S3PR-05).
  "settings.export",
]);

// What a host could do before the cut-over, minus decision R5: creating
// tables, manual loyalty corrections and initial balances, webhooks, API keys,
// billing data, the loyalty export and hard-deleting resource bookings.
// Connecting an external application (`integrations.oauth.authorize`) went the
// same way as webhooks and API keys: it hands restaurant data to another
// system, which is for owners and managers to decide (finding MA-14). The two
// `api.*` reads stay, so a website a host connected before keeps working
// until somebody disconnects it under "Verbundene Anwendungen".
const HOST: RestaurantPermission[] = [
  "reservations.read",
  "reservations.read_all",
  "reservations.create",
  "reservations.status",
  "reservations.update",
  "reservations.cancel",
  "tables.read",
  "tables.set_status",
  "guests.read",
  "guests.update",
  "events.read",
  "events.signups.read",
  "events.signups.manage",
  "resources.read",
  "resources.bookings.read",
  "resources.bookings.update",
  "loyalty.read",
  "loyalty.scan",
  "loyalty.stamp",
  "loyalty.redeem",
  "loyalty.cards.issue",
  "loyalty.cards.update",
  "vouchers.redeem",
  "vouchers.read",
  "vouchers.sell",
  "analytics.read",
  "settings.read",
  "api.restaurants.read",
  "api.availability.read",
];

// Decision R4.
const ACCOUNTANT: RestaurantPermission[] = ["billing.read", "payments.read", "analytics.read", "settings.read"];

const SERVICE: RestaurantPermission[] = [
  "reservations.read",
  "reservations.status",
  "tables.read",
  "tables.set_status",
  "loyalty.scan",
  "loyalty.stamp",
  "vouchers.redeem",
  "settings.read",
];

const VIEWER: RestaurantPermission[] = ["reservations.read", "tables.read", "settings.read"];

// ── Above the restaurant ──────────────────────────────────────────

// Each level holds the permissions of its own scope plus the restaurant scope.
// Platform roles do not hold organisation permissions: their platform keys
// cover the same routes without the organisation limit, and a platform account
// must not get into a restaurant through the organisation path, which has no
// time limit.

// Reads everything, enters restaurants read-only, changes nothing (R4). The
// bulk export of contact data is not needed to help a customer, and neither
// is the file with everything about one guest.
const PLATFORM_SUPPORT: Permission[] = without(
  [...RESTAURANT_PERMISSIONS, ...PLATFORM_PERMISSIONS].filter((p) => READ_PERMISSIONS.has(p)),
  ["loyalty.export", "guests.export", "settings.export"],
);

const ORG_OWNER: Permission[] = [...RESTAURANT_PERMISSIONS, ...ORGANISATION_PERMISSIONS];

// A platform admin does not need the read-only entry: impersonation covers it.
// Inside a restaurant a platform admin may see the billing page but not act
// on it: the contract is the customer's (decision B14). The export of all
// the restaurant's data is for its owner, not for Platzeo (S3PR-05).
// `payments.manage` is here so that they can manage managers, who hold it.
// The money of the guests is the restaurant's: lib/payments/staff.ts refuses
// everybody who is inside for the platform.
const PLATFORM_ADMIN: Permission[] = without(
  [...RESTAURANT_PERMISSIONS, ...PLATFORM_PERMISSIONS],
  ["platform.support.enter", "billing.manage", "settings.export"],
);

export const BUILT_IN_ROLES = {
  platform_admin: {
    level: "platform",
    label: "Plattform-Admin",
    description: "Betreibt Platzeo: alle Restaurants, Organisationen, Nutzer und die Abrechnung.",
    permissions: PLATFORM_ADMIN,
  },
  platform_support: {
    level: "platform",
    label: "Plattform-Support",
    description: "Sieht alles und kann Restaurants nur lesend öffnen. Ändert nichts.",
    permissions: PLATFORM_SUPPORT,
  },
  org_owner: {
    level: "organisation",
    label: "Organisationsinhaber",
    description: "Verwaltet alle Restaurants und Nutzer der eigenen Organisation.",
    permissions: ORG_OWNER,
  },
  restaurant_owner: {
    level: "restaurant",
    label: "Inhaber",
    description: "Alle Rechte im Restaurant, einschließlich Abrechnung, Team und Rollen.",
    permissions: OWNER,
  },
  manager: {
    level: "restaurant",
    label: "Manager",
    description: "Führt den Betrieb und richtet das Restaurant ein. Keine Abrechnung, keine eigenen Rollen.",
    permissions: MANAGER,
  },
  host: {
    level: "restaurant",
    label: "Empfang",
    description: "Reservierungen, Gäste, Tischstatus und Treuekarten im Tagesgeschäft.",
    permissions: HOST,
  },
  accountant: {
    level: "restaurant",
    label: "Buchhaltung",
    description: "Sieht Abrechnung, Rechnungen, Zahlungen von Gästen und Auswertungen. Ändert nichts.",
    permissions: ACCOUNTANT,
  },
  service: {
    level: "restaurant",
    label: "Service",
    description: "Sieht den Tagesplan, ändert Reservierungs- und Tischstatus, stempelt Treuekarten.",
    permissions: SERVICE,
  },
  viewer: {
    level: "restaurant",
    label: "Nur ansehen",
    description: "Sieht den Tagesplan und die Tische, zum Beispiel in der Küche.",
    permissions: VIEWER,
  },
} as const satisfies Record<string, BuiltInRoleDefinition>;

export type BuiltInRole = keyof typeof BUILT_IN_ROLES;

export const BUILT_IN_ROLE_KEYS = Object.keys(BUILT_IN_ROLES) as BuiltInRole[];

export function isBuiltInRole(value: unknown): value is BuiltInRole {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(BUILT_IN_ROLES, value);
}

/** Roles a restaurant membership may carry, strongest first. */
export const MEMBERSHIP_ROLES = BUILT_IN_ROLE_KEYS.filter(
  (r) => BUILT_IN_ROLES[r].level === "restaurant",
) as MembershipRole[];

export type MembershipRole = {
  [K in BuiltInRole]: (typeof BUILT_IN_ROLES)[K]["level"] extends "restaurant" ? K : never;
}[BuiltInRole];

export function isMembershipRole(value: unknown): value is MembershipRole {
  return isBuiltInRole(value) && BUILT_IN_ROLES[value].level === "restaurant";
}

/** Account roles that act above a single restaurant. */
export const ABOVE_RESTAURANT_ROLES = BUILT_IN_ROLE_KEYS.filter(
  (r) => BUILT_IN_ROLES[r].level !== "restaurant",
);

export function isAboveRestaurantRole(value: unknown): boolean {
  return isBuiltInRole(value) && BUILT_IN_ROLES[value].level !== "restaurant";
}

const ROLE_SETS: Record<string, ReadonlySet<Permission>> = Object.fromEntries(
  BUILT_IN_ROLE_KEYS.map((r) => [r, new Set<Permission>(BUILT_IN_ROLES[r].permissions)]),
);

const EMPTY: ReadonlySet<Permission> = new Set();

/** The permission set of a built-in role. An unknown role holds nothing. */
export function rolePermissions(role: string | null | undefined): ReadonlySet<Permission> {
  if (!role) return EMPTY;
  return ROLE_SETS[role] ?? EMPTY;
}

/** The part of a role's set that applies inside a restaurant. */
export function restaurantPermissionsOfRole(role: string | null | undefined): Set<Permission> {
  const out = new Set<Permission>();
  for (const p of rolePermissions(role)) {
    if (PERMISSIONS[p].scope === "restaurant") out.add(p);
  }
  return out;
}

export function roleLabel(role: string | null | undefined): string {
  return isBuiltInRole(role) ? BUILT_IN_ROLES[role].label : (role ?? "");
}
