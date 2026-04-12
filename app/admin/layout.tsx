import { AdminProvider } from "@/lib/store";
import { Sidebar } from "@/components/admin/sidebar";
import { NewReservationModal } from "@/components/admin/new-reservation-modal";
import { ReservationDetail } from "@/components/admin/reservation-detail";

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <AdminProvider>
      <div className="flex min-h-screen bg-[var(--color-surface)]">
        <Sidebar />
        <div className="flex-1 flex flex-col min-w-0">
          {children}
        </div>
      </div>
      {/* Global admin modals - rendered here so they overlay the full layout */}
      <NewReservationModal />
      <ReservationDetail />
    </AdminProvider>
  );
}
