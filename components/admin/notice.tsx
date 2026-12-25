"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useAdminStore } from "@/lib/store";
import { adminErrorMessage } from "@/lib/admin-errors";
import { cn } from "@/lib/utils";

/** How long a confirmation stays; one with an action (undo) stays longer. */
const PLAIN_MS = 5_000;
const ACTION_MS = 12_000;

/**
 * The line that confirms what just happened ("Reservierung storniert") and,
 * where a mis-tap can be taken back, offers to do so. Announced to screen
 * readers; it never takes the focus away from what staff are doing.
 */
export function AdminNotice() {
  const { notice, dismissNotice, showNotice } = useAdminStore();
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(dismissNotice, notice.action ? ACTION_MS : PLAIN_MS);
    return () => window.clearTimeout(timer);
  }, [notice, dismissNotice]);

  if (!notice) return null;

  const isError = notice.tone === "error";

  async function runAction() {
    if (!notice?.action || running) return;
    setRunning(true);
    try {
      await notice.action.run();
    } catch (err) {
      showNotice({ tone: "error", text: adminErrorMessage(err) });
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="fixed inset-x-0 bottom-0 z-[60] flex justify-center px-3 pb-4 pointer-events-none">
      <div
        role={isError ? "alert" : "status"}
        aria-live={isError ? "assertive" : "polite"}
        className={cn(
          "pointer-events-auto flex items-center gap-2 max-w-xl w-full sm:w-auto rounded-lg pl-4 pr-1 py-1 text-sm",
          "shadow-[0px_12px_32px_rgba(25,28,30,0.24)]",
          isError
            ? "bg-[var(--color-error-container)] text-[var(--color-on-error-container)]"
            : "bg-[var(--color-inverse-surface)] text-[var(--color-inverse-on-surface,#fff)]",
        )}
      >
        <p className="flex-1 min-w-0 py-2 leading-snug whitespace-pre-line">{notice.text}</p>
        {notice.action && (
          <button
            type="button"
            onClick={runAction}
            disabled={running}
            className="h-11 px-3 rounded-md font-semibold underline underline-offset-2 disabled:opacity-60 flex-shrink-0"
          >
            {notice.action.label}
          </button>
        )}
        <button
          type="button"
          onClick={dismissNotice}
          aria-label="Hinweis schließen"
          className="w-11 h-11 flex items-center justify-center rounded-md flex-shrink-0 opacity-80 hover:opacity-100"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
