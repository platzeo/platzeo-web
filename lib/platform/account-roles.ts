/**
 * The role of an account above the restaurants, as the platform's user page
 * shows and edits it: platform admin, platform support, organisation owner,
 * or none.
 *
 * `users.role` also holds restaurant-level values (host, manager, …) for
 * accounts that have no role above the restaurants. They decide nothing:
 * what a person may do in a restaurant is the role of the membership there
 * (`user_restaurants`). Such a value therefore reads as "none" here, and it
 * is never copied into a membership.
 *
 * No server imports, so client components can use this file.
 */
import { BUILT_IN_ROLES, isAboveRestaurantRole, type BuiltInRole } from "@/lib/permissions/roles";

export const ACCOUNT_LEVELS = ["platform_admin", "platform_support", "org_owner", "none"] as const;
export type AccountLevel = (typeof ACCOUNT_LEVELS)[number];

export function isAccountLevel(value: unknown): value is AccountLevel {
  return typeof value === "string" && (ACCOUNT_LEVELS as readonly string[]).includes(value);
}

/** The account-level role behind a stored account role. */
export function accountLevelOf(role: string | null | undefined): AccountLevel {
  return isAboveRestaurantRole(role) ? (role as Exclude<AccountLevel, "none">) : "none";
}

/** German name; "Keine" for an account without a role above the restaurants. */
export function accountLevelLabel(level: AccountLevel): string {
  return level === "none" ? "Keine" : BUILT_IN_ROLES[level].label;
}

export function accountLevelDescription(level: AccountLevel): string {
  return level === "none"
    ? "Keine Rolle oberhalb der Restaurants. Was die Person darf, bestimmt ihre Rolle im jeweiligen Restaurant."
    : BUILT_IN_ROLES[level].description;
}

/**
 * What is stored in `users.role` for an account that loses its role above
 * the restaurants: the weakest restaurant-level value. It grants nothing.
 */
export const NO_ACCOUNT_LEVEL_ROLE: BuiltInRole = "viewer";

/**
 * The value to store for a chosen account level. An account that has no
 * role above the restaurants keeps the value it has.
 */
export function storedRoleFor(level: AccountLevel, current: string): string {
  if (level !== "none") return level;
  return accountLevelOf(current) === "none" ? current : NO_ACCOUNT_LEVEL_ROLE;
}
