/**
 * Where a person belongs after signing in, and whether the area above the
 * restaurant is worth showing to them.
 *
 * Whoever signs up owns an organisation (decision B18). With one restaurant
 * that changes nothing for them: they work in that restaurant and are its
 * "Inhaber". The overview of the organisation becomes their start page once
 * there is a second restaurant, or none.
 *
 * Pure, with type imports only: the sidebar uses it in the browser.
 */
import type { AccessOverview } from "@/lib/permissions/overview";

type Part = Pick<AccessOverview, "accountPermissions" | "restaurants">;

/** Holds something at platform scope (platform admin, platform support). */
export function isPlatformStaff(overview: Pick<AccessOverview, "accountPermissions">): boolean {
  return overview.accountPermissions.some((p) => p.startsWith("platform."));
}

/**
 * An organisation owner who can open exactly one restaurant. To this person
 * the organisation and the restaurant are the same thing.
 */
export function ownsSingleRestaurant(overview: Part): boolean {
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

/** The page a signed-in person starts on. */
export function landingPath(overview: Part): string {
  if (overview.accountPermissions.length === 0) return "/admin/dashboard";
  return ownsSingleRestaurant(overview) ? "/admin/dashboard" : "/platform/overview";
}

export const ADD_RESTAURANT_PATH = "/platform/overview/add";
