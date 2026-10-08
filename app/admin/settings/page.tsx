"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { Check, Loader2, CreditCard, ExternalLink, ChevronRight } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { AccountSettings } from "@/components/account/account-settings";
import { OpeningHoursEditor } from "@/components/admin/opening-hours-editor";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { restaurantUpdateSchema, zodFieldErrors } from "@/lib/validations";
import { useAsyncAction } from "@/components/admin/use-async-action";
import { useAccess } from "@/components/access-provider";
import { ADMIN_SETTINGS_TABS } from "@/lib/permissions/navigation";

const TABS = [
  { id: "profile",      label: "Profil" },
  { id: "hours",        label: "Öffnungszeiten" },
  { id: "booking",      label: "Buchungseinstellungen" },
  { id: "tables",       label: "Tische & Raumplan" },
  { id: "subscription", label: "Abonnement" },
  { id: "account",      label: "Mein Konto" },
] as const;

type Tab = (typeof TABS)[number]["id"];

interface ShiftRow {
  id: string;
  dayOfWeek: number;
  name: string;
  startTime: string;
  endTime: string;
  capacity: number;
  isActive: boolean;
}

export default function SettingsPage() {
  // Tabs this person may use in the active restaurant. "Mein Konto" is
  // always there, so the list is never empty.
  const { canAny } = useAccess();
  const visibleTabs = TABS.filter(({ id }) => {
    const needed = ADMIN_SETTINGS_TABS[id] ?? [];
    return needed.length === 0 || canAny(needed);
  });
  const [activeTab, setActiveTab] = useState<Tab>(visibleTabs[0]?.id ?? "account");
  const [restaurant, setRestaurant] = useState<any>(null);
  const [shifts, setShifts] = useState<ShiftRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Save state (pending / error / "Gespeichert" flash keyed by tab).
  const save = useAsyncAction();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Refs for form values
  const profileRef = useRef<Record<string, string>>({});
  const bookingRef = useRef<Record<string, string | number>>({});
  const [emailVerification, setEmailVerification] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const [r, s] = await Promise.all([
          api.admin.getRestaurant(),
          api.admin.getShifts(),
        ]);
        if (cancelled) return;
        setRestaurant(r);
        setShifts(s || []);
      } catch (err: any) {
        if (!cancelled) setError(err.message || "Fehler beim Laden");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, []);

  async function saveProfile() {
    const result = restaurantUpdateSchema.safeParse(profileRef.current);
    if (!result.success) {
      setFieldErrors(zodFieldErrors(result.error));
      return;
    }
    setFieldErrors({});
    await save.run(async () => {
      const updated = await api.admin.updateRestaurant(profileRef.current);
      setRestaurant(updated);
    }, "profile");
  }

  async function saveBooking() {
    const data: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(bookingRef.current)) {
      data[k] = typeof v === "string" && !isNaN(Number(v)) ? Number(v) : v;
    }
    if (emailVerification !== null) {
      data.requireEmailVerification = emailVerification;
    }
    const result = restaurantUpdateSchema.safeParse(data);
    if (!result.success) {
      setFieldErrors(zodFieldErrors(result.error));
      return;
    }
    setFieldErrors({});
    await save.run(async () => {
      const updated = await api.admin.updateRestaurant(data);
      setRestaurant(updated);
    }, "booking");
  }

  if (loading) {
    return (
      <div className="flex-1 flex flex-col">
        <AdminHeader title="Einstellungen" subtitle="Restaurantprofil & Buchungskonfiguration" />
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
        </div>
      </div>
    );
  }

  if (error && !restaurant) {
    return (
      <div className="flex-1 flex flex-col">
        <AdminHeader title="Einstellungen" subtitle="Restaurantprofil & Buchungskonfiguration" />
        <div className="flex-1 flex items-center justify-center">
          <p className="text-sm text-[var(--color-error)]">{error}</p>
        </div>
      </div>
    );
  }

  const r = restaurant;

  return (
    <div className="flex-1 flex flex-col">
      <AdminHeader title="Einstellungen" subtitle="Restaurantprofil & Buchungskonfiguration" />

      <div className="flex flex-col md:flex-row flex-1 min-h-0">
        {/* Tab navigation - horizontal scroll on mobile, vertical sidebar on desktop */}
        <aside className="md:w-48 bg-[var(--color-surface-container-low)] md:py-6 px-3 flex-shrink-0 border-b md:border-b-0 md:border-r border-[var(--color-surface-container)]">
          <nav className="flex md:flex-col gap-0.5 overflow-x-auto py-2 md:py-0 md:space-y-0.5">
            {visibleTabs.map(({ id, label }) => {
              if (id === "tables") {
                return (
                  <Link
                    key={id}
                    href="/admin/settings/tables"
                    className="whitespace-nowrap flex items-center justify-between px-3 py-2 rounded-md text-sm text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors"
                  >
                    <span>{label}</span>
                    <ChevronRight className="w-3 h-3 opacity-40" />
                  </Link>
                );
              }
              return (
                <button
                  key={id}
                  onClick={() => { setActiveTab(id as Tab); save.clearError(); }}
                  className={cn(
                    "whitespace-nowrap text-left px-3 py-2 rounded-md text-sm transition-colors",
                    activeTab === id
                      ? "bg-[var(--color-surface-container-lowest)] font-medium text-[var(--color-primary)]"
                      : "text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)]"
                  )}
                >
                  {label}
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Content */}
        <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 overflow-y-auto">

          {/* ── Profile ── */}
          {activeTab === "profile" && (
            <section className="max-w-lg space-y-6">
              <div>
                <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-4">
                  Restaurantprofil
                </h3>
                <div className="space-y-5">
                  <Input label="Name"        defaultValue={r.name} onChange={e => { profileRef.current.name = e.target.value; }} error={fieldErrors.name} />
                  <Input label="Beschreibung" defaultValue={r.description} onChange={e => { profileRef.current.description = e.target.value; }} />
                  <Input label="Adresse"      defaultValue={r.address} onChange={e => { profileRef.current.address = e.target.value; }} />
                  <div className="grid grid-cols-2 gap-4">
                    <Input label="Telefon" defaultValue={r.phone} onChange={e => { profileRef.current.phone = e.target.value; }} />
                    <Input label="E-Mail"  defaultValue={r.email} type="email" onChange={e => { profileRef.current.email = e.target.value; }} error={fieldErrors.email} />
                  </div>
                  <Input label="URL-Slug" defaultValue={r.slug} onChange={e => { profileRef.current.slug = e.target.value; }} />
                </div>
              </div>
              <SaveButton
                saved={save.success === "profile"}
                saving={save.pending}
                error={save.error}
                onSave={saveProfile}
              />
            </section>
          )}

          {/* ── Opening hours ── */}
          {activeTab === "hours" && (
            <OpeningHoursEditor
              initialShifts={shifts}
              capacityUnit={restaurant?.capacityUnit ?? "covers"}
              onSaved={(updated) => setShifts(updated)}
            />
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
                    defaultValue={r.minAdvanceHours}
                    onChange={e => { bookingRef.current.minAdvanceHours = e.target.value; }}
                  />
                  <Input
                    label="Max. Buchungsfenster (Tage)"
                    type="number"
                    defaultValue={r.maxAdvanceDays}
                    onChange={e => { bookingRef.current.maxAdvanceDays = e.target.value; }}
                  />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <Input
                    label="Zeitslot-Intervall (Min.)"
                    type="number"
                    defaultValue={r.slotIntervalMinutes}
                    onChange={e => { bookingRef.current.slotIntervalMinutes = e.target.value; }}
                  />
                  <Input
                    label="Buffer zwischen Res. (Min.)"
                    type="number"
                    defaultValue={r.bufferMinutes}
                    onChange={e => { bookingRef.current.bufferMinutes = e.target.value; }}
                  />
                </div>
                <Input
                  label="Standard Aufenthaltsdauer (Min.)"
                  type="number"
                  defaultValue={r.defaultTurnoverMinutes}
                  onChange={e => { bookingRef.current.defaultTurnoverMinutes = e.target.value; }}
                />
                <div className="grid grid-cols-2 gap-4">
                  <Input
                    label="Max. Personenanzahl (Online)"
                    type="number"
                    defaultValue={r.maxPartySize}
                    onChange={e => { bookingRef.current.maxPartySize = e.target.value; }}
                  />
                  <Input
                    label="Tisch-Warnung (Min.)"
                    type="number"
                    defaultValue={r.tableWarningMinutes ?? 30}
                    onChange={e => { bookingRef.current.tableWarningMinutes = e.target.value; }}
                  />
                </div>
                <Select
                  label="Bestätigungsmodus"
                  defaultValue={r.confirmationMode}
                  onChange={e => { bookingRef.current.confirmationMode = e.target.value; }}
                  options={[
                    { value: "instant",  label: "Sofortbestätigung" },
                    { value: "request",  label: "Anfragemodus (manuelle Freigabe)" },
                  ]}
                />
                <Select
                  label="Kapazitätseinheit (Schichten)"
                  defaultValue={r.capacityUnit ?? "covers"}
                  onChange={e => { bookingRef.current.capacityUnit = e.target.value; }}
                  options={[
                    { value: "covers", label: "Plätze (Personen)" },
                    { value: "tables", label: "Tische" },
                  ]}
                />
                <div className="flex items-center justify-between py-3 border-t border-[var(--color-surface-container)]">
                  <div>
                    <p className="text-sm font-medium text-[var(--color-on-surface)]">
                      E-Mail-Verifizierung für Buchungen
                    </p>
                    <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
                      Gäste müssen ihre E-Mail bestätigen, bevor die Reservierung abgeschlossen wird.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={emailVerification ?? r.requireEmailVerification}
                    onClick={() => {
                      const current = emailVerification ?? r.requireEmailVerification;
                      setEmailVerification(!current);
                    }}
                    className={cn(
                      "relative inline-flex h-6 w-11 items-center rounded-full transition-colors flex-shrink-0",
                      (emailVerification ?? r.requireEmailVerification)
                        ? "bg-[var(--color-primary)]"
                        : "bg-[var(--color-surface-container-high)]"
                    )}
                  >
                    <span
                      className={cn(
                        "inline-block h-4 w-4 transform rounded-full bg-white transition-transform",
                        (emailVerification ?? r.requireEmailVerification)
                          ? "translate-x-6"
                          : "translate-x-1"
                      )}
                    />
                  </button>
                </div>
              </div>
              <SaveButton
                saved={save.success === "booking"}
                saving={save.pending}
                error={save.error}
                onSave={saveBooking}
              />
            </section>
          )}

          {/* ── Subscription ── */}
          {activeTab === "subscription" && (
            <SubscriptionTab restaurant={r} />
          )}

          {/* ── Own account (name, login e-mail, password) ── */}
          {activeTab === "account" && <AccountSettings />}


        </main>
      </div>
    </div>
  );
}

// ── Save button (module-level so it isn't remounted on every render) ──

function SaveButton({
  saved,
  saving,
  error,
  onSave,
}: {
  saved: boolean;
  saving: boolean;
  error?: string | null;
  onSave: () => void;
}) {
  return (
    <div className="space-y-2">
      {error && (
        <p className="text-sm text-[var(--color-error)]" role="alert">{error}</p>
      )}
      <Button
        onClick={onSave}
        disabled={saved || saving}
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
    </div>
  );
}

// ── Subscription Tab ──────────────────────────────────────────────

const PLAN_LABELS: Record<string, string> = { starter: "Starter", pro: "Pro", kette: "Max" };
const PLAN_PRICES: Record<string, number> = { starter: 8, pro: 28, kette: 58 };

function SubscriptionTab({ restaurant }: { restaurant: any }) {
  const [portalLoading, setPortalLoading] = useState(false);

  const plan = restaurant.plan as string;
  const hasSubscription = !!restaurant.stripeCustomerId;

  async function openPortal() {
    setPortalLoading(true);
    try {
      const res = await fetch("/api/billing/portal", {
        method: "POST",
        credentials: "include",
      });
      const data = await res.json();
      if (data.url) {
        window.location.href = data.url;
      } else {
        alert(data.error || "Fehler beim Öffnen des Kundenportals");
      }
    } catch {
      alert("Ein Fehler ist aufgetreten.");
    } finally {
      setPortalLoading(false);
    }
  }

  return (
    <section className="max-w-lg space-y-6">
      <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-4">
        Abonnement
      </h3>

      <div className="bg-[var(--color-surface-container-low)] rounded-lg p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
              Aktueller Plan
            </p>
            <p className="font-display text-xl font-semibold text-[var(--color-on-surface)] mt-1">
              {PLAN_LABELS[plan] || plan}
            </p>
          </div>
          <div className="text-right">
            <p className="font-display text-2xl font-bold text-[var(--color-primary)]">
              {PLAN_PRICES[plan] ? `€${PLAN_PRICES[plan]}` : "Auf Anfrage"}
            </p>
            {PLAN_PRICES[plan] && (
              <p className="text-xs text-[var(--color-on-surface-variant)]">/ Monat</p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 text-sm text-[var(--color-on-surface-variant)]">
          <CreditCard className="w-4 h-4" />
          <span>
            {hasSubscription
              ? "Abonnement aktiv"
              : "Kein Zahlungsmittel hinterlegt"}
          </span>
        </div>
      </div>

      {hasSubscription ? (
        <Button onClick={openPortal} disabled={portalLoading}>
          <span className="flex items-center gap-2">
            <ExternalLink className="w-4 h-4" />
            {portalLoading ? "Wird geladen..." : "Abonnement verwalten"}
          </span>
        </Button>
      ) : (
        <p className="text-sm text-[var(--color-on-surface-variant)]">
          Starte ein Abonnement über die Preisseite, um dein Konto zu aktivieren.
        </p>
      )}
    </section>
  );
}
