"use client";

import { useState } from "react";
import { Bell, Plus, Menu, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NotificationPanel } from "@/components/admin/notification-panel";
import { useAdminStore } from "@/lib/store";
import { formatDate } from "@/lib/utils";
import { todayAsLocalDate } from "@/lib/dates";

interface AdminHeaderProps {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}

export function AdminHeader({ title, subtitle, action }: AdminHeaderProps) {
  // The restaurant's day, whatever zone the browser (or the server that
  // renders this first) is in.
  const today = todayAsLocalDate();
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const { reservations, setSidebarOpen } = useAdminStore();
  const pendingCount = reservations.filter((r) => r.status === "pending").length;

  return (
    <>
      <header className="flex items-center justify-between px-4 sm:px-8 py-4 sm:py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setSidebarOpen(true)}
            className="w-9 h-9 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)] transition-colors md:hidden"
          >
            <Menu className="w-5 h-5" />
          </button>
          <div>
            <h1 className="font-display text-lg sm:text-xl font-semibold text-[var(--color-on-surface)] leading-tight">
              {title}
            </h1>
            {subtitle ? (
              <p className="text-sm text-[var(--color-on-surface-variant)] mt-0.5">{subtitle}</p>
            ) : (
              <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5 hidden sm:block">
                {formatDate(today)}
              </p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 sm:gap-3">
          {action}
          <button
            onClick={() => setNotificationsOpen(true)}
            className="relative w-9 h-9 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)] transition-colors cursor-pointer"
          >
            <Bell className="w-4 h-4" />
            {pendingCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--color-error)] text-white text-[10px] font-bold flex items-center justify-center">
                {pendingCount}
              </span>
            )}
          </button>
        </div>
      </header>

      <NotificationPanel
        open={notificationsOpen}
        onClose={() => setNotificationsOpen(false)}
      />
    </>
  );
}

export function QuickAddButton({ label = "Reservierung" }: { label?: string }) {
  const { openNewReservation } = useAdminStore();
  return (
    <Button size="sm" variant="primary" onClick={openNewReservation}>
      <Plus className="w-3.5 h-3.5" />
      <span className="hidden sm:inline">{label}</span>
    </Button>
  );
}

export function QuickWalkInButton({ label = "Walk-in" }: { label?: string }) {
  const { openNewWalkin } = useAdminStore();
  return (
    <Button size="sm" variant="secondary" onClick={openNewWalkin}>
      <UserPlus className="w-3.5 h-3.5" />
      <span className="hidden sm:inline">{label}</span>
    </Button>
  );
}
