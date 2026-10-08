/**
 * Is this person the owner of the one restaurant of their organisation, the
 * way everybody is who signed up (decision B18)? To them the organisation
 * and the restaurant are the same thing: they land in the restaurant after
 * login, the sidebar calls them "Inhaber" and offers no organisation entry.
 *
 * Server only (reads memberships). The pure parts are in landing.ts.
 */
import { loadMemberships } from "@/lib/permissions/access";
import type { AccessOverview } from "@/lib/permissions/overview";
import { OWNER_ROLE } from "@/lib/permissions/team";
import { hasSingleRestaurant } from "./landing";

export async function isSoleRestaurantOwner(
  overview: Pick<AccessOverview, "user" | "accountPermissions" | "restaurants">,
): Promise<boolean> {
  if (!hasSingleRestaurant(overview)) return false;
  const only = overview.restaurants[0].id;
  const memberships = await loadMemberships(overview.user.id);
  return memberships.some(
    (m) => m.restaurantId === only && m.role === OWNER_ROLE && !m.customRoleId,
  );
}
