import { redirect } from "next/navigation";
import { landingPath } from "@/lib/organisation/landing";
import { isSoleRestaurantOwner } from "@/lib/organisation/ownership";
import { signInPath } from "@/lib/permissions/identity";
import { loadAccessOverview } from "@/lib/permissions/overview";

/**
 * Where login sends everyone who holds something above the restaurant.
 * Platform staff and owners of several restaurants start on the overview;
 * whoever owns the one restaurant of their organisation starts in that
 * restaurant, like before there were organisations
 * (lib/organisation/landing.ts).
 */
export default async function PlatformRoot() {
  const overview = await loadAccessOverview();
  if (!overview) redirect(await signInPath());
  redirect(landingPath(overview, await isSoleRestaurantOwner(overview)));
}
