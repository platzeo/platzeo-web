"use client";

import { useId } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useDialog } from "./use-dialog";
import { DiscardBar } from "./discard-bar";

interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  width?: string;
  /**
   * The drawer holds input that is not saved yet: Escape, the backdrop and
   * the close button then ask before they close it.
   */
  dirty?: boolean;
  /**
   * What is done with the thing shown. It stays at the lower edge while the
   * content scrolls, so nobody scrolls for it.
   */
  footer?: React.ReactNode;
}

export function Drawer({ open, onClose, title, children, width = "max-w-sm", dirty, footer }: DrawerProps) {
  const titleId = useId();
  const { panelRef, confirming, requestClose, discard, keepEditing } = useDialog(open, onClose, dirty);

  return (
    <div
      className={cn(
        "fixed inset-0 z-50 flex justify-end",
        !open && "pointer-events-none"
      )}
      // A closed drawer stays in the page for its slide animation; it must
      // not be reachable by Tab or read out.
      inert={!open}
    >
      {/* Backdrop */}
      <div
        className={cn(
          "absolute inset-0 bg-black/30 transition-opacity duration-200",
          open ? "opacity-100" : "opacity-0 pointer-events-none"
        )}
        onClick={requestClose}
      />
      {/* Panel */}
      <div
        ref={panelRef}
        // Only an open drawer is a dialog; a closed one is just markup
        // waiting off-screen.
        role={open ? "dialog" : undefined}
        aria-modal={open ? true : undefined}
        aria-labelledby={open && title ? titleId : undefined}
        tabIndex={-1}
        className={cn(
          "relative bg-[var(--color-surface-container-lowest)] h-full w-full flex flex-col outline-none",
          "transition-transform duration-250 ease-out",
          width,
          open ? "translate-x-0" : "translate-x-full"
        )}
      >
        {title && (
          <div className="flex items-center justify-between gap-3 pl-4 sm:pl-6 pr-1.5 sm:pr-3 py-2 border-b border-[var(--color-surface-container)] flex-shrink-0">
            <h2
              id={titleId}
              className="font-display text-base font-semibold text-[var(--color-on-surface)] min-w-0 break-words"
            >
              {title}
            </h2>
            <button
              type="button"
              onClick={requestClose}
              aria-label="Schließen"
              className="w-11 h-11 flex-shrink-0 flex items-center justify-center rounded-md text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        {confirming && <DiscardBar onKeep={keepEditing} onDiscard={discard} />}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-5">{children}</div>
        {footer && (
          <div className="flex-shrink-0 max-h-[70%] overflow-y-auto border-t border-[var(--color-surface-container)] px-4 sm:px-6 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
