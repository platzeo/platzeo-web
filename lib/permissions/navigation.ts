/**
 * Which permission a page of the admin and platform areas needs. Used by the
 * sidebars (to hide entries) and by the page gate (to show "no access"
 * instead of a page full of failing requests).
 *
 * This only decides what is shown. Every API call is checked on the server.
 * No imports besides the catalogue types: client components use this file.
 */
import type { Permission } from "./catalogue";

export type NavEntry = {
  href: string;
  label: string;
  /** Any one of these is enough. An empty list means: every signed-in user. */
  anyOf: readonly Permission[];
};

/** Only in the settings once the organisation has a Stripe account (components/admin/settings-nav.tsx). */
export const PAYMENTS_PAGE = "/admin/payments";

export const VOUCHERS_PAGE = "/admin/vouchers";

/**
 * Not in the menu before the sale was switched on once (settings, tab
 * "Gutscheine"). Whoever redeems keeps the entry while guests hold vouchers
 * with money on them; after that only the books are left, for who reads them.
 */
export const vouchersInMenu = (use: "none" | "past" | "live", held: readonly Permission[]): boolean =>
  use === "live" || (use === "past" && held.includes("vouchers.read"));

export const ADMIN_NAV: readonly NavEntry[] = [
  { href: "/admin/dashboard", label: "Übersicht", anyOf: ["reservations.read"] },
  { href: "/admin/calendar", label: "Kalender", anyOf: ["reservations.read"] },
  { href: "/admin/reservations", label: "Reservierungen", anyOf: ["reservations.read"] },
  { href: "/admin/events", label: "Veranstaltungen", anyOf: ["events.read"] },
  { href: "/admin/resources", label: "Aktivitäten", anyOf: ["resources.read"] },
  { href: "/admin/tables", label: "Tische", anyOf: ["tables.read"] },
  { href: "/admin/guests", label: "Gäste", anyOf: ["guests.read"] },
  { href: "/admin/analytics", label: "Auswertung", anyOf: ["analytics.read"] },
  { href: "/admin/booking-page", label: "Buchungsseite", anyOf: ["settings.booking_page"] },
  { href: "/admin/loyalty", label: "Treueprogramm", anyOf: ["loyalty.read"] },
  { href: VOUCHERS_PAGE, label: "Gutscheine", anyOf: ["vouchers.redeem", "vouchers.read"] },
  // Always there: "Mein Konto" lives on this page. Its other tabs are gated
  // one by one (ADMIN_SETTINGS_TABS).
  { href: "/admin/settings", label: "Einstellungen", anyOf: [] },
];

/** Sections of the settings by id, with what each needs. */
export const ADMIN_SETTINGS_TABS: Readonly<Record<string, readonly Permission[]>> = {
  profile: ["settings.profile"],
  hours: ["settings.hours"],
  booking: ["settings.booking_rules"],
  notifications: ["settings.profile"],
  messages: ["settings.profile"],
  vouchers: ["vouchers.manage"],
  tables: ["tables.manage", "floorplan.edit"],
  team: ["staff.read"],
  roles: ["staff.read", "roles.manage"],
  connections: ["reservations.read", "webhooks.read", "apikeys.read", "integrations.oauth.authorize", "settings.booking_page"],
  "staff-app": ["devices.read"],
  billing: ["billing.read"],
  payments: ["payments.read"],
  import: ["guests.manage"],
  export: ["settings.export"],
  activity: ["audit.read"],
  account: [],
};

export const PLATFORM_NAV: readonly NavEntry[] = [
  { href: "/platform/overview", label: "Übersicht", anyOf: ["platform.billing.read", "org.read"] },
  {
    href: "/platform/restaurants",
    label: "Restaurants",
    anyOf: ["platform.restaurants.read", "org.restaurants.read"],
  },
  { href: "/platform/organisations", label: "Organisationen", anyOf: ["platform.organisations.read"] },
  { href: "/platform/users", label: "Nutzer", anyOf: ["platform.users.read", "org.users.read"] },
  { href: "/platform/billing", label: "Abrechnung", anyOf: ["platform.billing.read"] },
  { href: "/platform/activity", label: "Protokoll", anyOf: ["platform.audit.read"] },
  { href: "/platform/documentation", label: "Dokumentation", anyOf: ["platform.docs.read"] },
  { href: "/platform/settings", label: "Einstellungen", anyOf: [] },
];

/** Pages below a nav entry that need more than the entry itself. */
const DEEPER: readonly NavEntry[] = [
  { href: "/admin/settings/tables", label: "Tische & Raumplan", anyOf: ADMIN_SETTINGS_TABS.tables },
  { href: "/admin/settings/team", label: "Team", anyOf: ADMIN_SETTINGS_TABS.team },
  { href: "/admin/settings/roles", label: "Rollen", anyOf: ADMIN_SETTINGS_TABS.roles },
  { href: "/admin/settings/connections", label: "Verbindungen", anyOf: ADMIN_SETTINGS_TABS.connections },
  // Sections of the settings that keep their own addresses.
  { href: "/admin/staff-app", label: "Team-App", anyOf: ADMIN_SETTINGS_TABS["staff-app"] },
  { href: "/admin/billing", label: "Abrechnung", anyOf: ADMIN_SETTINGS_TABS.billing },
  { href: PAYMENTS_PAGE, label: "Zahlungen", anyOf: ADMIN_SETTINGS_TABS.payments },
  { href: "/admin/activity", label: "Protokoll", anyOf: ADMIN_SETTINGS_TABS.activity },
  // Opened from "Verbindungen".
  { href: "/admin/settings/api-keys", label: "API-Schlüssel", anyOf: ["apikeys.read"] },
  { href: "/admin/settings/connected-apps", label: "Verbundene Anwendungen", anyOf: ["integrations.oauth.authorize"] },
  { href: "/admin/webhooks", label: "Webhooks", anyOf: ["webhooks.read"] },
  { href: "/platform/restaurants/new", label: "Restaurant anlegen", anyOf: ["platform.restaurants.create"] },
];

type Holder = { has(permission: Permission): boolean } | readonly Permission[];

function holds(held: Holder, permission: Permission): boolean {
  return Array.isArray(held)
    ? (held as readonly Permission[]).includes(permission)
    : (held as { has(p: Permission): boolean }).has(permission);
}

export function mayOpen(entry: Pick<NavEntry, "anyOf">, held: Holder): boolean {
  return entry.anyOf.length === 0 || entry.anyOf.some((p) => holds(held, p));
}

function matches(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * The entry that governs a path, or null when the path is not gated (unknown
 * pages stay open; their data calls are checked by the server anyway).
 */
export function entryForPath(pathname: string): NavEntry | null {
  const deeper = DEEPER.find((e) => matches(pathname, e.href));
  if (deeper) return deeper;
  return [...ADMIN_NAV, ...PLATFORM_NAV].find((e) => matches(pathname, e.href)) ?? null;
}

/** Is this page part of the settings? The table plan belongs to "Tische". */
export function inSettings(pathname: string): boolean {
  if (matches(pathname, "/admin/settings/tables")) return false;
  return matches(pathname, "/admin/settings") || DEEPER.some((e) => e.href.startsWith("/admin/") && matches(pathname, e.href));
}

/** First admin page the holder may open; the settings page as a last resort. */
export function firstAdminPage(held: Holder): string {
  return ADMIN_NAV.find((e) => e.anyOf.length > 0 && mayOpen(e, held))?.href ?? "/admin/settings";
}
