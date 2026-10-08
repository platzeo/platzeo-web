"use client";

// The dialog of the guest pages (event sign-up, activity booking).
//
// On the booking page it lies on top of the page: a sheet from the bottom on
// a phone, a centred panel on wider screens. Escape and a click next to it
// close it, the focus stays inside while it is open and returns to the
// button that opened it. The browser's Back button closes it as well: the
// component that opens the dialog ties it to the history (history-depth.ts).
//
// In the embed (`inline`) it is part of the page instead. The frame on the
// restaurant's website is as tall as its content and does not scroll, so a
// layer over "the whole screen" would cover the whole frame and put the
// form wherever the middle of the frame happens to be, usually out of sight.

import { useEffect, useId, useRef, type ReactNode } from "react";
import { ArrowLeft, X } from "lucide-react";

/** Field label and input of the guest dialogs, in one place. */
export const DIALOG_LABEL_CLASS =
  "text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-1";
export const DIALOG_INPUT_CLASS =
  "w-full text-sm bg-transparent border-b border-[var(--color-outline-variant)] py-2 text-[var(--color-on-surface)] focus:outline-none focus:border-[var(--color-primary-text)]";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface GuestDialogProps {
  title: string;
  /** Lines under the title (date, price …). */
  subtitle?: ReactNode;
  closeLabel: string;
  onClose: () => void;
  /** Arrow in front of the title (an earlier step of the same dialog). */
  onBack?: (() => void) | null;
  backLabel?: string;
  /** Embed: part of the page, not a layer over it. */
  inline?: boolean;
  children: ReactNode;
}

export function GuestDialog({
  title,
  subtitle,
  closeLabel,
  onClose,
  onBack,
  backLabel,
  inline = false,
  children,
}: GuestDialogProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  // Focus goes into the dialog and back to where it came from.
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = panelRef.current;
    panel?.focus({ preventScroll: !inline });
    if (inline) panel?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    return () => {
      if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
    };
  }, [inline]);

  // The page behind a layer must not scroll under the guest's finger.
  useEffect(() => {
    if (inline) return;
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = before;
    };
  }, [inline]);

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== "Tab" || inline) return;
    const panel = panelRef.current;
    if (!panel) return;
    const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
    if (items.length === 0) {
      e.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const current = document.activeElement;
    if (e.shiftKey && (current === first || current === panel)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && current === last) {
      e.preventDefault();
      first.focus();
    }
  }

  const header = (
    <div className="flex items-start justify-between gap-2 p-5 border-b border-[var(--color-surface-container)]">
      <div className="flex items-start gap-1 min-w-0">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label={backLabel}
            className="w-10 h-10 -ml-2.5 -mt-2 flex-shrink-0 flex items-center justify-center rounded-md text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)]"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
        )}
        <div className="min-w-0">
          {/* The title is the restaurant's text and may be one long German
              compound: it breaks inside the word instead of pushing the
              close button off the screen. */}
          <h3
            id={titleId}
            className="font-display text-base font-semibold text-[var(--color-on-surface)] [overflow-wrap:anywhere]"
          >
            {title}
          </h3>
          {subtitle && (
            <div className="text-xs text-[var(--color-on-surface-variant)] mt-1 space-y-0.5">{subtitle}</div>
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label={closeLabel}
        className="w-10 h-10 -mt-2 -mr-2.5 flex-shrink-0 flex items-center justify-center rounded-md text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)]"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );

  if (inline) {
    return (
      <div
        ref={panelRef}
        role="group"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="bg-[var(--color-surface-container-lowest)] rounded-xl scroll-mt-4 focus:outline-none"
        style={{ boxShadow: "var(--shadow-ambient)" }}
      >
        {header}
        <div className="p-5">{children}</div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="relative bg-[var(--color-surface-container-lowest)] w-full sm:max-w-md sm:rounded-xl rounded-t-xl max-h-[90dvh] overflow-y-auto overscroll-contain focus:outline-none"
      >
        {header}
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}
