import { redirect } from "next/navigation";
import { AddRestaurant } from "@/components/platform/overview/add-restaurant";
import { mayAddRestaurant } from "@/lib/organisation/landing";
import { signInPath } from "@/lib/permissions/identity";
import { loadAccessOverview } from "@/lib/permissions/overview";

/**
 * "Restaurant hinzufügen": an organisation owner adds a restaurant to the
 * own organisation (decision B19). Platform staff create restaurants under
 * /platform/restaurants/new instead.
 */
export default async function AddRestaurantPage() {
  const access = await loadAccessOverview();
  if (!access) redirect(await signInPath());
  if (!mayAddRestaurant(access)) {
    redirect(access.accountPermissions.includes("platform.restaurants.create") ? "/platform/restaurants/new" : "/platform/overview");
  }
  return <AddRestaurant />;
}
