"use client";

import { useState, useEffect, useRef } from "react";
import { Check, Loader2, Palette, FileText, FormInput, Code2, Plus, X, Copy, ClipboardCheck } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { FileUpload } from "@/components/ui/file-upload";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

const TABS = [
  { id: "design",  label: "Design & Layout",   icon: Palette },
  { id: "content", label: "Inhalte & Texte",   icon: FileText },
  { id: "fields",  label: "Formularfelder",     icon: FormInput },
  { id: "widgets", label: "Widgets",            icon: Code2 },
] as const;

type Tab = (typeof TABS)[number]["id"];

export default function BookingPagePage() {
  const [activeTab, setActiveTab] = useState<Tab>("design");
  const [restaurant, setRestaurant] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savedTab, setSavedTab] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Activation toggle state
  const [bookingPageActive, setBookingPageActive] = useState<boolean | null>(null);
  const [showPhoneOnDeactivated, setShowPhoneOnDeactivated] = useState<boolean>(false);
  const deactivationMsgRef = useRef<string>("");

  // Design refs/state
  const designRef = useRef<Record<string, string | number>>({});

  // Content refs
  const contentRef = useRef<Record<string, string>>({});
  const stepLabelsRef = useRef<{ step1: string; step2: string; step3: string }>({ step1: "", step2: "", step3: "" });

  // Fields state
  const [phoneVisible, setPhoneVisible] = useState<boolean | null>(null);
  const [notesVisible, setNotesVisible] = useState<boolean | null>(null);
  const [occasionVisible, setOccasionVisible] = useState<boolean | null>(null);
  const [occasionOptions, setOccasionOptions] = useState<string[]>([]);
  const [termsEnabled, setTermsEnabled] = useState<boolean | null>(null);
  const [newsletterEnabled, setNewsletterEnabled] = useState<boolean | null>(null);
  const fieldsRef = useRef<Record<string, string>>({});

  // Widgets
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const r = await api.admin.getRestaurant();
        if (cancelled) return;
        setRestaurant(r);
        setOccasionOptions(r.occasionOptions || []);
      } catch (err: any) {
        if (!cancelled) setError(err.message || "Fehler beim Laden");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, []);

  // Activation toggle - saves immediately
  async function toggleActivation() {
    const newVal = !(bookingPageActive ?? restaurant?.bookingPageActive ?? true);
    setBookingPageActive(newVal);
    try {
      const updated = await api.admin.updateRestaurant({ bookingPageActive: newVal });
      setRestaurant(updated);
    } catch (err: any) {
      // revert
      setBookingPageActive(!newVal);
      setError(err.message);
    }
  }

  async function saveDeactivationSettings() {
    setSaving(true);
    try {
      const data: Record<string, unknown> = {};
      if (deactivationMsgRef.current) data.deactivationMessage = deactivationMsgRef.current;
      if (Object.keys(data).length === 0) {
        setSaving(false);
        return;
      }
      const updated = await api.admin.updateRestaurant(data);
      setRestaurant(updated);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function saveDesign() {
    setSaving(true);
    try {
      const data: Record<string, unknown> = { ...designRef.current };
      // Convert cornerRadius to number
      if (typeof data.cornerRadius === "string") {
        data.cornerRadius = Number(data.cornerRadius);
      }
      const updated = await api.admin.updateRestaurant(data);
      setRestaurant(updated);
      setSavedTab("design");
      setTimeout(() => setSavedTab(null), 2500);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function saveContent() {
    setSaving(true);
    try {
      const data: Record<string, unknown> = { ...contentRef.current };
      // Include step labels if any were changed
      const sl = stepLabelsRef.current;
      if (sl.step1 || sl.step2 || sl.step3) {
        data.stepLabels = {
          step1: sl.step1 || restaurant?.stepLabels?.step1 || "",
          step2: sl.step2 || restaurant?.stepLabels?.step2 || "",
          step3: sl.step3 || restaurant?.stepLabels?.step3 || "",
        };
      }
      const updated = await api.admin.updateRestaurant(data);
      setRestaurant(updated);
      setSavedTab("content");
      setTimeout(() => setSavedTab(null), 2500);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function saveFields() {
    setSaving(true);
    try {
      const data: Record<string, unknown> = {};
      if (phoneVisible !== null) data.phoneVisible = phoneVisible;
      if (notesVisible !== null) data.notesVisible = notesVisible;
      if (occasionVisible !== null) data.occasionVisible = occasionVisible;
      if (occasionOptions.length > 0 || (occasionVisible ?? restaurant?.occasionVisible)) {
        data.occasionOptions = occasionOptions;
      }
      if (termsEnabled !== null) data.termsEnabled = termsEnabled;
      if (fieldsRef.current.termsUrl !== undefined) data.termsUrl = fieldsRef.current.termsUrl;
      if (newsletterEnabled !== null) data.newsletterEnabled = newsletterEnabled;
      if (fieldsRef.current.newsletterLabel !== undefined) data.newsletterLabel = fieldsRef.current.newsletterLabel;
      if (fieldsRef.current.guestCountStyle !== undefined) data.guestCountStyle = fieldsRef.current.guestCountStyle;
      const updated = await api.admin.updateRestaurant(data);
      setRestaurant(updated);
      setSavedTab("fields");
      setTimeout(() => setSavedTab(null), 2500);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  function copyToClipboard(text: string, key: string) {
    navigator.clipboard.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied(null), 2000);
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

  function Toggle({
    checked,
    onChange,
  }: {
    checked: boolean;
    onChange: (val: boolean) => void;
  }) {
    return (
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative inline-flex h-6 w-11 items-center rounded-full transition-colors flex-shrink-0 cursor-pointer",
          checked
            ? "bg-[var(--color-primary)]"
            : "bg-[var(--color-surface-container-high)]"
        )}
      >
        <span
          className={cn(
            "inline-block h-4 w-4 transform rounded-full bg-white transition-transform",
            checked ? "translate-x-6" : "translate-x-1"
          )}
        />
      </button>
    );
  }

  function ToggleRow({
    label,
    description,
    checked,
    onChange,
  }: {
    label: string;
    description?: string;
    checked: boolean;
    onChange: (val: boolean) => void;
  }) {
    return (
      <div className="flex items-center justify-between py-3 border-t border-[var(--color-surface-container)]">
        <div>
          <p className="text-sm font-medium text-[var(--color-on-surface)]">{label}</p>
          {description && (
            <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">{description}</p>
          )}
        </div>
        <Toggle checked={checked} onChange={onChange} />
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex-1 flex flex-col">
        <AdminHeader title="Buchungsseite" subtitle="Gestalte deine Online-Buchungsseite" />
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
        </div>
      </div>
    );
  }

  if (error && !restaurant) {
    return (
      <div className="flex-1 flex flex-col">
        <AdminHeader title="Buchungsseite" subtitle="Gestalte deine Online-Buchungsseite" />
        <div className="flex-1 flex items-center justify-center">
          <p className="text-sm text-[var(--color-error)]">{error}</p>
        </div>
      </div>
    );
  }

  const r = restaurant;
  const isActive = bookingPageActive ?? r.bookingPageActive ?? true;
  const bookingUrl = `${typeof window !== "undefined" ? window.location.origin : ""}/book/${r.slug}`;
  const embedCode = `<iframe src="${bookingUrl}" width="100%" height="700" frameborder="0" style="border:none;border-radius:8px;"></iframe>`;

  return (
    <div className="flex-1 flex flex-col">
      <AdminHeader title="Buchungsseite" subtitle="Gestalte deine Online-Buchungsseite" />

      <div className="flex flex-col md:flex-row flex-1 min-h-0">
        {/* Tab navigation - horizontal scroll on mobile, vertical sidebar on desktop */}
        <aside className="md:w-48 bg-[var(--color-surface-container-low)] md:py-6 px-3 flex-shrink-0 border-b md:border-b-0 md:border-r border-[var(--color-surface-container)]">
          {/* Activation toggle */}
          <div className="flex md:flex-col items-center md:items-stretch gap-3 md:gap-0 px-3 py-2 md:pb-5 md:mb-4 md:border-b border-[var(--color-surface-container)]">
            <div className="flex items-center gap-2 md:justify-between md:mb-2">
              <span
                className={cn(
                  "text-xs font-bold uppercase tracking-[0.05em]",
                  isActive ? "text-[var(--color-status-confirmed)]" : "text-[var(--color-error)]"
                )}
              >
                {isActive ? "Aktiv" : "Deaktiviert"}
              </span>
              <Toggle checked={isActive} onChange={toggleActivation} />
            </div>
          </div>

          <nav className="flex md:flex-col gap-0.5 overflow-x-auto py-2 md:py-0 md:space-y-0.5">
            {TABS.map(({ id, label }) => (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className={cn(
                  "whitespace-nowrap text-left px-3 py-2 rounded-md text-sm transition-colors",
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
        <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 overflow-y-auto">

          {/* Deactivation settings (shown when inactive) */}
          {!isActive && (
            <div className="max-w-lg mb-8 p-4 rounded-lg border border-[var(--color-error)]/30 bg-[var(--color-error-container)]/10">
              <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-4">
                Deaktivierungshinweis
              </h3>
              <div className="space-y-4">
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
                    Nachricht bei Deaktivierung
                  </label>
                  <textarea
                    defaultValue={r.deactivationMessage || ""}
                    onChange={e => { deactivationMsgRef.current = e.target.value; }}
                    rows={3}
                    placeholder="z.B. Wir sind derzeit im Urlaub. Ab dem 01.01. sind wir wieder f\u00fcr Sie da."
                    className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent resize-none"
                  />
                </div>
                <ToggleRow
                  label="Telefonnummer anzeigen"
                  description="Telefonnummer auf der deaktivierten Seite anzeigen"
                  checked={showPhoneOnDeactivated}
                  onChange={setShowPhoneOnDeactivated}
                />
                <Button size="sm" onClick={saveDeactivationSettings} disabled={saving}>
                  Nachricht speichern
                </Button>
              </div>
            </div>
          )}

          {/* ── Design & Layout ── */}
          {activeTab === "design" && (
            <section className="max-w-lg space-y-6">
              <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-4">
                Design & Layout
              </h3>
              <div className="space-y-5">
                {/* Primary color */}
                <div>
                  <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-2">
                    Prim\u00e4rfarbe
                  </label>
                  <div className="flex items-center gap-3">
                    <input
                      type="color"
                      defaultValue={r.primaryColor}
                      onChange={e => { designRef.current.primaryColor = e.target.value; }}
                      className="w-10 h-10 rounded-md cursor-pointer border-none"
                    />
                    <Input
                      defaultValue={r.primaryColor}
                      onChange={e => { designRef.current.primaryColor = e.target.value; }}
                      className="max-w-[120px]"
                    />
                  </div>
                </div>

                {/* Logo */}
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
                    recommendation="Empfohlen: 200 \u00d7 200 px"
                  />
                </div>

                {/* Hero image */}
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
                    recommendation="Empfohlen: 1200 \u00d7 600 px"
                  />
                </div>

                {/* Hero style */}
                <Select
                  label="Hero-Stil"
                  defaultValue={r.heroStyle || "gradient"}
                  onChange={e => { designRef.current.heroStyle = e.target.value; }}
                  options={[
                    { value: "gradient",   label: "Gradient-\u00dcbergang" },
                    { value: "fullwidth",  label: "Vollbreite" },
                    { value: "compact",    label: "Kompakt" },
                    { value: "sidebyside", label: "Nebeneinander" },
                  ]}
                />

                {/* Theme mode */}
                <Select
                  label="Farbmodus"
                  defaultValue={r.themeMode || "light"}
                  onChange={e => { designRef.current.themeMode = e.target.value; }}
                  options={[
                    { value: "light", label: "Hell" },
                    { value: "dark",  label: "Dunkel" },
                    { value: "auto",  label: "Automatisch" },
                  ]}
                />

                {/* Font family */}
                <Select
                  label="Schriftart"
                  defaultValue={r.fontFamily || "Inter"}
                  onChange={e => { designRef.current.fontFamily = e.target.value; }}
                  options={[
                    { value: "Inter",            label: "Inter" },
                    { value: "DM Sans",          label: "DM Sans" },
                    { value: "Playfair Display", label: "Playfair Display" },
                    { value: "Lora",             label: "Lora" },
                    { value: "Space Grotesk",    label: "Space Grotesk" },
                  ]}
                />

                {/* Corner radius */}
                <Input
                  label="Eckenradius (px)"
                  type="number"
                  defaultValue={r.cornerRadius ?? 8}
                  min={0}
                  max={24}
                  onChange={e => { designRef.current.cornerRadius = e.target.value; }}
                />

                {/* Button style */}
                <Select
                  label="Button-Stil"
                  defaultValue={r.buttonStyle || "filled"}
                  onChange={e => { designRef.current.buttonStyle = e.target.value; }}
                  options={[
                    { value: "filled",   label: "Ausgef\u00fcllt" },
                    { value: "outlined", label: "Umrandet" },
                    { value: "soft",     label: "Sanft" },
                  ]}
                />
              </div>
              <SaveButton tab="design" onSave={saveDesign} />
            </section>
          )}

          {/* ── Content ── */}
          {activeTab === "content" && (
            <section className="max-w-lg space-y-6">
              <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-4">
                Inhalte & Texte
              </h3>
              <div className="space-y-5">
                <Input
                  label="Seitentitel"
                  defaultValue={r.pageTitle || ""}
                  placeholder={r.name}
                  onChange={e => { contentRef.current.pageTitle = e.target.value; }}
                />

                <div className="flex flex-col gap-1">
                  <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
                    Willkommenstext
                  </label>
                  <textarea
                    defaultValue={r.welcomeText || ""}
                    onChange={e => { contentRef.current.welcomeText = e.target.value; }}
                    rows={3}
                    placeholder="Willkommen bei unserem Restaurant..."
                    className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent resize-none"
                  />
                </div>

                <Input
                  label="Formular-\u00dcberschrift"
                  defaultValue={r.formHeading || ""}
                  placeholder="Tisch reservieren"
                  onChange={e => { contentRef.current.formHeading = e.target.value; }}
                />

                <div>
                  <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-2">
                    Schritt-Bezeichnungen
                  </label>
                  <div className="space-y-3">
                    <Input
                      label="Schritt 1"
                      defaultValue={r.stepLabels?.step1 || ""}
                      placeholder="Datum & Uhrzeit"
                      onChange={e => { stepLabelsRef.current.step1 = e.target.value; }}
                    />
                    <Input
                      label="Schritt 2"
                      defaultValue={r.stepLabels?.step2 || ""}
                      placeholder="Ihre Daten"
                      onChange={e => { stepLabelsRef.current.step2 = e.target.value; }}
                    />
                    <Input
                      label="Schritt 3"
                      defaultValue={r.stepLabels?.step3 || ""}
                      placeholder="Best\u00e4tigung"
                      onChange={e => { stepLabelsRef.current.step3 = e.target.value; }}
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
                    Best\u00e4tigungsnachricht
                  </label>
                  <textarea
                    defaultValue={r.confirmationMsg || ""}
                    onChange={e => { contentRef.current.confirmationMsg = e.target.value; }}
                    rows={3}
                    placeholder="Vielen Dank! Ihre Reservierung wurde best\u00e4tigt."
                    className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent resize-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
                    Anfrage-Nachricht
                  </label>
                  <textarea
                    defaultValue={r.pendingMsg || ""}
                    onChange={e => { contentRef.current.pendingMsg = e.target.value; }}
                    rows={3}
                    placeholder="Ihre Anfrage wird gepr\u00fcft. Sie erhalten eine Best\u00e4tigung per E-Mail."
                    className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent resize-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
                    Footer-Text
                  </label>
                  <textarea
                    defaultValue={r.footerText || ""}
                    onChange={e => { contentRef.current.footerText = e.target.value; }}
                    rows={2}
                    placeholder=""
                    className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent resize-none"
                  />
                </div>

                <Select
                  label="Sprache"
                  defaultValue={r.bookingLanguage || "de"}
                  onChange={e => { contentRef.current.bookingLanguage = e.target.value; }}
                  options={[
                    { value: "de", label: "Deutsch" },
                    { value: "en", label: "Englisch" },
                  ]}
                />
              </div>
              <SaveButton tab="content" onSave={saveContent} />
            </section>
          )}

          {/* ── Fields ── */}
          {activeTab === "fields" && (
            <section className="max-w-lg space-y-6">
              <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-4">
                Formularfelder
              </h3>
              <div className="space-y-1">
                <ToggleRow
                  label="Telefonnummer anzeigen"
                  description="Telefonnummer-Feld im Buchungsformular anzeigen"
                  checked={phoneVisible ?? r.phoneVisible ?? true}
                  onChange={setPhoneVisible}
                />

                <ToggleRow
                  label="Notizen anzeigen"
                  description="Freitext-Feld f\u00fcr Anmerkungen anzeigen"
                  checked={notesVisible ?? r.notesVisible ?? true}
                  onChange={setNotesVisible}
                />

                <ToggleRow
                  label="Anlass anzeigen"
                  description="Anlass-Auswahl im Buchungsformular anzeigen"
                  checked={occasionVisible ?? r.occasionVisible ?? false}
                  onChange={setOccasionVisible}
                />

                {/* Occasion options */}
                {(occasionVisible ?? r.occasionVisible ?? false) && (
                  <div className="pl-1 py-3 border-t border-[var(--color-surface-container)]">
                    <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-2">
                      Anlass-Optionen
                    </label>
                    <div className="space-y-2">
                      {occasionOptions.map((option, idx) => (
                        <div key={idx} className="flex items-center gap-2">
                          <input
                            type="text"
                            value={option}
                            onChange={e => {
                              const updated = [...occasionOptions];
                              updated[idx] = e.target.value;
                              setOccasionOptions(updated);
                            }}
                            className="input-underline flex-1 py-1.5 text-sm text-[var(--color-on-surface)] bg-transparent"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setOccasionOptions(occasionOptions.filter((_, i) => i !== idx));
                            }}
                            className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() => setOccasionOptions([...occasionOptions, ""])}
                        className="flex items-center gap-1.5 text-sm text-[var(--color-primary)] hover:underline cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Option hinzuf\u00fcgen
                      </button>
                    </div>
                  </div>
                )}

                <ToggleRow
                  label="AGB-Checkbox aktivieren"
                  description="G\u00e4ste m\u00fcssen den AGB zustimmen"
                  checked={termsEnabled ?? r.termsEnabled ?? false}
                  onChange={setTermsEnabled}
                />

                {(termsEnabled ?? r.termsEnabled ?? false) && (
                  <div className="pl-1 pb-3">
                    <Input
                      label="AGB-URL"
                      defaultValue={r.termsUrl || ""}
                      placeholder="https://..."
                      onChange={e => { fieldsRef.current.termsUrl = e.target.value; }}
                    />
                  </div>
                )}

                <ToggleRow
                  label="Newsletter-Checkbox aktivieren"
                  description="Opt-in f\u00fcr Newsletter anzeigen"
                  checked={newsletterEnabled ?? r.newsletterEnabled ?? false}
                  onChange={setNewsletterEnabled}
                />

                {(newsletterEnabled ?? r.newsletterEnabled ?? false) && (
                  <div className="pl-1 pb-3">
                    <Input
                      label="Newsletter-Label"
                      defaultValue={r.newsletterLabel || ""}
                      placeholder="Ich m\u00f6chte den Newsletter erhalten"
                      onChange={e => { fieldsRef.current.newsletterLabel = e.target.value; }}
                    />
                  </div>
                )}

                <div className="pt-3 border-t border-[var(--color-surface-container)]">
                  <Select
                    label="G\u00e4steanzahl-Stil"
                    defaultValue={r.guestCountStyle || "buttons"}
                    onChange={e => { fieldsRef.current.guestCountStyle = e.target.value; }}
                    options={[
                      { value: "buttons",  label: "Buttons" },
                      { value: "dropdown", label: "Dropdown" },
                      { value: "stepper",  label: "Stepper (+/\u2212)" },
                    ]}
                  />
                </div>
              </div>
              <SaveButton tab="fields" onSave={saveFields} />
            </section>
          )}

          {/* ── Widgets ── */}
          {activeTab === "widgets" && (
            <section className="max-w-lg space-y-6">
              <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-4">
                Widgets & Integration
              </h3>
              <div className="space-y-6">
                {/* Direct booking link */}
                <div>
                  <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-2">
                    Direkter Buchungslink
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={bookingUrl}
                      className="input-underline flex-1 py-2 text-sm text-[var(--color-on-surface)] bg-transparent"
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => copyToClipboard(bookingUrl, "link")}
                    >
                      {copied === "link" ? (
                        <span className="flex items-center gap-1.5">
                          <ClipboardCheck className="w-3.5 h-3.5" />
                          Kopiert
                        </span>
                      ) : (
                        <span className="flex items-center gap-1.5">
                          <Copy className="w-3.5 h-3.5" />
                          Kopieren
                        </span>
                      )}
                    </Button>
                  </div>
                </div>

                {/* Embed code */}
                <div>
                  <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-2">
                    Embed-Code (iFrame)
                  </label>
                  <textarea
                    readOnly
                    value={embedCode}
                    rows={4}
                    className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] bg-transparent resize-none font-mono text-xs"
                  />
                  <div className="mt-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => copyToClipboard(embedCode, "embed")}
                    >
                      {copied === "embed" ? (
                        <span className="flex items-center gap-1.5">
                          <ClipboardCheck className="w-3.5 h-3.5" />
                          Kopiert
                        </span>
                      ) : (
                        <span className="flex items-center gap-1.5">
                          <Copy className="w-3.5 h-3.5" />
                          Code kopieren
                        </span>
                      )}
                    </Button>
                  </div>
                </div>
              </div>
            </section>
          )}
        </main>
      </div>
    </div>
  );
}
