/**
 * Where a person belongs after signing in, and whether the area above the
 * restaurant is worth showing to them.
 *
 * Whoever signs up owns an organisation (decision B18) and, by membership,
 * its first restaurant. With one restaurant that changes nothing for them:
 * they work in that restaurant and are its "Inhaber". The overview of the
 * organisation becomes their start page once there is a second restaurant.
 *
 * An organisation owner who is not a member of the restaurant (an account
 * the platform set up for a group, say) keeps the organisation as the place
 * they start from, also while the organisation has a single restaurant.
 *
 * Pure, with type imports only: the sidebar uses it in the browser. The
 * lookup that needs the database is in ownership.ts.
 */
import type { AccessOverview } from "@/lib/permissions/overview";

type Part = Pick<AccessOverview, "accountPermissions" | "restaurants">;

/** Holds something at platform scope (platform admin, platform support). */
export function isPlatformStaff(overview: Pick<AccessOverview, "accountPermissions">): boolean {
  return overview.accountPermissions.some((p) => p.startsWith("platform."));
}

/**
 * An organisation owner who can open exactly one restaurant. Whether they
 * also own it by membership is `isSoleRestaurantOwner` (ownership.ts).
 */
export function hasSingleRestaurant(overview: Part): boolean {
  return (
    !isPlatformStaff(overview) &&
    overview.accountPermissions.includes("org.read") &&
    overview.restaurants.length === 1
  );
}

/** May add a restaurant to the own organisation (decision B19). */
export function mayAddRestaurant(overview: Pick<AccessOverview, "accountPermissions">): boolean {
  return overview.accountPermissions.includes("org.restaurants.create");
}

/**
 * The page a signed-in person starts on. `soleOwner`: the person owns the
 * one restaurant of their organisation by membership.
 */
export function landingPath(overview: Part, soleOwner: boolean): string {
  if (overview.accountPermissions.length === 0) return "/admin/dashboard";
  return soleOwner ? "/admin/dashboard" : "/platform/overview";
}

export const ADD_RESTAURANT_PATH = "/platform/overview/add";
