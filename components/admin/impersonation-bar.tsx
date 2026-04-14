"use client";

import { ArrowLeft, Shield } from "lucide-react";

export function ImpersonationBar({ restaurantName }: { restaurantName: string }) {
  async function handleBack() {
    await fetch("/api/platform/impersonate/clear", { method: "POST" });
    window.location.href = "/platform/restaurants";
  }

  return (
    <div className="flex items-center justify-between px-4 py-2 bg-[var(--color-primary)] text-white text-sm">
      <div className="flex items-center gap-2">
        <Shield className="w-3.5 h-3.5" />
        <span>
          Du siehst <strong>{restaurantName}</strong> als Platform-Admin
        </span>
      </div>
      <button
        onClick={handleBack}
        className="flex items-center gap-1.5 px-3 py-1 rounded-md bg-white/15 hover:bg-white/25 transition-colors text-xs font-medium cursor-pointer"
      >
        <ArrowLeft className="w-3 h-3" />
        Zurück zur Plattform
      </button>
    </div>
  );
}
