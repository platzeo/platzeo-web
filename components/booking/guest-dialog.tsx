"use client";

// The dialog of the guest pages (event sign-up, activity booking).
//
// On the booking page it lies on top of the page: a sheet from the bottom on
// a phone, a centred panel on wider screens. Escape and a click next to it
// close it, the focus stays inside while it is open and returns to the
// button that opened it. The browser's Back button closes it as well: the
// component that opens the dialog ties it to the history (history-depth.ts).
//
// A dialog with several steps names the one it shows (`step`). The button
// that led to the next step is removed with its step, and the browser then
// puts the focus on the page behind the dialog: Escape did nothing there and
// a screen reader was left outside. So the focus goes back to the panel on
// every step, and Escape is also heard on the document.
//
// In the embed (`inline`) it is part of the page instead. The frame on the
// restaurant's website is as tall as its content and does not scroll, so a
// layer over "the whole screen" would cover the whole frame and put the
// form wherever the middle of the frame happens to be, usually out of sight.

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, X } from "lucide-react";
import { cn } from "@/lib/utils";

/** Field label and input of the guest dialogs, in one place. */
export const DIALOG_LABEL_CLASS =
  "text-sm font-medium text-[var(--color-on-surface-variant)] block mb-1";
export const DIALOG_INPUT_CLASS =
  "w-full text-sm pointer-coarse:min-h-11 pointer-coarse:text-base bg-transparent border-b border-[var(--color-outline-variant)] py-2 text-[var(--color-on-surface)] focus:outline-none focus:border-[var(--color-primary-text)]";

/** For how many: what is typed may be empty for a moment, or 4 after the 1 became 14. */
export function PartySizeField({ id, value, max, onChange }: { id: string; value: number; max: number; onChange: (n: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <input
      id={id}
      name="partySize"
      type="number"
      inputMode="numeric"
      min={1}
      max={Number.isFinite(max) ? max : undefined}
      required
      value={typed ?? String(value)}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        setTyped(e.target.value);
        const n = parseInt(e.target.value, 10);
        if (n >= 1) onChange(Math.min(max, n));
      }}
      onBlur={() => setTyped(null)}
      className={DIALOG_INPUT_CLASS}
    />
  );
}

/** The last word of a dialog: what happened, and the way out. */
export function DialogDone({ title, text, closeLabel, onClose }: { title: string; text: string; closeLabel: string; onClose: () => void }) {
  return (
    <div role="status" className="space-y-2">
      <p className="font-display text-xl font-semibold text-[var(--color-on-surface)]">{title}</p>
      <p className="text-sm text-[var(--color-on-surface-variant)] [overflow-wrap:anywhere]">{text}</p>
      <button type="button" onClick={onClose} className="min-h-11 text-sm font-medium text-[var(--color-primary-text)] hover:underline">
        {closeLabel}
      </button>
    </div>
  );
}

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
  /** Which step the dialog shows; a change brings the focus back to the panel. */
  step?: string;
  /**
   * Where the focus goes on closing when the element that opened the dialog
   * is gone: the embed hides its list while the form is open and draws it
   * again afterwards, so the button is a new element.
   */
  restoreFocus?: () => HTMLElement | null;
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
  step,
  restoreFocus,
  children,
}: GuestDialogProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  // The newest callbacks, for effects that must not run again when they change.
  const onCloseRef = useRef(onClose);
  const restoreFocusRef = useRef(restoreFocus);
  useEffect(() => {
    onCloseRef.current = onClose;
    restoreFocusRef.current = restoreFocus;
  });

  // Focus goes into the dialog and back to where it came from.
  useEffect(() => {
    // In the embed the button that opened the form is gone by now (the list
    // is hidden while the form is open) and the focus lies on the body:
    // that is "no opener", so closing asks `restoreFocus` for the new button.
    const active = document.activeElement;
    const opener = active instanceof HTMLElement && active !== document.body ? active : null;
    const panel = panelRef.current;
    panel?.focus({ preventScroll: !inline });
    if (inline) panel?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    return () => {
      const target = opener && document.contains(opener) ? opener : (restoreFocusRef.current?.() ?? null);
      target?.focus({ preventScroll: true });
    };
  }, [inline]);

  // A new step: the control that had the focus is gone, so the panel takes
  // it again (it is labelled by the title) and shows its top.
  const shownStep = useRef(step);
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    const panel = panelRef.current;
    if (!panel) return;
    // In the embed the guest may be somewhere else on the page by now.
    const current = document.activeElement;
    if (inline && current && current !== document.body && !panel.contains(current)) return;
    panel.focus({ preventScroll: !inline });
    if (inline) panel.scrollIntoView({ block: "nearest", behavior: "smooth" });
    else panel.scrollTop = 0;
  }, [step, inline]);

  // Escape with the focus outside the panel (lost to the page, or never
  // inside). The panel's own handler below has the keys pressed inside it.
  useEffect(() => {
    function onDocumentKey(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const panel = panelRef.current;
      const current = document.activeElement;
      if (panel && current && panel.contains(current)) return;
      // In the embed the form is part of the page: Escape in another control
      // of the page (the table form above) is not meant for it.
      if (inline && current && current !== document.body) return;
      onCloseRef.current();
    }
    document.addEventListener("keydown", onDocumentKey);
    return () => document.removeEventListener("keydown", onDocumentKey);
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
    <div className={cn("flex justify-between gap-2 border-b border-[var(--color-surface-container)]", subtitle ? "items-start" : "items-center", inline ? "pb-4" : subtitle ? "p-5" : "px-5 py-2")}>
      <div className={cn("flex gap-1 min-w-0", subtitle ? "items-start" : "items-center")}>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label={backLabel}
            className={cn("w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 -ml-2.5 flex-shrink-0 flex items-center justify-center rounded-md text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)]", subtitle && "-mt-2")}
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
        className={cn("w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 -mr-2.5 flex-shrink-0 flex items-center justify-center rounded-md text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)]", subtitle && "-mt-2")}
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
        className="scroll-mt-4 focus:outline-none"
      >
        {header}
        <div className="pt-5">{children}</div>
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
        className="relative bg-[var(--color-surface-container-lowest)] w-full sm:max-w-md sm:rounded-xl rounded-t-xl max-h-[90dvh] overflow-y-auto overscroll-contain focus:outline-none floating"
      >
        {header}
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}
