"use client";

import { useEffect } from "react";
import { ArrowLeft, Shield } from "lucide-react";
import { formatUntil, useTimeLeft } from "@/components/admin/access/role-context";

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
    // A full load: nothing of the restaurant that was entered may stay on the page.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = "/platform/restaurants";
  }

  const { left, over } = useTimeLeft(expiresAt);

  // Once the time is up every request is refused. Load the page again, which
  // then says so, instead of leaving a screen full of failing buttons.
  // Only once per entry: a browser clock that runs ahead must not reload in
  // a loop while the server still accepts the entry.
  useEffect(() => {
    if (!over) return;
    const key = `platzeo-entry-ended:${expiresAt}`;
    try {
      if (window.sessionStorage.getItem(key)) return;
      window.sessionStorage.setItem(key, "1");
    } catch {
      return;
    }
    window.location.reload();
  }, [over, expiresAt]);

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-4 py-2 bg-[var(--color-primary)] text-white text-sm">
      <div className="flex min-w-0 items-start gap-2">
        <Shield className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden />
        <p className="min-w-0 break-words leading-snug">
          {mode === "support" ? (
            <>
              Sie sehen <strong>{restaurantName}</strong> als Plattform-Support, nur lesend
            </>
          ) : (
            <>
              Sie arbeiten in <strong>{restaurantName}</strong> als Plattform-Admin
            </>
          )}
          <span className="opacity-80">
            , bis {formatUntil(expiresAt)} Uhr{left ? ` (noch ${left})` : ""}
          </span>
        </p>
      </div>
      <button
        onClick={handleBack}
        className="flex flex-shrink-0 items-center gap-1.5 px-3 py-1 rounded-md bg-white/15 hover:bg-white/25 transition-colors text-xs font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:px-4 [@media(pointer:coarse)]:text-sm"
      >
        <ArrowLeft className="w-3 h-3" aria-hidden />
        Zurück zur Plattform
      </button>
    </div>
  );
}
