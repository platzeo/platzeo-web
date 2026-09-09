import { AdminProvider } from "@/lib/store";
import { Sidebar } from "@/components/admin/sidebar";
import { NewReservationModal } from "@/components/admin/new-reservation-modal";
import { WalkInModal } from "@/components/admin/walkin-modal";
import { ReservationDetail } from "@/components/admin/reservation-detail";
import { VerifyEmailBanner } from "@/components/admin/verify-email-banner";
import { ImpersonationBar } from "@/components/admin/impersonation-bar";
import { SessionProvider } from "@/components/session-provider";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { passwordResetTokens, restaurants } from "@/lib/db/schema";
import { and, eq, gt, isNull } from "drizzle-orm";
import { cookies } from "next/headers";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();

  let needsEmailVerification = false;
  if (session?.user?.id) {
    const [pending] = await db
      .select({ id: passwordResetTokens.id })
      .from(passwordResetTokens)
      .where(
        and(
          eq(passwordResetTokens.userId, session.user.id),
          // Only a pending *invite* means the account is not activated yet;
          // an admin-triggered password reset must not show this banner.
          eq(passwordResetTokens.purpose, "invite"),
          gt(passwordResetTokens.expiresAt, new Date()),
          isNull(passwordResetTokens.usedAt)
        )
      )
      .limit(1);
    needsEmailVerification = !!pending;
  }

  // Detect platform admin impersonation
  let impersonatingRestaurantName: string | null = null;
  if (session?.user?.role === "platform_admin") {
    const cookieStore = await cookies();
    const override = cookieStore.get("platform_restaurant_override");
    if (override?.value) {
      const [r] = await db
        .select({ name: restaurants.name })
        .from(restaurants)
        .where(eq(restaurants.id, override.value))
        .limit(1);
      impersonatingRestaurantName = r?.name ?? "Unbekannt";
    }
  }

  return (
    <SessionProvider>
      <AdminProvider>
        <div className="flex flex-col h-screen bg-[var(--color-surface)]">
          {impersonatingRestaurantName && (
            <div className="flex-shrink-0">
              <ImpersonationBar restaurantName={impersonatingRestaurantName} />
            </div>
          )}
          <div className="flex flex-1 min-h-0">
            <Sidebar />
            <div className="flex-1 flex flex-col min-w-0 w-full overflow-y-auto">
              {needsEmailVerification && session?.user?.email && (
                <VerifyEmailBanner email={session.user.email} />
              )}
              {children}
            </div>
          </div>
        </div>
        {/* Global admin modals - rendered here so they overlay the full layout */}
        <NewReservationModal />
        <WalkInModal />
        <ReservationDetail />
      </AdminProvider>
    </SessionProvider>
  );
}
