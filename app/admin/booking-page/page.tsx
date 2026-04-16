"use client";

import { useState, useEffect } from "react";
import { Check, Loader2, Palette, FileText, FormInput, Code2, Plus, X, Copy, ClipboardCheck, MapPin, UtensilsCrossed, CalendarX2, Phone } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { FileUpload } from "@/components/ui/file-upload";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

const TABS = [
  { id: "design",  label: "Design & Layout",   icon: Palette },
  { id: "content", label: "Inhalte & Texte",   icon: FileText },
  { id: "fields",  label: "Formularfelder",    icon: FormInput },
  { id: "widgets", label: "Widgets",           icon: Code2 },
] as const;

type Tab = (typeof TABS)[number]["id"];

/* ────── color helpers (mirror web/app/[slug]/page.tsx) ────── */
function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [
    parseInt(h.substring(0, 2), 16),
    parseInt(h.substring(2, 4), 16),
    parseInt(h.substring(4, 6), 16),
  ];
}
function rgbToHex(r: number, g: number, b: number): string {
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}
function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function lightenHex(hex: string, amount: number): string {
  const [r, g, b] = hexToRgb(hex);
  return rgbToHex(
    Math.round(r + (255 - r) * amount),
    Math.round(g + (255 - g) * amount),
    Math.round(b + (255 - b) * amount),
  );
}
function darkenHex(hex: string, amount: number): string {
  const [r, g, b] = hexToRgb(hex);
  return rgbToHex(
    Math.round(r * (1 - amount)),
    Math.round(g * (1 - amount)),
    Math.round(b * (1 - amount)),
  );
}
function isValidHex(v: unknown): v is string {
  return typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);
}

