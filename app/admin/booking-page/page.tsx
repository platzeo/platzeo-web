"use client";

import { useState, useEffect } from "react";
import { Check, ChevronLeft, ChevronRight, Loader2, Palette, FileText, FormInput, Code2, Plus, X, Copy, ClipboardCheck, MapPin, UtensilsCrossed, CalendarX2, Phone, Minus } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { FileUpload } from "@/components/ui/file-upload";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { buildScopedBookingCss, getFontHref, LIGHT_SURFACE_VARS, DARK_SURFACE_VARS } from "@/lib/booking-styling";
import { getBookingStrings } from "@/lib/booking-i18n";
import { restaurantOrigin, rootOrigin } from "@/lib/restaurant-url";
import { useAsyncAction } from "@/components/admin/use-async-action";

const TABS = [
  { id: "design",  label: "Design & Layout",   icon: Palette },
  { id: "content", label: "Inhalte & Texte",   icon: FileText },
  { id: "fields",  label: "Formularfelder",    icon: FormInput },
  { id: "widgets", label: "Widgets",           icon: Code2 },
] as const;

type Tab = (typeof TABS)[number]["id"];

function isValidHex(v: unknown): v is string {
  return typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);
}

export default function BookingPagePage() {
  const [activeTab, setActiveTab] = useState<Tab>("design");
  const [restaurant, setRestaurant] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Save state (pending / error / "Gespeichert" flash keyed by tab).
  const save = useAsyncAction();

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
      save.flashSuccess(tabId);
      return;
    }
    await save.run(async () => {
      const updated = await api.admin.updateRestaurant(data);
      setRestaurant(updated);
      setEdits((e) => {
        const next = { ...e };
        for (const k of keys) delete next[k];
        return next;
      });
    }, tabId);
  }

  async function toggleActivation() {
    if (!eff) return;
    const newVal = !eff.bookingPageActive;
    // Optimistic: write to restaurant directly
    const previous = restaurant;
    setRestaurant({ ...restaurant, bookingPageActive: newVal });
    const ok = await save.run(async () => {
      const updated = await api.admin.updateRestaurant({ bookingPageActive: newVal });
      setRestaurant(updated);
    }, null);
    if (!ok) setRestaurant({ ...previous, bookingPageActive: !newVal });
  }

  function copyToClipboard(text: string, key: string) {
    navigator.clipboard.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied(null), 2000);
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
  // Public URLs live on the restaurant subdomain (see lib/restaurant-url.ts /
  // proxy.ts), not on whatever origin the admin happens to be served from.
  const bookingUrl = restaurantOrigin(r.slug);
  const embedCode = `<iframe src="${restaurantOrigin(r.slug)}/embed" width="100%" height="700" frameborder="0" style="border:none;border-radius:8px;"></iframe>`;
  const jsEmbedCode = `<div data-platzeo-booking="${r.slug}"></div>\n<script async src="${rootOrigin()}/widget.js"></script>`;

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
                onClick={() => { setActiveTab(id); save.clearError(); }}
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
          {/* Live preview — renders the same layout as the public /[slug] page, inline */}
          <div className="lg:w-[46%] xl:w-[50%] bg-[var(--color-surface-container-low)] border-b lg:border-b-0 lg:border-r border-[var(--color-surface-container)] p-4 sm:p-6 overflow-y-auto">
            <div className="flex items-center gap-2 mb-3 flex-wrap">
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
                {save.error && (
                  <p className="text-sm text-[var(--color-error)]" role="alert">{save.error}</p>
                )}
                <Button size="sm" onClick={() => saveFields(["deactivationMessage"], "deactivation")} disabled={save.pending || !("deactivationMessage" in edits)}>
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

                <div className="flex flex-col gap-1">
                  <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
                    Eigenes CSS
                  </label>
                  <p className="text-xs text-[var(--color-on-surface-variant)] mb-1">
                    Fortgeschritten: CSS-Eigenschaften, die auf die Buchungsseite angewendet werden (z.&nbsp;B. <code>letter-spacing: 0.02em;</code>).
                  </p>
                  <textarea
                    value={r.customCss ?? ""}
                    onChange={e => setField("customCss", e.target.value)}
                    rows={4}
                    placeholder="letter-spacing: 0.02em;"
                    spellCheck={false}
                    className="input-underline w-full py-2 text-xs font-mono text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent resize-none"
                  />
                </div>
              </div>
              <SaveButton
                tab="design"
                keys={["primaryColor", "heroStyle", "themeMode", "fontFamily", "cornerRadius", "buttonStyle", "customCss"]}
                edits={edits}
                savedTab={save.success}
                saving={save.pending}
                error={save.error}
                onSave={saveFields}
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
                edits={edits}
                savedTab={save.success}
                saving={save.pending}
                error={save.error}
                onSave={saveFields}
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

                <div className="pt-3 border-t border-[var(--color-surface-container)] space-y-5">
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
                  <Select
                    label="Uhrzeit-Stil"
                    value={r.timeSlotStyle ?? "buttons"}
                    onChange={e => setField("timeSlotStyle", e.target.value)}
                    options={[
                      { value: "buttons",  label: "Buttons" },
                      { value: "dropdown", label: "Dropdown" },
                      { value: "list",     label: "Liste" },
                    ]}
                  />
                </div>

                {/* Custom fields */}
                <div className="pt-4 border-t border-[var(--color-surface-container)]">
                  <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-1">
                    Eigene Felder
                  </label>
                  <p className="text-xs text-[var(--color-on-surface-variant)] mb-3">
                    Bis zu 3 zusätzliche Felder im Buchungsformular (z.&nbsp;B. Firmenname, Allergien).
                  </p>
                  <CustomFieldsEditor
                    fields={r.customFields ?? []}
                    onChange={(next) => setField("customFields", next)}
                  />
                </div>
              </div>
              <SaveButton
                tab="fields"
                keys={["phoneVisible", "notesVisible", "occasionVisible", "occasionOptions", "termsEnabled", "termsUrl", "newsletterEnabled", "newsletterLabel", "guestCountStyle", "timeSlotStyle", "customFields"]}
                edits={edits}
                savedTab={save.success}
                saving={save.pending}
                error={save.error}
                onSave={saveFields}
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

                {/* Social / SEO (Open Graph) */}
                <div className="pt-6 border-t border-[var(--color-surface-container)] space-y-5">
                  <div>
                    <h4 className="font-display text-sm font-semibold text-[var(--color-on-surface)]">
                      Soziale Medien & SEO
                    </h4>
                    <p className="text-xs text-[var(--color-on-surface-variant)] mt-1">
                      Wie die Buchungsseite beim Teilen (z.&nbsp;B. WhatsApp, Facebook) und in Suchmaschinen erscheint.
                    </p>
                  </div>

                  <Input
                    label="Titel beim Teilen"
                    value={r.ogTitle ?? ""}
                    placeholder={r.pageTitle || r.name || "Tisch reservieren"}
                    onChange={e => setField("ogTitle", e.target.value)}
                  />

                  <div className="flex flex-col gap-1">
                    <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
                      Beschreibung beim Teilen
                    </label>
                    <textarea
                      value={r.ogDescription ?? ""}
                      onChange={e => setField("ogDescription", e.target.value)}
                      rows={2}
                      placeholder={r.welcomeText || "Reservieren Sie ganz einfach online einen Tisch."}
                      className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent resize-none"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-2">
                      Vorschaubild
                    </label>
                    <FileUpload
                      currentUrl={r.ogImageUrl}
                      onUpload={async (file) => {
                        const { url, restaurant: updated } = await api.admin.uploadImage(file, "og");
                        setRestaurant(updated);
                        return url;
                      }}
                      onRemove={async () => {
                        const { restaurant: updated } = await api.admin.removeImage("og");
                        setRestaurant(updated);
                      }}
                      recommendation="Empfohlen: 1200 × 630 px"
                    />
                    <p className="text-xs text-[var(--color-on-surface-variant)] mt-1">
                      Ohne eigenes Bild wird das Hero-Bild verwendet.
                    </p>
                  </div>

                  <SaveButton
                    tab="og"
                    keys={["ogTitle", "ogDescription"]}
                    edits={edits}
                    savedTab={save.success}
                    saving={save.pending}
                    error={save.error}
                    onSave={saveFields}
                  />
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
   Presentational bits. Module-level so React keeps their DOM
   between renders (defining them inside the page component
   remounted them on every keystroke).
   ────────────────────────────────────────────────────────── */

