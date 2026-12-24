import * as s from "../schema";
import type { Clock } from "./util";

/**
 * The tables the seed fills, in an order that satisfies the foreign keys on
 * insert. seed.ts empties every table the database has; one that is missing
 * here stays empty and is named in a warning at the end of the run.
 */
export const TABLES = {
  organisations: s.organisations,
  restaurants: s.restaurants,
  users: s.users,
  userTwoFactor: s.userTwoFactor, // the platform admin's authenticator app
  // Before userRestaurants: a membership may point at a custom role (seed/roles.ts).
  customRoles: s.customRoles,
  userRestaurants: s.userRestaurants,
  teamInvitations: s.teamInvitations, // open, expired and declined invitations (seed/platform.ts)
  passwordResetTokens: s.passwordResetTokens,
  guestAccounts: s.guestAccounts,
  guestSessions: s.guestSessions,
  guestAuthTokens: s.guestAuthTokens,
  areas: s.areas,
  tags: s.tags,
  tables: s.tables,
  shifts: s.shifts,
  guests: s.guests,
  reservations: s.reservations,
  reservationManageTokens: s.reservationManageTokens,
  bookingVerifications: s.bookingVerifications,
  bookingEvents: s.bookingEvents,
  webhooks: s.webhooks,
  webhookDeliveries: s.webhookDeliveries,
  apiKeys: s.apiKeys,
  oauthClients: s.oauthClients,
  oauthAuthorizationCodes: s.oauthAuthorizationCodes,
  staffDevices: s.staffDevices,
  oauthTokens: s.oauthTokens,
  staffLoginTokens: s.staffLoginTokens,
  loyaltyPrograms: s.loyaltyPrograms,
  loyaltyCards: s.loyaltyCards,
  loyaltyAppleDeviceRegistrations: s.loyaltyAppleDeviceRegistrations,
  loyaltyTransactions: s.loyaltyTransactions,
  loyaltyRewards: s.loyaltyRewards,
  events: s.events,
  eventSignups: s.eventSignups,
  resourceCategories: s.resourceCategories,
  resources: s.resources,
  resourceOpeningHours: s.resourceOpeningHours,
  resourceBlocks: s.resourceBlocks,
  resourceBookings: s.resourceBookings,
  resourceBookingManageTokens: s.resourceBookingManageTokens,
  stripeEvents: s.stripeEvents,
  // Billing (filled by seed/billing.ts).
  stripeObjects: s.stripeObjects,
  billingPeriods: s.billingPeriods,
  reservationUsage: s.reservationUsage,
  creditLedger: s.creditLedger,
  billingNotifications: s.billingNotifications,
  // Filled by lib/db/seed-docs.ts, which seed.ts runs after the world.
  docCategories: s.docCategories,
  docArticles: s.docArticles,
  // Audit history and push registrations (filled by seed/audit.ts).
  auditLog: s.auditLog,
  staffPushTokens: s.staffPushTokens,
  staffPushPreferences: s.staffPushPreferences,
  // Which mails a restaurant gets about online bookings (seed/notifications.ts).
  restaurantNotificationSettings: s.restaurantNotificationSettings,
} as const;

export type TableKey = keyof typeof TABLES;

export type Rows = { [K in TableKey]: (typeof TABLES)[K]["$inferInsert"][] };

export function emptyRows(): Rows {
  const rows = {} as Record<TableKey, unknown[]>;
  for (const key of Object.keys(TABLES) as TableKey[]) rows[key] = [];
  return rows as Rows;
}

export type Plan = "starter" | "pro" | "kette";
export type RestaurantStatus = "active" | "trial" | "suspended" | "setup" | "archived";
export type Role = (typeof s.userRoleEnum.enumValues)[number];
export type ReservationStatus = (typeof s.reservationStatusEnum.enumValues)[number];
export type BookingSource = (typeof s.bookingSourceEnum.enumValues)[number];

// ─── Manifest: what LOGINS.md and the helper scripts are built from ────

export interface ManifestRestaurant {
  key: string;
  id: string;
  slug: string;
  name: string;
  status: RestaurantStatus;
  plan: Plan;
  org: string | null;
  language: string;
  special: string;
}

export interface ManifestUser {
  id: string;
  email: string;
  /** null = no usable password (pending invite). */
  password: string | null;
  role: Role;
  name: string;
  org: string | null;
  memberships: { slug: string; role: Role }[];
  note: string;
}

export interface ManifestGuestAccount {
  id: string;
  email: string;
  password: string | null;
  name: string;
  verified: boolean;
  note: string;
}

export interface ManifestSecret {
  /** Section heading in LOGINS.md. */
  group: string;
  label: string;
  value: string;
  note: string;
}

export interface ManifestId {
  group: string;
  label: string;
  id: string;
  note?: string;
}

export interface Manifest {
  restaurants: ManifestRestaurant[];
  users: ManifestUser[];
  guestAccounts: ManifestGuestAccount[];
  secrets: ManifestSecret[];
  ids: ManifestId[];
  /** Free-form facts about dates and special data (relative to seed day). */
  facts: { group: string; text: string }[];
  /** What the schema cannot express yet (see seedSubscriptionExtras). */
  gaps: string[];
}

export function emptyManifest(): Manifest {
  return { restaurants: [], users: [], guestAccounts: [], secrets: [], ids: [], facts: [], gaps: [] };
}

export interface Ctx {
  clock: Clock;
  rows: Rows;
  manifest: Manifest;
  /**
   * Values of the user_role enum that exist both in schema.ts and in the
   * database being seeded. Roles beyond the original five get a user only
   * when they are in here.
   */
  availableRoles: Set<string>;
  /** bcrypt hashes of the two fixed passwords, computed once. */
  staffPasswordHash: string;
  guestPasswordHash: string;
  /** Hash of a throw-away password, for accounts that have not set one yet. */
  unusablePasswordHash: string;
}
