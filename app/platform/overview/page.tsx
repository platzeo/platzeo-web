import { redirect } from "next/navigation";
import { OrganisationOverview } from "@/components/platform/overview/organisation-overview";
import { PlatformOverview } from "@/components/platform/overview/platform-overview";
import { signInPath } from "@/lib/permissions/identity";
import { loadAccessOverview } from "@/lib/permissions/overview";

/**
 * Landing page of /platform. Platform staff see the numbers of the whole
 * platform, an organisation owner sees the locations of the organisation.
 */
export default async function OverviewPage() {
  const access = await loadAccessOverview();
  if (!access) redirect(await signInPath());
  if (access.accountPermissions.includes("platform.billing.read")) return <PlatformOverview />;
  return <OrganisationOverview />;
}
