import { redirect } from "next/navigation";
import { landingPath } from "@/lib/organisation/landing";
import { loadAccessOverview } from "@/lib/permissions/overview";

/**
 * Where login sends everyone who holds something above the restaurant.
 * Platform staff and owners of several restaurants start on the overview; an
 * organisation owner with one restaurant starts in that restaurant, like
 * before there were organisations (lib/organisation/landing.ts).
 */
export default async function PlatformRoot() {
  const overview = await loadAccessOverview();
  if (!overview) redirect("/login");
  redirect(landingPath(overview));
}
