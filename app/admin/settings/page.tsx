"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { mockRestaurant } from "@/lib/mock-data";
import type { Shift } from "@/lib/types";
import { cn } from "@/lib/utils";

const TABS = [
  { id: "profile",    label: "Profil" },
  { id: "hours",      label: "Öffnungszeiten" },
  { id: "booking",    label: "Buchungseinstellungen" },
  { id: "appearance", label: "Erscheinungsbild" },
] as const;

type Tab = (typeof TABS)[number]["id"];

const DAY_LABELS: Record<string, string> = {
  monday:    "Montag",
  tuesday:   "Dienstag",
  wednesday: "Mittwoch",
  thursday:  "Donnerstag",
  friday:    "Freitag",
  saturday:  "Samstag",
  sunday:    "Sonntag",
};

function useSave() {
  const [savedTab, setSavedTab] = useState<string | null>(null);

  function save(tab: string) {
    setSavedTab(tab);
    setTimeout(() => setSavedTab(null), 2500);
  }

  return { savedTab, save };
}

function SaveButton({ tab, savedTab, save }: { tab: string; savedTab: string | null; save: (t: string) => void }) {
  const saved = savedTab === tab;
  return (
    <Button
      onClick={() => save(tab)}
      disabled={saved}
      className={cn("transition-all", saved && "bg-[var(--color-status-confirmed)] opacity-100")}
    >
      {saved ? (
        <span className="flex items-center gap-2">
          <Check className="w-4 h-4" />
          Gespeichert
        </span>
      ) : (
        "Speichern"
      )}
    </Button>
  );
}

