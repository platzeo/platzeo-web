"use client";

import { AccountSettings } from "@/components/account/account-settings";

export default function SettingsPage() {
  return (
    <div className="flex-1 flex flex-col">
      <header className="pl-14 pr-4 md:px-8 py-4 sm:py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <h1 className="font-display text-lg sm:text-xl font-semibold text-[var(--color-on-surface)]">
          Einstellungen
        </h1>
        <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
          Konto- und Sicherheitseinstellungen
        </p>
      </header>

      <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8">
        <AccountSettings />
      </main>
    </div>
  );
}
