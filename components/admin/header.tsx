"use client";

import { useState } from "react";
import { Bell, Plus, Menu, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NotificationPanel } from "@/components/admin/notification-panel";
import { useAdminStore } from "@/lib/store";
import { useAccess } from "@/components/access-provider";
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
  // Every open request from today on, whatever day a page is looking at.
  const { openRequests, openRequestsError, setSidebarOpen } = useAdminStore();
  const pendingCount = openRequests?.length ?? 0;
  // The count did not arrive: that is not "no requests".
  const pendingUnknown = openRequests === null && openRequestsError !== null;

  return (
    <>
      {/* Title on the left, actions and the bell on the right. When they do
          not fit side by side, the right part moves to a second line and its
          contents wrap, so nothing is pushed out of the viewport. */}
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 sm:px-8 py-3 sm:py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-[1_1_9rem]">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Menü öffnen"
            className="w-11 h-11 -ml-2 flex-shrink-0 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)] transition-colors md:hidden"
          >
            <Menu className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h1 className="font-display text-lg sm:text-xl font-semibold text-[var(--color-on-surface)] leading-tight truncate">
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
        <div className="flex flex-wrap items-center justify-end gap-2 sm:gap-3 min-w-0 max-w-full ml-auto [&>div]:flex-wrap [&>div]:justify-end [&>div]:min-w-0">
          {action}
          <button
            type="button"
            onClick={() => setNotificationsOpen(true)}
            aria-label={
              pendingUnknown
                ? "Benachrichtigungen, offene Anfragen nicht geladen"
                : pendingCount > 0
                  ? `Benachrichtigungen, ${pendingCount} offene ${pendingCount === 1 ? "Anfrage" : "Anfragen"}`
                  : "Benachrichtigungen"
            }
            className="relative w-11 h-11 md:pointer-fine:w-9 md:pointer-fine:h-9 flex-shrink-0 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)] transition-colors cursor-pointer"
          >
            <Bell className="w-4 h-4" />
            {pendingUnknown ? (
              <span
                aria-hidden
                className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--color-surface-container-lowest)] border border-[var(--color-error)] text-[var(--color-error)] text-[11px] font-bold flex items-center justify-center"
              >
                ?
              </span>
            ) : (
              pendingCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--color-error)] text-white text-[10px] font-bold flex items-center justify-center">
                  {pendingCount}
                </span>
              )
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

/** Hidden for roles that may not enter reservations. */
export function QuickAddButton({ label = "Reservierung" }: { label?: string }) {
  const { openNewReservation } = useAdminStore();
  const { can } = useAccess();
  if (!can("reservations.create")) return null;
  return (
    <Button size="sm" variant="primary" onClick={openNewReservation} aria-label="Neue Reservierung" className="max-md:h-11 max-md:min-w-11 pointer-coarse:h-11 pointer-coarse:min-w-11">
      <Plus className="w-3.5 h-3.5" />
      <span className="hidden sm:inline">{label}</span>
    </Button>
  );
}

/** Hidden for roles that may not enter reservations. */
export function QuickWalkInButton({ label = "Walk-in" }: { label?: string }) {
  const { openNewWalkin } = useAdminStore();
  const { can } = useAccess();
  if (!can("reservations.create")) return null;
  return (
    <Button size="sm" variant="secondary" onClick={openNewWalkin} aria-label="Walk-in platzieren" className="max-md:h-11 max-md:min-w-11 pointer-coarse:h-11 pointer-coarse:min-w-11">
      <UserPlus className="w-3.5 h-3.5" />
      <span className="hidden sm:inline">{label}</span>
    </Button>
  );
}
