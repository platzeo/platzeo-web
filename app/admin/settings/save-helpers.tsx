"use client";

import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";

/** A sentence the owner can act on, whatever the server or the network said. */
export function readableError(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.status === 401) return "Sie sind nicht mehr angemeldet. Bitte melden Sie sich erneut an.";
    if (err.status === 403) return err.message || "Dafür fehlt Ihnen die Berechtigung.";
    // A 5xx carries no text for people ("Internal Server Error").
    if (err.status >= 500) return "Der Server hat einen Fehler gemeldet. Bitte versuchen Sie es in einem Moment erneut.";
    return err.message || fallback;
  }
  return "Keine Verbindung zum Server. Bitte prüfen Sie Ihre Internetverbindung.";
}

/** Save button with its message directly above it. */
export function SaveRow({
  saved,
  saving,
  disabled,
  error,
  onSave,
  children,
}: {
  saved: boolean;
  saving: boolean;
  disabled?: boolean;
  error?: string | null;
  onSave: () => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      {error && (
        <p className="text-sm text-[var(--color-error)]" role="alert">{error}</p>
      )}
      <div className="flex items-center gap-3 flex-wrap">
        <Button
          onClick={onSave}
          disabled={saved || saving || disabled}
          className={cn("transition-all", saved && "bg-[var(--color-status-confirmed)] opacity-100")}
        >
          {saved ? (
            <span className="flex items-center gap-2">
              <Check className="w-4 h-4" />
              Gespeichert
            </span>
          ) : saving ? (
            "Speichern…"
          ) : (
            "Speichern"
          )}
        </Button>
        {children}
      </div>
    </div>
  );
}

/** Note for a role that may look at a section but not change it. */
export function ReadOnlyNote({ what }: { what: string }) {
  return (
    <p className="text-sm text-[var(--color-on-surface-variant)]">
      Ihre Rolle darf {what} ansehen, aber nicht ändern.
    </p>
  );
}
