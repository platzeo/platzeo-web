"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Bell, Check, MoreHorizontal, Plus, Menu, UserPlus, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NotificationPanel } from "@/components/admin/notification-panel";
import { useAdminStore } from "@/lib/store";
import { useAccess } from "@/components/access-provider";

/** One entry of the overflow menu of the header on a phone. */
export interface HeaderMenuItem {
  key: string;
  label: string;
  icon?: LucideIcon;
  /** A link … */
  href?: string;
  /** … or an action. */
  onSelect?: () => void;
  /** For a choice between views: the one that is shown. */
  checked?: boolean;
}

interface AdminHeaderProps {
  title: string;
  /** A fact about what is shown (a day, a number), never what the page is for. */
  subtitle?: string;
  /** The same in fewer letters, for a phone, where two buttons stand beside it. */
  shortSubtitle?: string;
  /** Always beside the title; on a phone keep it to two buttons. */
  action?: React.ReactNode;
  /**
   * Further actions: `inline` from md up, the same as `items` in one menu
   * behind "Weitere Aktionen" on a phone, so the header keeps one row
   * there (AR-05).
   */
  more?: { inline: React.ReactNode; items: HeaderMenuItem[] };
}

/** The overflow menu of the header on a phone. */
function HeaderMenu({ items }: { items: HeaderMenuItem[] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (items.length === 0) return null;
  const row =
    "flex w-full min-h-11 items-center gap-3 px-3 text-left text-sm text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-low)] cursor-pointer";
  return (
    <div ref={root} className="relative md:hidden">
      <button
        type="button"
        aria-label="Weitere Aktionen"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((v) => !v)}
        className="w-11 h-11 flex-shrink-0 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)] transition-colors cursor-pointer"
      >
        <MoreHorizontal className="w-5 h-5" />
      </button>
      {open && (
        <div
          id={menuId}
          role="menu"
          className="absolute right-0 top-full z-30 mt-1 min-w-52 rounded-md bg-[var(--color-surface-container-lowest)] py-1 floating"
        >
          {items.map((item) => {
            const Icon = item.checked ? Check : item.icon;
            const content = (
              <>
                <span className="w-4 h-4 flex-shrink-0 flex items-center justify-center" aria-hidden>
                  {Icon && <Icon className="w-4 h-4 text-[var(--color-on-surface-variant)]" />}
                </span>
                {item.label}
              </>
            );
            return item.href ? (
              <Link key={item.key} href={item.href} role="menuitem" className={row} onClick={() => setOpen(false)}>
                {content}
              </Link>
            ) : (
              <button
                key={item.key}
                type="button"
                role={item.checked === undefined ? "menuitem" : "menuitemradio"}
                aria-checked={item.checked}
                className={row}
                onClick={() => {
                  setOpen(false);
                  item.onSelect?.();
                }}
              >
                {content}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function AdminHeader({ title, subtitle, shortSubtitle, action, more }: AdminHeaderProps) {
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
          contents wrap, so nothing is pushed out of the viewport. On a phone
          the header stays at the top while the page scrolls: the menu
          button keeps its own row and never lies over the page (PF-03). */}
      <header className="max-md:sticky max-md:top-0 max-md:z-20 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 sm:px-8 py-2 sm:min-h-[4.5rem] bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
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
            {subtitle && (
              <p className="truncate text-sm text-[var(--color-on-surface-variant)] mt-0.5">
                {shortSubtitle ? (
                  <>
                    <span className="sm:hidden">{shortSubtitle}</span>
                    <span className="max-sm:hidden">{subtitle}</span>
                  </>
                ) : (
                  subtitle
                )}
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 sm:gap-3 min-w-0 max-w-full ml-auto [&>div]:flex-wrap [&>div]:justify-end [&>div]:min-w-0">
          {action}
          {more && <div className="hidden md:flex items-center gap-2">{more.inline}</div>}
          {more && <HeaderMenu items={more.items} />}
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
