import { redirect } from "next/navigation";
import { AdminProvider } from "@/lib/store";
import { Sidebar } from "@/components/admin/sidebar";
import { NewReservationModal } from "@/components/admin/new-reservation-modal";
import { WalkInModal } from "@/components/admin/walkin-modal";
import { ReservationDetail } from "@/components/admin/reservation-detail";
import { AdminNotice } from "@/components/admin/notice";
import { VerifyEmailBanner } from "@/components/admin/verify-email-banner";
import { BillingNotice } from "@/components/admin/billing-notice";
import { ArchivedBanner } from "@/components/admin/archived-banner";
import { SetupGuide } from "@/components/organisation/setup-guide";
import { SoleOwnerProvider } from "@/components/organisation/sole-owner";
import { isSoleRestaurantOwner } from "@/lib/organisation/ownership";
import { ImpersonationBar } from "@/components/admin/impersonation-bar";
import { NoRestaurant } from "@/components/admin/no-restaurant";
import { AccessProvider } from "@/components/access-provider";
import { PageGate } from "@/components/page-gate";
import { SessionProvider } from "@/components/session-provider";
import { db } from "@/lib/db";
import { passwordResetTokens } from "@/lib/db/schema";
import { loadAccessOverview } from "@/lib/permissions/overview";
import { and, eq, gt, isNull } from "drizzle-orm";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  // Who is signed in, which restaurant is active and what they may do there.
  // The same resolution every API route uses (lib/permissions).
  const overview = await loadAccessOverview();
  if (!overview) redirect("/login");

  // No usable restaurant: nothing chosen, access lost, locked by the
  // platform, or archived and the person holds nothing that still works
  // there. The admin itself would only show failing requests.
  if (
    overview.restaurantState !== "active" ||
    overview.restaurant?.locked ||
    overview.restaurant?.archived === "closed"
  ) {
    return (
      <SessionProvider>
        <NoRestaurant overview={overview} />
      </SessionProvider>
    );
  }

  const [pending] = await db
    .select({ id: passwordResetTokens.id })
    .from(passwordResetTokens)
    .where(
      and(
        eq(passwordResetTokens.userId, overview.user.id),
        // Only a pending *invite* means the account is not activated yet;
        // an admin-triggered password reset must not show this banner.
        eq(passwordResetTokens.purpose, "invite"),
        gt(passwordResetTokens.expiresAt, new Date()),
        isNull(passwordResetTokens.usedAt)
      )
    )
    .limit(1);
  const needsEmailVerification = !!pending;
  // Whoever signed up owns the one restaurant of their organisation: to them
  // the admin looks as it did before there were organisations.
  const soleOwner = await isSoleRestaurantOwner(overview);

  return (
    <SessionProvider>
      <AccessProvider overview={overview}>
        <SoleOwnerProvider value={soleOwner}>
        <AdminProvider>
          <div className="flex flex-col h-screen bg-[var(--color-surface)]">
            {overview.entry && overview.restaurant && (
              <div className="flex-shrink-0">
                <ImpersonationBar
                  restaurantName={overview.restaurant.name}
                  mode={overview.entry.mode}
                  expiresAt={overview.entry.expiresAt}
                />
              </div>
            )}
            <div className="flex flex-1 min-h-0">
              <Sidebar />
              <div className="flex-1 flex flex-col min-w-0 w-full overflow-y-auto">
                {needsEmailVerification && <VerifyEmailBanner email={overview.user.email} />}
                <ArchivedBanner />
                <BillingNotice />
                <SetupGuide />
                <PageGate area="admin">{children}</PageGate>
              </div>
            </div>
          </div>
          {/* Global admin modals - rendered here so they overlay the full layout */}
          <NewReservationModal />
          <WalkInModal />
          <ReservationDetail />
          <AdminNotice />
        </AdminProvider>
        </SoleOwnerProvider>
      </AccessProvider>
    </SessionProvider>
  );
}
