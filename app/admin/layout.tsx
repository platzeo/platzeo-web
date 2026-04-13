import { AdminProvider } from "@/lib/store";
import { Sidebar } from "@/components/admin/sidebar";
import { NewReservationModal } from "@/components/admin/new-reservation-modal";
import { ReservationDetail } from "@/components/admin/reservation-detail";
import { VerifyEmailBanner } from "@/components/admin/verify-email-banner";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { passwordResetTokens } from "@/lib/db/schema";
import { and, eq, gt, isNull } from "drizzle-orm";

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
          gt(passwordResetTokens.expiresAt, new Date()),
          isNull(passwordResetTokens.usedAt)
        )
      )
      .limit(1);
    needsEmailVerification = !!pending;
  }

  return (
    <AdminProvider>
      <div className="flex min-h-screen bg-[var(--color-surface)]">
        <Sidebar />
        <div className="flex-1 flex flex-col min-w-0">
          {needsEmailVerification && session?.user?.email && (
            <VerifyEmailBanner email={session.user.email} />
          )}
          {children}
        </div>
      </div>
      {/* Global admin modals - rendered here so they overlay the full layout */}
      <NewReservationModal />
      <ReservationDetail />
    </AdminProvider>
  );
}
