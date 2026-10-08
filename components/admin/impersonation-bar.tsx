"use client";

import { ArrowLeft, Shield } from "lucide-react";

/**
 * Shown while a platform account is inside a restaurant. `mode` says whether
 * it can change things ("admin") or only look ("support"); the entry ends by
 * itself at `expiresAt`.
 */
export function ImpersonationBar({
  restaurantName,
  mode,
  expiresAt,
}: {
  restaurantName: string;
  mode: "admin" | "support";
  expiresAt: string;
}) {
  async function handleBack() {
    await fetch("/api/platform/impersonate/clear", { method: "POST" });
    window.location.href = "/platform/restaurants";
  }

  // Fixed time zone, so the server render and the browser agree.
  const until = new Date(expiresAt).toLocaleTimeString("de-DE", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Berlin",
  });

  return (
    <div className="flex items-center justify-between gap-3 px-4 py-2 bg-[var(--color-primary)] text-white text-sm">
      <div className="flex items-center gap-2 min-w-0">
        <Shield className="w-3.5 h-3.5 flex-shrink-0" />
        <span className="truncate">
          {mode === "support" ? (
            <>
              Sie sehen <strong>{restaurantName}</strong> als Plattform-Support, nur lesend
            </>
          ) : (
            <>
              Sie arbeiten in <strong>{restaurantName}</strong> als Plattform-Admin
            </>
          )}
          <span className="opacity-75">, bis {until} Uhr</span>
        </span>
      </div>
      <button
        onClick={handleBack}
        className="flex flex-shrink-0 items-center gap-1.5 px-3 py-1 rounded-md bg-white/15 hover:bg-white/25 transition-colors text-xs font-medium cursor-pointer"
      >
        <ArrowLeft className="w-3 h-3" />
        Zurück zur Plattform
      </button>
    </div>
  );
}
