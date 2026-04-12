"use client";

import { useState } from "react";
import { Bell, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NotificationPanel } from "@/components/admin/notification-panel";
import { useAdminStore } from "@/lib/store";
import { formatDate } from "@/lib/utils";

interface AdminHeaderProps {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}

export function AdminHeader({ title, subtitle, action }: AdminHeaderProps) {
  const today = new Date();
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const { reservations } = useAdminStore();
  const pendingCount = reservations.filter((r) => r.status === "pending").length;

  return (
    <>
      <header className="flex items-center justify-between px-8 py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <div>
          <h1 className="font-display text-xl font-semibold text-[var(--color-on-surface)] leading-tight">
            {title}
          </h1>
          {subtitle ? (
            <p className="text-sm text-[var(--color-on-surface-variant)] mt-0.5">{subtitle}</p>
          ) : (
            <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
              {formatDate(today)}
            </p>
          )}
        </div>
        <div className="flex items-center gap-3">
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
      {label}
    </Button>
  );
}