export default function SettingsPage() {
  const [activeTab, setActiveTab] = useState<Tab>("profile");
  const { savedTab, save } = useSave();
  const r = mockRestaurant;

  return (
    <div className="flex-1 flex flex-col">
      <AdminHeader title="Einstellungen" subtitle="Restaurantprofil & Buchungskonfiguration" />

      <div className="flex flex-1 min-h-0">
        {/* Tab sidebar */}
        <aside className="w-48 bg-[var(--color-surface-container-low)] py-6 px-3 flex-shrink-0 border-r border-[var(--color-surface-container)]">
          <nav className="space-y-0.5">
            {TABS.map(({ id, label }) => (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className={cn(
                  "w-full text-left px-3 py-2 rounded-md text-sm transition-colors",
                  activeTab === id
                    ? "bg-[var(--color-surface-container-lowest)] font-medium text-[var(--color-primary)]"
                    : "text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)]"
                )}
              >
                {label}
              </button>
            ))}
          </nav>
        </aside>

        {/* Content */}
        <main className="flex-1 px-8 py-8 overflow-y-auto">

          {/* ── Profile ── */}
          {activeTab === "profile" && (
            <section className="max-w-lg space-y-6">
              <div>
                <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-4">
                  Restaurantprofil
                </h3>
                <div className="space-y-5">
                  <Input label="Name"        defaultValue={r.name} />
                  <Input label="Beschreibung" defaultValue={r.description} />
                  <Input label="Adresse"      defaultValue={r.address} />
                  <div className="grid grid-cols-2 gap-4">
                    <Input label="Telefon" defaultValue={r.phone} />
                    <Input label="E-Mail"  defaultValue={r.email} type="email" />
                  </div>
                  <Input label="URL-Slug" defaultValue={r.slug} />
                </div>
              </div>
              <SaveButton tab="profile" savedTab={savedTab} save={save} />
            </section>
          )}

          {/* ── Opening hours ── */}
          {activeTab === "hours" && (
            <section className="max-w-lg">
              <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-4">
                Öffnungszeiten
              </h3>
              <div className="space-y-1">
                {Object.entries(r.openingHours).map(([day, hours]) => (
                  <div
                    key={day}
                    className="flex items-center gap-4 py-3 border-b border-[var(--color-surface-container-low)] last:border-0"
                  >
                    <span className="w-28 text-sm font-medium text-[var(--color-on-surface)]">
                      {DAY_LABELS[day]}
                    </span>
                    {hours.open ? (
                      <div className="flex-1 space-y-1">
                        {hours.shifts.map((shift: Shift) => (
                          <div
                            key={shift.id}
                            className="flex items-center gap-2 text-sm text-[var(--color-on-surface-variant)]"
                          >
                            <span className="w-20 text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-outline)]">
                              {shift.name}
                            </span>
                            <span>
                              {shift.start} – {shift.end}
                            </span>
                            <span className="text-xs">· {shift.capacity} Plätze</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <span className="text-sm text-[var(--color-outline)] italic">Geschlossen</span>
                    )}
                  </div>
                ))}
              </div>
              <div className="mt-6">
                <SaveButton tab="hours" savedTab={savedTab} save={save} />
              </div>
            </section>
          )}

          {/* ── Booking settings ── */}
          {activeTab === "booking" && (
            <section className="max-w-lg space-y-6">
              <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-4">
                Buchungseinstellungen
              </h3>
              <div className="space-y-5">
                <div className="grid grid-cols-2 gap-4">
                  <Input
                    label="Frühestmögliche Buchung (Std.)"
                    type="number"
                    defaultValue={r.bookingSettings.minAdvanceHours}
                  />
                  <Input
                    label="Max. Buchungsfenster (Tage)"
                    type="number"
                    defaultValue={r.bookingSettings.maxAdvanceDays}
                  />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <Input
                    label="Zeitslot-Intervall (Min.)"
                    type="number"
                    defaultValue={r.bookingSettings.slotIntervalMinutes}
                  />
                  <Input
                    label="Buffer zwischen Res. (Min.)"
                    type="number"
                    defaultValue={r.bookingSettings.bufferMinutes}
                  />
                </div>
                <Input
                  label="Standard Aufenthaltsdauer (Min.)"
                  type="number"
                  defaultValue={r.bookingSettings.defaultTurnoverMinutes}
                />
                <Input
                  label="Max. Personenanzahl (Online)"
                  type="number"
                  defaultValue={r.bookingSettings.maxPartySize}
                />
                <Select
                  label="Bestätigungsmodus"
                  defaultValue={r.bookingSettings.confirmationMode}
                  options={[
                    { value: "instant",  label: "Sofortbestätigung" },
                    { value: "request",  label: "Anfragemodus (manuelle Freigabe)" },
                  ]}
                />
              </div>
              <SaveButton tab="booking" savedTab={savedTab} save={save} />
            </section>
          )}

          {/* ── Appearance ── */}
          {activeTab === "appearance" && (
            <section className="max-w-lg space-y-6">
              <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-4">
                Erscheinungsbild
              </h3>
              <div className="space-y-5">
                <div>
                  <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-2">
                    Primärfarbe
                  </label>
                  <div className="flex items-center gap-3">
                    <input
                      type="color"
                      defaultValue={r.primaryColor}
                      className="w-10 h-10 rounded-md cursor-pointer border-none"
                    />
                    <Input defaultValue={r.primaryColor} className="max-w-[120px]" />
                  </div>
                </div>
                <div>
                  <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-2">
                    Logo
                  </label>
                  <div className="border-2 border-dashed border-[var(--color-outline-variant)] rounded-lg p-8 text-center">
                    <p className="text-sm text-[var(--color-on-surface-variant)]">Logo hierher ziehen oder</p>
                    <Button variant="tertiary" size="sm" className="mt-2">Datei auswählen</Button>
                  </div>
                </div>
                <div>
                  <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-2">
                    Hero-Bild
                  </label>
                  <div className="border-2 border-dashed border-[var(--color-outline-variant)] rounded-lg p-8 text-center">
                    <p className="text-sm text-[var(--color-on-surface-variant)]">Bild hierher ziehen oder</p>
                    <Button variant="tertiary" size="sm" className="mt-2">Datei auswählen</Button>
                  </div>
                </div>
              </div>
              <SaveButton tab="appearance" savedTab={savedTab} save={save} />
            </section>
          )}
        </main>
      </div>
    </div>
  );
}
