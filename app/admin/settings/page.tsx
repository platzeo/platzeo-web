"use client";

import { useState, useEffect, useRef } from "react";
import { Check, Loader2, CreditCard, ExternalLink } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { OpeningHoursEditor } from "@/components/admin/opening-hours-editor";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { FileUpload } from "@/components/ui/file-upload";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { restaurantUpdateSchema, zodFieldErrors } from "@/lib/validations";

const TABS = [
  { id: "profile",      label: "Profil" },
  { id: "hours",        label: "Öffnungszeiten" },
  { id: "booking",      label: "Buchungseinstellungen" },
  { id: "appearance",   label: "Erscheinungsbild" },
  { id: "subscription", label: "Abonnement" },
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
  const [activeTab, setActiveTab] = useState<Tab>("profile");
  const [restaurant, setRestaurant] = useState<any>(null);
  const [shifts, setShifts] = useState<ShiftRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savedTab, setSavedTab] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Refs for form values
  const profileRef = useRef<Record<string, string>>({});
  const bookingRef = useRef<Record<string, string | number>>({});
  const appearanceRef = useRef<Record<string, string>>({});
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
    setSaving(true);
    try {
      const updated = await api.admin.updateRestaurant(profileRef.current);
      setRestaurant(updated);
      setSavedTab("profile");
      setTimeout(() => setSavedTab(null), 2500);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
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
    setSaving(true);
    try {
      const updated = await api.admin.updateRestaurant(data);
      setRestaurant(updated);
      setSavedTab("booking");
      setTimeout(() => setSavedTab(null), 2500);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function saveAppearance() {
    setSaving(true);
    try {
      const updated = await api.admin.updateRestaurant(appearanceRef.current);
      setRestaurant(updated);
      setSavedTab("appearance");
      setTimeout(() => setSavedTab(null), 2500);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  function SaveButton({ tab, onSave }: { tab: string; onSave: () => void }) {
    const saved = savedTab === tab;
    return (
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
        ) : (
          "Speichern"
        )}
      </Button>
    );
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
              <SaveButton tab="profile" onSave={saveProfile} />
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
                <Input
                  label="Max. Personenanzahl (Online)"
                  type="number"
                  defaultValue={r.maxPartySize}
                  onChange={e => { bookingRef.current.maxPartySize = e.target.value; }}
                />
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
              <SaveButton tab="booking" onSave={saveBooking} />
            </section>
          )}

          {/* ── Subscription ── */}
          {activeTab === "subscription" && (
            <SubscriptionTab restaurant={r} />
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
                      onChange={e => { appearanceRef.current.primaryColor = e.target.value; }}
                      className="w-10 h-10 rounded-md cursor-pointer border-none"
                    />
                    <Input defaultValue={r.primaryColor} onChange={e => { appearanceRef.current.primaryColor = e.target.value; }} className="max-w-[120px]" />
                  </div>
                </div>
                <div>
                  <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-2">
                    Logo
                  </label>
                  <FileUpload
                    currentUrl={r.logoUrl}
                    onUpload={async (file) => {
                      const { url, restaurant: updated } = await api.admin.uploadImage(file, "logo");
                      setRestaurant(updated);
                      return url;
                    }}
                    onRemove={async () => {
                      const { restaurant: updated } = await api.admin.removeImage("logo");
                      setRestaurant(updated);
                    }}
                    recommendation="Empfohlen: 200 × 200 px"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-2">
                    Hero-Bild
                  </label>
                  <FileUpload
                    currentUrl={r.heroImageUrl}
                    onUpload={async (file) => {
                      const { url, restaurant: updated } = await api.admin.uploadImage(file, "hero");
                      setRestaurant(updated);
                      return url;
                    }}
                    onRemove={async () => {
                      const { restaurant: updated } = await api.admin.removeImage("hero");
                      setRestaurant(updated);
                    }}
                    recommendation="Empfohlen: 1200 × 600 px"
                  />
                </div>
              </div>
              <SaveButton tab="appearance" onSave={saveAppearance} />
            </section>
          )}
        </main>
      </div>
    </div>
  );
}

// ── Subscription Tab ──────────────────────────────────────────────

const PLAN_LABELS: Record<string, string> = { starter: "Starter", pro: "Pro", kette: "Kette" };
const PLAN_PRICES: Record<string, number> = { starter: 29, pro: 79, kette: 199 };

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