export default function BookingPagePage() {
  const [activeTab, setActiveTab] = useState<Tab>("design");
  const [restaurant, setRestaurant] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savedTab, setSavedTab] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Single pending-edits buffer. Every input is controlled via effective = {...restaurant, ...edits}.
  // This makes the preview update on every keystroke without touching the server.
  const [edits, setEdits] = useState<Record<string, any>>({});
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const r = await api.admin.getRestaurant();
        if (cancelled) return;
        setRestaurant(r);
      } catch (err: any) {
        if (!cancelled) setError(err.message || "Fehler beim Laden");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, []);

  function setField(key: string, value: any) {
    setEdits((e) => ({ ...e, [key]: value }));
  }

  // Effective values = saved restaurant overlaid with pending edits
  const eff: any = restaurant ? { ...restaurant, ...edits } : null;

  async function saveFields(keys: string[], tabId: string) {
    if (!eff) return;
    const data: Record<string, unknown> = {};
    for (const k of keys) {
      if (k in edits) data[k] = edits[k];
    }
    if (Object.keys(data).length === 0) {
      setSavedTab(tabId);
      setTimeout(() => setSavedTab(null), 2000);
      return;
    }
    setSaving(true);
    try {
      const updated = await api.admin.updateRestaurant(data);
      setRestaurant(updated);
      setEdits((e) => {
        const next = { ...e };
        for (const k of keys) delete next[k];
        return next;
      });
      setSavedTab(tabId);
      setTimeout(() => setSavedTab(null), 2500);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function toggleActivation() {
    if (!eff) return;
    const newVal = !eff.bookingPageActive;
    // Optimistic: write to restaurant directly
    setRestaurant({ ...restaurant, bookingPageActive: newVal });
    try {
      const updated = await api.admin.updateRestaurant({ bookingPageActive: newVal });
      setRestaurant(updated);
    } catch (err: any) {
      setRestaurant({ ...restaurant, bookingPageActive: !newVal });
      setError(err.message);
    }
  }

  function copyToClipboard(text: string, key: string) {
    navigator.clipboard.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied(null), 2000);
  }

  function SaveButton({ tab, keys }: { tab: string; keys: string[] }) {
    const saved = savedTab === tab;
    const dirty = keys.some((k) => k in edits);
    return (
      <Button
        onClick={() => saveFields(keys, tab)}
        disabled={saved || saving || !dirty}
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

  const r = eff;
  const isActive = r.bookingPageActive ?? true;
  const appOrigin = typeof window !== "undefined" ? window.location.origin : "";
  const bookingUrl = `${appOrigin}/${r.slug}`;
  const embedCode = `<iframe src="${bookingUrl}" width="100%" height="700" frameborder="0" style="border:none;border-radius:8px;"></iframe>`;
  const jsEmbedCode = `<div data-platzeo-booking="${r.slug}"></div>\n<script async src="${appOrigin}/widget.js"></script>`;

  return (
    <div className="flex-1 flex flex-col">
      <AdminHeader title="Buchungsseite" subtitle="Gestalte deine Online-Buchungsseite" />

      <div className="flex flex-col md:flex-row flex-1 min-h-0">
        {/* Tab navigation */}
        <aside className="md:w-48 bg-[var(--color-surface-container-low)] md:py-6 px-3 flex-shrink-0 border-b md:border-b-0 md:border-r border-[var(--color-surface-container)]">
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

        {/* Preview + Settings split */}
        <div className="flex-1 flex flex-col lg:flex-row min-h-0">
          {/* Live preview - always visible; sticky on desktop */}
          <div className="lg:w-[46%] xl:w-[50%] bg-[var(--color-surface-container-low)] border-b lg:border-b-0 lg:border-r border-[var(--color-surface-container)] p-4 sm:p-6 overflow-y-auto">
            <div className="flex items-center gap-2 mb-3">
              <span className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
                Vorschau
              </span>
              {Object.keys(edits).length > 0 && (
                <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-[var(--color-primary-container)] text-[var(--color-on-primary-container)]">
                  Ungespeicherte Änderungen
                </span>
              )}
            </div>
            <BookingPreview r={r} />
          </div>

          {/* Content */}
          <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 overflow-y-auto">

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
                    value={r.deactivationMessage ?? ""}
                    onChange={e => setField("deactivationMessage", e.target.value)}
                    rows={3}
                    placeholder="z.B. Wir sind derzeit im Urlaub. Ab dem 01.01. sind wir wieder für Sie da."
                    className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent resize-none"
                  />
                </div>
                <Button size="sm" onClick={() => saveFields(["deactivationMessage"], "deactivation")} disabled={saving || !("deactivationMessage" in edits)}>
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
                <div>
                  <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-2">
                    Primärfarbe
                  </label>
                  <div className="flex items-center gap-3">
                    <input
                      type="color"
                      value={isValidHex(r.primaryColor) ? r.primaryColor : "#14422b"}
                      onChange={e => setField("primaryColor", e.target.value)}
                      className="w-10 h-10 rounded-md cursor-pointer border-none"
                    />
                    <Input
                      value={r.primaryColor ?? ""}
                      onChange={e => setField("primaryColor", e.target.value)}
                      className="max-w-[120px]"
                    />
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

                <Select
                  label="Hero-Stil"
                  value={r.heroStyle ?? "gradient"}
                  onChange={e => setField("heroStyle", e.target.value)}
                  options={[
                    { value: "gradient",   label: "Gradient-Übergang" },
                    { value: "fullwidth",  label: "Vollbreite" },
                    { value: "compact",    label: "Kompakt" },
                    { value: "sidebyside", label: "Nebeneinander" },
                  ]}
                />

                <Select
                  label="Farbmodus"
                  value={r.themeMode ?? "light"}
                  onChange={e => setField("themeMode", e.target.value)}
                  options={[
                    { value: "light", label: "Hell" },
                    { value: "dark",  label: "Dunkel" },
                    { value: "auto",  label: "Automatisch" },
                  ]}
                />

                <Select
                  label="Schriftart"
                  value={r.fontFamily ?? "Inter"}
                  onChange={e => setField("fontFamily", e.target.value)}
                  options={[
                    { value: "Inter",            label: "Inter" },
                    { value: "DM Sans",          label: "DM Sans" },
                    { value: "Playfair Display", label: "Playfair Display" },
                    { value: "Lora",             label: "Lora" },
                    { value: "Space Grotesk",    label: "Space Grotesk" },
                  ]}
                />

                <Input
                  label="Eckenradius (px)"
                  type="number"
                  value={r.cornerRadius ?? 8}
                  min={0}
                  max={24}
                  onChange={e => setField("cornerRadius", Number(e.target.value))}
                />

                <Select
                  label="Button-Stil"
                  value={r.buttonStyle ?? "filled"}
                  onChange={e => setField("buttonStyle", e.target.value)}
                  options={[
                    { value: "filled",   label: "Ausgefüllt" },
                    { value: "outlined", label: "Umrandet" },
                    { value: "soft",     label: "Sanft" },
                  ]}
                />
              </div>
              <SaveButton
                tab="design"
                keys={["primaryColor", "heroStyle", "themeMode", "fontFamily", "cornerRadius", "buttonStyle"]}
              />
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
                  value={r.pageTitle ?? ""}
                  placeholder={r.name}
                  onChange={e => setField("pageTitle", e.target.value)}
                />

                <div className="flex flex-col gap-1">
                  <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
                    Willkommenstext
                  </label>
                  <textarea
                    value={r.welcomeText ?? ""}
                    onChange={e => setField("welcomeText", e.target.value)}
                    rows={3}
                    placeholder="Willkommen bei unserem Restaurant..."
                    className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent resize-none"
                  />
                </div>

                <Input
                  label="Formular-Überschrift"
                  value={r.formHeading ?? ""}
                  placeholder="Tisch reservieren"
                  onChange={e => setField("formHeading", e.target.value)}
                />

                <div>
                  <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-2">
                    Schritt-Bezeichnungen
                  </label>
                  <div className="space-y-3">
                    <Input
                      label="Schritt 1"
                      value={r.stepLabels?.step1 ?? ""}
                      placeholder="Datum & Uhrzeit"
                      onChange={e => setField("stepLabels", { ...(r.stepLabels ?? {}), step1: e.target.value })}
                    />
                    <Input
                      label="Schritt 2"
                      value={r.stepLabels?.step2 ?? ""}
                      placeholder="Ihre Daten"
                      onChange={e => setField("stepLabels", { ...(r.stepLabels ?? {}), step2: e.target.value })}
                    />
                    <Input
                      label="Schritt 3"
                      value={r.stepLabels?.step3 ?? ""}
                      placeholder="Bestätigung"
                      onChange={e => setField("stepLabels", { ...(r.stepLabels ?? {}), step3: e.target.value })}
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
                    Bestätigungsnachricht
                  </label>
                  <textarea
                    value={r.confirmationMsg ?? ""}
                    onChange={e => setField("confirmationMsg", e.target.value)}
                    rows={3}
                    placeholder="Vielen Dank! Ihre Reservierung wurde bestätigt."
                    className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent resize-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
                    Anfrage-Nachricht
                  </label>
                  <textarea
                    value={r.pendingMsg ?? ""}
                    onChange={e => setField("pendingMsg", e.target.value)}
                    rows={3}
                    placeholder="Ihre Anfrage wird geprüft. Sie erhalten eine Bestätigung per E-Mail."
                    className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent resize-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
                    Footer-Text
                  </label>
                  <textarea
                    value={r.footerText ?? ""}
                    onChange={e => setField("footerText", e.target.value)}
                    rows={2}
                    placeholder=""
                    className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent resize-none"
                  />
                </div>

                <Select
                  label="Sprache"
                  value={r.bookingLanguage ?? "de"}
                  onChange={e => setField("bookingLanguage", e.target.value)}
                  options={[
                    { value: "de", label: "Deutsch" },
                    { value: "en", label: "Englisch" },
                  ]}
                />
              </div>
              <SaveButton
                tab="content"
                keys={["pageTitle", "welcomeText", "formHeading", "stepLabels", "confirmationMsg", "pendingMsg", "footerText", "bookingLanguage"]}
              />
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
                  checked={r.phoneVisible ?? true}
                  onChange={v => setField("phoneVisible", v)}
                />

                <ToggleRow
                  label="Notizen anzeigen"
                  description="Freitext-Feld für Anmerkungen anzeigen"
                  checked={r.notesVisible ?? true}
                  onChange={v => setField("notesVisible", v)}
                />

                <ToggleRow
                  label="Anlass anzeigen"
                  description="Anlass-Auswahl im Buchungsformular anzeigen"
                  checked={r.occasionVisible ?? false}
                  onChange={v => setField("occasionVisible", v)}
                />

                {(r.occasionVisible ?? false) && (
                  <div className="pl-1 py-3 border-t border-[var(--color-surface-container)]">
                    <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-2">
                      Anlass-Optionen
                    </label>
                    <div className="space-y-2">
                      {(r.occasionOptions ?? []).map((option: string, idx: number) => (
                        <div key={idx} className="flex items-center gap-2">
                          <input
                            type="text"
                            value={option}
                            onChange={e => {
                              const updated = [...(r.occasionOptions ?? [])];
                              updated[idx] = e.target.value;
                              setField("occasionOptions", updated);
                            }}
                            className="input-underline flex-1 py-1.5 text-sm text-[var(--color-on-surface)] bg-transparent"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setField("occasionOptions", (r.occasionOptions ?? []).filter((_: string, i: number) => i !== idx));
                            }}
                            className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() => setField("occasionOptions", [...(r.occasionOptions ?? []), ""])}
                        className="flex items-center gap-1.5 text-sm text-[var(--color-primary)] hover:underline cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Option hinzufügen
                      </button>
                    </div>
                  </div>
                )}

                <ToggleRow
                  label="AGB-Checkbox aktivieren"
                  description="Gäste müssen den AGB zustimmen"
                  checked={r.termsEnabled ?? false}
                  onChange={v => setField("termsEnabled", v)}
                />

                {(r.termsEnabled ?? false) && (
                  <div className="pl-1 pb-3">
                    <Input
                      label="AGB-URL"
                      value={r.termsUrl ?? ""}
                      placeholder="https://..."
                      onChange={e => setField("termsUrl", e.target.value)}
                    />
                  </div>
                )}

                <ToggleRow
                  label="Newsletter-Checkbox aktivieren"
                  description="Opt-in für Newsletter anzeigen"
                  checked={r.newsletterEnabled ?? false}
                  onChange={v => setField("newsletterEnabled", v)}
                />

                {(r.newsletterEnabled ?? false) && (
                  <div className="pl-1 pb-3">
                    <Input
                      label="Newsletter-Label"
                      value={r.newsletterLabel ?? ""}
                      placeholder="Ich möchte den Newsletter erhalten"
                      onChange={e => setField("newsletterLabel", e.target.value)}
                    />
                  </div>
                )}

                <div className="pt-3 border-t border-[var(--color-surface-container)]">
                  <Select
                    label="Gästeanzahl-Stil"
                    value={r.guestCountStyle ?? "buttons"}
                    onChange={e => setField("guestCountStyle", e.target.value)}
                    options={[
                      { value: "buttons",  label: "Buttons" },
                      { value: "dropdown", label: "Dropdown" },
                      { value: "stepper",  label: "Stepper (+/−)" },
                    ]}
                  />
                </div>
              </div>
              <SaveButton
                tab="fields"
                keys={["phoneVisible", "notesVisible", "occasionVisible", "occasionOptions", "termsEnabled", "termsUrl", "newsletterEnabled", "newsletterLabel", "guestCountStyle"]}
              />
            </section>
          )}

          {/* ── Widgets ── */}
          {activeTab === "widgets" && (
            <section className="max-w-lg space-y-6">
              <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-4">
                Widgets & Integration
              </h3>
              <div className="space-y-6">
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

                <div>
                  <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-2">
                    JavaScript Widget
                  </label>
                  <p className="text-xs text-[var(--color-on-surface-variant)] leading-relaxed mb-3">
                    Einbettbar auf jeder Website per Script-Tag. Kein iFrame, voll integrierbar in Ihre Seite.
                  </p>
                  <textarea
                    readOnly
                    value={jsEmbedCode}
                    rows={3}
                    className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] bg-transparent resize-none font-mono text-xs"
                  />
                  <div className="mt-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => copyToClipboard(jsEmbedCode, "jsEmbed")}
                    >
                      {copied === "jsEmbed" ? (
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
    </div>
  );
}

/* ──────────────────────────────────────────────────────────
   Live preview - mirrors web/app/[slug]/page.tsx styling
   ────────────────────────────────────────────────────────── */
function BookingPreview({ r }: { r: any }) {
  const primaryColor = isValidHex(r.primaryColor) ? r.primaryColor : "#14422b";
  const themeMode = r.themeMode ?? "light";
  const isDark = themeMode === "dark";

  const primaryLum = luminance(primaryColor);
  const isLightPrimary = primaryLum > 0.4;

  const containerColor = isLightPrimary
    ? darkenHex(primaryColor, 0.15)
    : lightenHex(primaryColor, 0.25);

  const onPrimary = isLightPrimary ? "#1a1a1a" : "#ffffff";
  const heroTextMain = isLightPrimary ? "#1a1a1a" : "#ffffff";
  const heroTextMuted = isLightPrimary ? "rgba(26,26,26,0.7)" : "rgba(255,255,255,0.75)";
  const heroTextFaint = isLightPrimary ? "rgba(26,26,26,0.5)" : "rgba(255,255,255,0.6)";
  const heroGlassBg = isLightPrimary ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.15)";
  const hasHeroImage = !!r.heroImageUrl;

  const radius = Math.max(0, Math.min(24, Number(r.cornerRadius ?? 8)));
  const fontFamily = r.fontFamily ?? "Inter";
  const buttonStyle: string = r.buttonStyle ?? "filled";
  const heroStyle: string = r.heroStyle ?? "gradient";

  const style: React.CSSProperties = {
    fontFamily: `${fontFamily}, system-ui, sans-serif`,
    background: isDark ? "#121517" : "#ffffff",
    color: isDark ? "#e0e3e5" : "#1a1a1a",
    borderRadius: 12,
    overflow: "hidden",
    boxShadow: "0 1px 3px rgba(0,0,0,0.08), 0 8px 24px rgba(0,0,0,0.06)",
    border: `1px solid ${isDark ? "#1e2528" : "rgba(0,0,0,0.06)"}`,
  };

  const heroBg: React.CSSProperties = hasHeroImage
    ? { backgroundImage: `url(${r.heroImageUrl})`, backgroundSize: "cover", backgroundPosition: "center" }
    : { background: `linear-gradient(135deg, ${primaryColor}, ${containerColor})` };

  const formCardBg = isDark ? "#191c1e" : "#ffffff";
  const formCardBorder = isDark ? "#282e32" : "rgba(0,0,0,0.06)";
  const onSurfaceMuted = isDark ? "#bec3c8" : "rgba(0,0,0,0.6)";

  const steps = [
    r.stepLabels?.step1 || "Datum & Uhrzeit",
    r.stepLabels?.step2 || "Ihre Daten",
    r.stepLabels?.step3 || "Bestätigung",
  ];

  const isActive = r.bookingPageActive ?? true;
  const compactHero = heroStyle === "compact";
  const heroPadY = compactHero ? 18 : 30;

  // CTA style mimics button variants
  const ctaBase: React.CSSProperties = {
    borderRadius: radius,
    padding: "10px 16px",
    fontWeight: 600,
    fontSize: 13,
    border: "1px solid transparent",
    cursor: "default",
    width: "100%",
    textAlign: "center",
  };
  const ctaStyle: React.CSSProperties =
    buttonStyle === "outlined"
      ? { ...ctaBase, background: "transparent", color: primaryColor, borderColor: primaryColor }
      : buttonStyle === "soft"
        ? { ...ctaBase, background: `${primaryColor}22`, color: primaryColor }
        : { ...ctaBase, background: primaryColor, color: onPrimary };

  return (
    <div className="mx-auto max-w-[520px]" style={style}>
      {/* Hero */}
      <div style={{ position: "relative", ...heroBg }}>
        {hasHeroImage && <div style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.5)" }} />}
        <div style={{ position: "relative", textAlign: "center", padding: `${heroPadY}px 20px` }}>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
            <div
              style={{
                width: 32, height: 32, borderRadius: 8, overflow: "hidden",
                background: heroGlassBg,
                display: "flex", alignItems: "center", justifyContent: "center",
                flexShrink: 0,
              }}
            >
              {r.logoUrl ? (
                <img src={r.logoUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
              ) : (
                <UtensilsCrossed style={{ width: 16, height: 16, color: hasHeroImage ? "#fff" : heroTextMain }} />
              )}
            </div>
            <h1 style={{ fontSize: 20, fontWeight: 700, margin: 0, color: hasHeroImage ? "#fff" : heroTextMain }}>
              {r.pageTitle || r.name || "Restaurant"}
            </h1>
          </div>
          {(r.welcomeText || r.description) && (
            <p style={{ fontSize: 12, margin: "0 auto 6px", maxWidth: 320, lineHeight: 1.5, color: hasHeroImage ? "rgba(255,255,255,0.75)" : heroTextMuted }}>
              {r.welcomeText || r.description}
            </p>
          )}
          {r.address && (
            <div style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10, color: hasHeroImage ? "rgba(255,255,255,0.6)" : heroTextFaint }}>
              <MapPin style={{ width: 10, height: 10 }} />
              {r.address}
            </div>
          )}
        </div>
      </div>

      {/* Body */}
      <div style={{ padding: "18px 20px 22px" }}>
        {!isActive ? (
          <div
            style={{
              background: formCardBg,
              borderRadius: radius,
              padding: 20,
              border: `1px solid ${formCardBorder}`,
              display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center",
            }}
          >
            <div
              style={{
                width: 48, height: 48, borderRadius: "50%",
                background: isDark ? "#282e32" : "rgba(0,0,0,0.06)",
                display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 10,
              }}
            >
              <CalendarX2 style={{ width: 22, height: 22, color: onSurfaceMuted }} />
            </div>
            <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 6 }}>
              Buchung derzeit nicht verfügbar
            </div>
            {r.deactivationMessage && (
              <div style={{ fontSize: 12, color: onSurfaceMuted, marginBottom: 10, maxWidth: 300 }}>
                {r.deactivationMessage}
              </div>
            )}
            {r.phone && (
              <div style={{ fontSize: 12, color: onSurfaceMuted, display: "inline-flex", alignItems: "center", gap: 6 }}>
                <Phone style={{ width: 12, height: 12 }} />
                {r.phone}
              </div>
            )}
          </div>
        ) : (
          <div
            style={{
              background: formCardBg,
              borderRadius: radius,
              padding: 18,
              border: `1px solid ${formCardBorder}`,
            }}
          >
            <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 14 }}>
              {r.formHeading || "Tisch reservieren"}
            </div>

            {/* Step indicator */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 14 }}>
              {steps.map((label, i) => (
                <div key={i} style={{ display: "flex", alignItems: "center", gap: 6, flex: 1 }}>
                  <div
                    style={{
                      width: 20, height: 20, borderRadius: "50%",
                      background: i === 0 ? primaryColor : (isDark ? "#282e32" : "rgba(0,0,0,0.08)"),
                      color: i === 0 ? onPrimary : onSurfaceMuted,
                      fontSize: 11, fontWeight: 600,
                      display: "flex", alignItems: "center", justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    {i + 1}
                  </div>
                  <div style={{ fontSize: 10, color: i === 0 ? (isDark ? "#e0e3e5" : "#1a1a1a") : onSurfaceMuted, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {label}
                  </div>
                </div>
              ))}
            </div>

            {/* Mock inputs */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 10 }}>
              <div>
                <div style={{ fontSize: 9, textTransform: "uppercase", letterSpacing: 0.5, color: onSurfaceMuted, marginBottom: 4 }}>Datum</div>
                <div style={{ borderBottom: `1px solid ${isDark ? "#3f484f" : "rgba(0,0,0,0.2)"}`, paddingBottom: 4, fontSize: 12 }}>15.04.2026</div>
              </div>
              <div>
                <div style={{ fontSize: 9, textTransform: "uppercase", letterSpacing: 0.5, color: onSurfaceMuted, marginBottom: 4 }}>Uhrzeit</div>
                <div style={{ borderBottom: `1px solid ${isDark ? "#3f484f" : "rgba(0,0,0,0.2)"}`, paddingBottom: 4, fontSize: 12 }}>19:00</div>
              </div>
            </div>

            <div style={{ marginBottom: 14 }}>
              <div style={{ fontSize: 9, textTransform: "uppercase", letterSpacing: 0.5, color: onSurfaceMuted, marginBottom: 6 }}>Personen</div>
              <GuestsPreview
                style={r.guestCountStyle ?? "buttons"}
                primaryColor={primaryColor}
                onPrimary={onPrimary}
                isDark={isDark}
                radius={radius}
              />
            </div>

            <button type="button" style={ctaStyle}>Weiter</button>

            {r.footerText && (
              <div style={{ fontSize: 10, color: onSurfaceMuted, marginTop: 12, textAlign: "center" }}>
                {r.footerText}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function GuestsPreview({
  style, primaryColor, onPrimary, isDark, radius,
}: { style: string; primaryColor: string; onPrimary: string; isDark: boolean; radius: number }) {
  const pillBase: React.CSSProperties = {
    borderRadius: radius,
    padding: "4px 10px",
    fontSize: 11,
    border: `1px solid ${isDark ? "#3f484f" : "rgba(0,0,0,0.12)"}`,
    background: "transparent",
    color: isDark ? "#e0e3e5" : "#1a1a1a",
  };
  if (style === "dropdown") {
    return (
      <div style={{ ...pillBase, padding: "6px 10px", fontSize: 12, display: "flex", justifyContent: "space-between" }}>
        <span>2 Personen</span>
        <span style={{ opacity: 0.5 }}>▾</span>
      </div>
    );
  }
  if (style === "stepper") {
    return (
      <div style={{ display: "inline-flex", alignItems: "center", gap: 10, border: `1px solid ${isDark ? "#3f484f" : "rgba(0,0,0,0.12)"}`, borderRadius: radius, padding: "4px 10px" }}>
        <button type="button" style={{ background: "transparent", border: "none", color: primaryColor, fontSize: 14, cursor: "default" }}>−</button>
        <span style={{ fontSize: 12, minWidth: 16, textAlign: "center" }}>2</span>
        <button type="button" style={{ background: "transparent", border: "none", color: primaryColor, fontSize: 14, cursor: "default" }}>+</button>
      </div>
    );
  }
  // buttons
  return (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      {[1, 2, 3, 4, 5, 6].map((n) => (
        <div
          key={n}
          style={{
            ...pillBase,
            ...(n === 2 ? { background: primaryColor, color: onPrimary, borderColor: primaryColor } : {}),
          }}
        >
          {n}
        </div>
      ))}
    </div>
  );
}
