import { redirect } from "next/navigation";
import { PlatformSidebar } from "@/components/platform/sidebar";
import { PlatformMobileBar } from "@/components/platform/mobile-bar";
import { AccessProvider } from "@/components/access-provider";
import { PageGate } from "@/components/page-gate";
import { SessionProvider } from "@/components/session-provider";
import { signInPath } from "@/lib/permissions/identity";
import { loadAccessOverview } from "@/lib/permissions/overview";

export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  const overview = await loadAccessOverview();
  if (!overview) redirect(await signInPath());
  // The platform area is for accounts that hold something above the
  // restaurant: platform staff and organisation owners.
  if (overview.accountPermissions.length === 0) redirect("/admin/dashboard");

  return (
    <SessionProvider>
      <AccessProvider overview={overview}>
        <div className="flex min-h-screen bg-[var(--color-surface)]">
          <PlatformSidebar />
          <div className="flex-1 flex flex-col min-w-0 w-full">
            {/* The menu button's own row on a phone (PF-03). */}
            <PlatformMobileBar />
            <PageGate area="platform">{children}</PageGate>
          </div>
        </div>
      </AccessProvider>
    </SessionProvider>
  );
}