function SaveButton({
  tab,
  keys,
  edits,
  savedTab,
  saving,
  error,
  onSave,
}: {
  tab: string;
  keys: string[];
  edits: Record<string, unknown>;
  savedTab: string | null;
  saving: boolean;
  error?: string | null;
  onSave: (keys: string[], tab: string) => void;
}) {
  const saved = savedTab === tab;
  const dirty = keys.some((k) => k in edits);
  return (
    <div className="space-y-2">
      {error && (
        <p className="text-sm text-[var(--color-error)]" role="alert">{error}</p>
      )}
      <Button
        onClick={() => onSave(keys, tab)}
        disabled={saved || saving || !dirty}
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

/* ──────────────────────────────────────────────────────────
   Custom-fields editor (admin "customFields"). Up to 3 extra
   form fields, each text or select; select fields carry their
   own option list.
   ────────────────────────────────────────────────────────── */

type CustomField = { label: string; type: string; required: boolean; options?: string[] };

function CustomFieldsEditor({
  fields,
  onChange,
}: {
  fields: CustomField[];
  onChange: (next: CustomField[]) => void;
}) {
  const update = (idx: number, patch: Partial<CustomField>) =>
    onChange(fields.map((f, i) => (i === idx ? { ...f, ...patch } : f)));
  const remove = (idx: number) => onChange(fields.filter((_, i) => i !== idx));
  const add = () => {
    if (fields.length >= 3) return;
    onChange([...fields, { label: "", type: "text", required: false }]);
  };

  return (
    <div className="space-y-3">
      {fields.map((field, idx) => (
        <div
          key={idx}
          className="rounded-lg border border-[var(--color-surface-container)] p-3 space-y-3"
        >
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={field.label}
              placeholder="Feldbezeichnung (z.B. Firmenname)"
              onChange={e => update(idx, { label: e.target.value })}
              className="input-underline flex-1 py-1.5 text-sm text-[var(--color-on-surface)] bg-transparent"
            />
            <button
              type="button"
              onClick={() => remove(idx)}
              className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors cursor-pointer flex-shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <Select
              value={field.type}
              onChange={e => update(idx, { type: e.target.value })}
              options={[
                { value: "text",   label: "Textfeld" },
                { value: "select", label: "Auswahl" },
              ]}
              className="max-w-[150px]"
            />
            <label className="flex items-center gap-2 text-sm text-[var(--color-on-surface)] cursor-pointer">
              <input
                type="checkbox"
                checked={field.required}
                onChange={e => update(idx, { required: e.target.checked })}
                className="accent-[var(--color-primary)]"
              />
              Pflichtfeld
            </label>
          </div>

          {field.type === "select" && (
            <div className="pl-1 space-y-2">
              <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block">
                Optionen
              </label>
              {(field.options ?? []).map((opt, optIdx) => (
                <div key={optIdx} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={opt}
                    onChange={e => {
                      const opts = [...(field.options ?? [])];
                      opts[optIdx] = e.target.value;
                      update(idx, { options: opts });
                    }}
                    className="input-underline flex-1 py-1.5 text-sm text-[var(--color-on-surface)] bg-transparent"
                  />
                  <button
                    type="button"
                    onClick={() => update(idx, { options: (field.options ?? []).filter((_, i) => i !== optIdx) })}
                    className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => update(idx, { options: [...(field.options ?? []), ""] })}
                className="flex items-center gap-1.5 text-sm text-[var(--color-primary)] hover:underline cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Option hinzufügen
              </button>
            </div>
          )}
        </div>
      ))}

      {fields.length < 3 && (
        <button
          type="button"
          onClick={add}
          className="flex items-center gap-1.5 text-sm text-[var(--color-primary)] hover:underline cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          Feld hinzufügen
        </button>
      )}
    </div>
  );
}

/* ──────────────────────────────────────────────────────────
   Live preview — mirrors web/app/[slug]/page.tsx 1:1.
   Uses the same Tailwind classes and the same scoped CSS so
   the preview matches what the public booking page renders.
   The admin chrome lives outside the SCOPE wrapper so its
   colors/font are not affected by the override.
   ────────────────────────────────────────────────────────── */

const SCOPE = "platzeo-booking-admin-preview";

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

function BookingPreview({ r }: { r: any }) {
  const primaryColor = isValidHex(r.primaryColor) ? r.primaryColor : "#14422b";
  const themeMode = r.themeMode ?? "light";
  const isDark = themeMode === "dark";
  const isAuto = themeMode === "auto";
  const t = getBookingStrings(r.bookingLanguage);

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

  const colorOverrides: Record<string, string> = {
    "--color-primary": primaryColor,
    "--color-primary-container": containerColor,
    "--color-primary-hover": darkenHex(primaryColor, 0.2),
    "--color-on-primary": onPrimary,
    "--color-status-confirmed": primaryColor,
    "--hero-text": hasHeroImage ? "#ffffff" : heroTextMain,
    "--hero-text-muted": hasHeroImage ? "rgba(255,255,255,0.75)" : heroTextMuted,
    "--hero-text-faint": hasHeroImage ? "rgba(255,255,255,0.6)" : heroTextFaint,
    "--hero-glass-bg": hasHeroImage ? "rgba(255,255,255,0.15)" : heroGlassBg,
    // Surfaces: explicit for light/dark so the admin theme doesn't leak in.
    // For "auto" we leave them out of the inline styles and drive them from
    // the stylesheet (base + prefers-color-scheme) — inline would otherwise
    // always win and defeat the media query.
    ...(isAuto ? {} : isDark ? DARK_SURFACE_VARS : LIGHT_SURFACE_VARS),
  };

  const fontHref = getFontHref(r.fontFamily);
  const scopedCss = buildScopedBookingCss({
    scope: SCOPE,
    fontFamily: r.fontFamily,
    cornerRadius: r.cornerRadius,
    buttonStyle: r.buttonStyle,
    customCss: r.customCss,
    baseVars: isAuto ? LIGHT_SURFACE_VARS : null,
    autoDarkVars: isAuto ? DARK_SURFACE_VARS : null,
  });

  const heroStyle: "gradient" | "fullwidth" | "compact" | "sidebyside" =
    r.heroStyle === "fullwidth" || r.heroStyle === "compact" || r.heroStyle === "sidebyside"
      ? r.heroStyle
      : "gradient";

  const heroBgInner = (
    <>
      {r.heroImageUrl ? (
        <div
          className="absolute inset-0 bg-cover bg-center"
          style={{ backgroundImage: `url(${r.heroImageUrl})` }}
        >
          <div className="absolute inset-0 bg-black/50" />
        </div>
      ) : (
        <div
          className="absolute inset-0 opacity-10"
          style={{
            backgroundImage:
              "radial-gradient(circle at 20% 50%, white 1px, transparent 1px), radial-gradient(circle at 80% 20%, white 1px, transparent 1px)",
            backgroundSize: "60px 60px",
          }}
        />
      )}
    </>
  );

  const heroContent = (
    <div className="relative max-w-xl mx-auto px-6 text-center">
      <div className="flex items-center justify-center gap-3 mb-3">
        <div
          className="w-9 h-9 rounded-lg flex items-center justify-center overflow-hidden flex-shrink-0"
          style={{ backgroundColor: "var(--hero-glass-bg)" }}
        >
          {r.logoUrl ? (
            <img src={r.logoUrl} alt={r.name} className="w-full h-full object-cover" />
          ) : (
            <UtensilsCrossed className="w-5 h-5" style={{ color: "var(--hero-text)" }} />
          )}
        </div>
        <h1 className="font-display text-2xl md:text-3xl font-bold leading-tight" style={{ color: "var(--hero-text)" }}>
          {r.pageTitle || r.name || "Restaurant"}
        </h1>
      </div>
      {(r.welcomeText || r.description) && (
        <p className="text-sm max-w-sm mx-auto leading-relaxed mb-2" style={{ color: "var(--hero-text-muted)" }}>
          {r.welcomeText || r.description}
        </p>
      )}
      {r.address && (
        <div className="flex items-center justify-center gap-1.5 text-xs" style={{ color: "var(--hero-text-faint)" }}>
          <MapPin className="w-3 h-3 flex-shrink-0" />
          {r.address}
        </div>
      )}
    </div>
  );

  const heroPaddingClass =
    heroStyle === "compact"
      ? "py-5"
      : heroStyle === "fullwidth"
        ? "py-16"
        : "py-10";

  const heroSection =
    heroStyle === "sidebyside" && r.heroImageUrl ? (
      <div className="grid md:grid-cols-2 gap-0 items-stretch">
        <div
          className="bg-cover bg-center min-h-[160px] md:min-h-[260px]"
          style={{ backgroundImage: `url(${r.heroImageUrl})` }}
        />
        <div className="gradient-primary relative overflow-hidden flex items-center">
          <div className="py-8 w-full">{heroContent}</div>
        </div>
      </div>
    ) : (
      <div className="gradient-primary relative overflow-hidden">
        {heroBgInner}
        <div className={heroPaddingClass}>{heroContent}</div>
      </div>
    );

  const inactive = r.bookingPageActive === false;

  return (
    <div
      className={`${SCOPE} rounded-xl overflow-hidden border border-[var(--color-surface-container)] bg-[var(--color-surface)]`}
      style={colorOverrides as React.CSSProperties}
      lang={t.htmlLang}
    >
      {fontHref && <link rel="stylesheet" href={fontHref} />}
      {scopedCss && <style dangerouslySetInnerHTML={{ __html: scopedCss }} />}

      {heroSection}

      <div className="max-w-xl mx-auto px-6 py-8">
        {inactive ? (
          <div
            className="bg-[var(--color-surface-container-lowest)] rounded-xl p-6 flex flex-col items-center text-center"
            style={{ boxShadow: "0px 12px 32px rgba(25, 28, 30, 0.06)" }}
          >
            <div className="w-14 h-14 rounded-full bg-[var(--color-surface-container-high)] flex items-center justify-center mb-3">
              <CalendarX2 className="w-7 h-7 text-[var(--color-on-surface-variant)]" />
            </div>
            <h2 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-2">
              {t.bookingUnavailable}
            </h2>
            {r.deactivationMessage && (
              <p className="text-sm text-[var(--color-on-surface-variant)] mb-3 max-w-sm">
                {r.deactivationMessage}
              </p>
            )}
            {r.phone && (
              <div className="flex items-center gap-2 text-sm text-[var(--color-on-surface-variant)]">
                <Phone className="w-4 h-4 flex-shrink-0" />
                <span>{t.phoneAvailable} {r.phone}</span>
              </div>
            )}
          </div>
        ) : (
          <div
            className="bg-[var(--color-surface-container-lowest)] rounded-xl p-6"
            style={{ boxShadow: "0px 12px 32px rgba(25, 28, 30, 0.06)" }}
          >
            <h2 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-5">
              {r.formHeading || t.bookingTitle}
            </h2>
            <BookingFormPreview r={r} />
          </div>
        )}
      </div>
    </div>
  );
}

/* Static mock of BookingForm's first step — same Tailwind classes,
   no API calls, no side effects. */
function BookingFormPreview({ r }: { r: any }) {
  const t = getBookingStrings(r.bookingLanguage);
  const stepLabels = [
    r.stepLabels?.step1 || t.stepDateTime,
    r.stepLabels?.step2 || t.stepContact,
    r.stepLabels?.step3 || t.stepConfirm,
  ];
  const partySize = 2;
  const maxPartySize = r.maxPartySize ?? 8;
  const guestCountStyle: "buttons" | "dropdown" | "stepper" =
    r.guestCountStyle === "dropdown" || r.guestCountStyle === "stepper" ? r.guestCountStyle : "buttons";
  const timeSlotStyle: "buttons" | "dropdown" | "list" =
    r.timeSlotStyle === "dropdown" || r.timeSlotStyle === "list" ? r.timeSlotStyle : "buttons";

  // Preview a calendar for the current month with mock availability.
  const today = new Date();
  const year = today.getFullYear();
  const month = today.getMonth();
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const selectedDay = Math.min(today.getDate() + 2, daysInMonth);
  const availableDays = new Set<number>();
  for (let d = today.getDate(); d <= daysInMonth; d++) {
    if (d % 2 === 0 || d === selectedDay) availableDays.add(d);
  }

  const sampleSlots = ["18:00", "18:30", "19:00", "19:30", "20:00"];
  const selectedSlot = "19:00";

  return (
    <div className="w-full">
      {/* Step indicator */}
      <div className="flex items-center gap-0 mb-6">
        {stepLabels.map((label, i) => {
          const isActive = i === 0;
          return (
            <div key={i} className="flex items-center flex-1">
              <div className="flex flex-col items-center gap-1">
                <div className={cn(
                  "w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold",
                  isActive
                    ? "gradient-primary text-[var(--color-on-primary)]"
                    : "bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)]"
                )}>
                  {i + 1}
                </div>
                <span className={cn("text-xs whitespace-nowrap", isActive ? "text-[var(--color-primary)] font-medium" : "text-[var(--color-on-surface-variant)]")}>
                  {label}
                </span>
              </div>
              {i < 2 && (
                <div className="flex-1 h-px bg-[var(--color-surface-container-high)] mx-2 mt-[-14px]" />
              )}
            </div>
          );
        })}
      </div>

      <div className="space-y-5">
        {/* Party size */}
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-3">
            {t.persons}
          </p>
          <PartySizePreview variant={guestCountStyle} value={partySize} max={maxPartySize} />
        </div>

        {/* Calendar */}
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-3">
            {t.date}
          </p>
          <div className="bg-[var(--color-surface-container-low)] rounded-lg p-3">
            <div className="flex items-center justify-between mb-3">
              <button type="button" className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)]">
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="font-display text-sm font-semibold text-[var(--color-on-surface)]">
                {t.months[month]} {year}
              </span>
              <button type="button" className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)]">
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-7 mb-1">
              {t.daysShort.map((d) => (
                <div key={d} className="text-center text-[10px] font-bold uppercase tracking-[0.05em] text-[var(--color-outline)] py-1">
                  {d}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-0.5">
              {Array.from({ length: firstDay }).map((_, i) => (
                <div key={`empty-${i}`} />
              ))}
              {Array.from({ length: daysInMonth }, (_, i) => {
                const d = i + 1;
                const isPast = d < today.getDate();
                const isSelected = d === selectedDay;
                const hasAvailability = availableDays.has(d);
                const isUnavailable = !isPast && !hasAvailability;
                return (
                  <div
                    key={d}
                    className={cn(
                      "aspect-square flex items-center justify-center text-xs rounded-md",
                      isSelected && "gradient-primary text-[var(--color-on-primary)] font-semibold",
                      !isSelected && !isPast && hasAvailability && "bg-[var(--color-primary)]/10 text-[var(--color-primary)] font-medium",
                      (isUnavailable || isPast) && "text-[var(--color-outline)] opacity-40"
                    )}
                  >
                    {d}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Time slots */}
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-3">
            {t.time}
          </p>
          <TimeSlotPreview variant={timeSlotStyle} slots={sampleSlots} value={selectedSlot} t={t} />
        </div>

        {r.footerText && (
          <p className="text-xs text-[var(--color-on-surface-variant)] text-center pt-2">
            {r.footerText}
          </p>
        )}
      </div>
    </div>
  );
}

function PartySizePreview({
  variant, value, max,
}: { variant: "buttons" | "dropdown" | "stepper"; value: number; max: number }) {
  if (variant === "dropdown") {
    return (
      <div className="bg-[var(--color-surface-container-low)] rounded-md px-3 py-2 text-sm text-[var(--color-on-surface)] flex items-center justify-between max-w-[180px]">
        <span>{value} {value === 1 ? "Person" : "Personen"}</span>
        <span className="opacity-50">▾</span>
      </div>
    );
  }
  if (variant === "stepper") {
    return (
      <div className="inline-flex items-center gap-3 bg-[var(--color-surface-container-low)] rounded-md px-3 py-1.5">
        <button type="button" className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--color-primary)]">
          <Minus className="w-4 h-4" />
        </button>
        <span className="text-sm font-medium text-[var(--color-on-surface)] min-w-[24px] text-center">{value}</span>
        <button type="button" className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--color-primary)]">
          <Plus className="w-4 h-4" />
        </button>
      </div>
    );
  }
  // buttons
  const count = Math.min(max, 8);
  return (
    <div className="flex flex-wrap gap-2">
      {Array.from({ length: count }, (_, i) => i + 1).map((n) => (
        <div
          key={n}
          className={cn(
            "w-9 h-9 rounded-md flex items-center justify-center text-sm font-medium",
            n === value
              ? "gradient-primary text-[var(--color-on-primary)]"
              : "bg-[var(--color-surface-container-low)] text-[var(--color-on-surface)]"
          )}
        >
          {n}
        </div>
      ))}
    </div>
  );
}

function TimeSlotPreview({
  variant, slots, value, t,
}: {
  variant: "buttons" | "dropdown" | "list";
  slots: string[];
  value: string;
  t: ReturnType<typeof getBookingStrings>;
}) {
  const suffix = t.timesUhr ? ` ${t.timesUhr}` : "";

  if (variant === "dropdown") {
    return (
      <div className="bg-[var(--color-surface-container-low)] rounded-md px-3 py-2 text-sm text-[var(--color-on-surface)] flex items-center justify-between">
        <span>{value}{suffix}</span>
        <span className="opacity-50">▾</span>
      </div>
    );
  }

  if (variant === "list") {
    return (
      <div className="flex flex-col gap-2">
        {slots.map((slot) => (
          <div
            key={slot}
            className={cn(
              "w-full px-4 h-11 rounded-md text-sm font-medium flex items-center",
              slot === value
                ? "gradient-primary text-[var(--color-on-primary)]"
                : "bg-[var(--color-surface-container-low)] text-[var(--color-on-surface)]"
            )}
          >
            {slot}{suffix}
          </div>
        ))}
      </div>
    );
  }

  // buttons
  return (
    <div className="flex flex-wrap gap-2">
      {slots.map((slot) => (
        <div
          key={slot}
          className={cn(
            "px-3 h-9 rounded-md text-sm font-medium flex items-center",
            slot === value
              ? "gradient-primary text-[var(--color-on-primary)]"
              : "bg-[var(--color-surface-container-low)] text-[var(--color-on-surface)]"
          )}
        >
          {slot}
        </div>
      ))}
    </div>
  );
}

