"use client";

import { useEffect, useId } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useDialog } from "./use-dialog";
import { DiscardBar } from "./discard-bar";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  className?: string;
  /**
   * The dialog holds input that is not saved yet: Escape, the backdrop and
   * the close button then ask before they close it.
   */
  dirty?: boolean;
  /** Actions that stay visible at the bottom while the content scrolls. */
  footer?: React.ReactNode;
  /**
   * Why the last action failed. Shown between the content and the footer,
   * where it is on screen whatever part of a long form is scrolled into
   * view: at the end of the content it lies below the fold on a phone, and
   * the tap seems to do nothing.
   */
  error?: React.ReactNode;
}

/** Sent on `window` whenever a `Modal` opens. */
export const DIALOG_OPENED_EVENT = "platzeo:dialog-opened";

export function Modal({ open, onClose, title, children, className, dirty, footer, error }: ModalProps) {
  const titleId = useId();
  const { panelRef, confirming, requestClose, discard, keepEditing } = useDialog(open, onClose, dirty);

  // A confirmation line of the action before lies at the bottom of the
  // screen, on a phone right over this dialog's buttons. Whoever shows such
  // lines (lib/store.tsx in the admin) takes them away when a dialog opens.
  useEffect(() => {
    if (open) window.dispatchEvent(new Event(DIALOG_OPENED_EVENT));
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/40 backdrop-blur-[2px]"
        onClick={requestClose}
      />
      {/* Panel: the header and the footer stay, the content between them scrolls */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        className={cn(
          "relative bg-[var(--color-surface-container-lowest)] w-full flex flex-col outline-none",
          "max-h-[94dvh] sm:max-h-[90vh] rounded-xl",
          "shadow-[0px_24px_64px_rgba(25,28,30,0.18)]",
          className ?? "max-w-lg"
        )}
      >
        {title && (
          <div className="flex-shrink-0 flex items-center justify-between pl-6 pr-3 py-2 border-b border-[var(--color-surface-container)]">
            <h2
              id={titleId}
              className="font-display text-base font-semibold text-[var(--color-on-surface)]"
            >
              {title}
            </h2>
            <button
              type="button"
              onClick={requestClose}
              aria-label="Schließen"
              className="w-11 h-11 flex items-center justify-center rounded-md text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        {confirming && <DiscardBar onKeep={keepEditing} onDiscard={discard} />}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-5">
          {children}
        </div>
        {error && (
          <p
            role="alert"
            className={cn(
              "flex-shrink-0 mx-4 sm:mx-6 mt-2 px-3 py-2 rounded-md text-sm text-[var(--color-error)] bg-[var(--color-error-container)]",
              footer ? "mb-2" : "mb-4",
            )}
          >
            {error}
          </p>
        )}
        {footer && (
          <div className="flex-shrink-0 px-4 sm:px-6 py-3 border-t border-[var(--color-surface-container)] bg-[var(--color-surface-container-lowest)] rounded-b-xl">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
