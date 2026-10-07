"use client";

import { useState, useEffect } from "react";
import { Check, Loader2, Palette, FileText, FormInput, Code2, Plus, X, Copy, ClipboardCheck, ExternalLink, Monitor, Smartphone } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { FileUpload } from "@/components/ui/file-upload";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { isValidHex } from "@/lib/booking-styling";
import { restaurantOrigin, rootOrigin } from "@/lib/restaurant-url";
import { useAsyncAction } from "@/components/admin/use-async-action";
import { BookingPageShell } from "@/components/booking/booking-page-shell";
import { ActivitiesSection } from "@/components/booking/activities-section";
import { EventsList } from "@/components/booking/events-list";
import type { BookingPreviewStep, BookingPreviewDoneVariant } from "@/components/booking/booking-form";

const TABS = [
  { id: "design",  label: "Design & Layout",   icon: Palette },
  { id: "content", label: "Inhalte & Texte",   icon: FileText },
  { id: "fields",  label: "Formularfelder",    icon: FormInput },
  { id: "widgets", label: "Widgets",           icon: Code2 },
] as const;

type Tab = (typeof TABS)[number]["id"];

const PREVIEW_STEPS: { id: BookingPreviewStep; label: string }[] = [
  { id: "datetime", label: "Schritt 1" },
  { id: "guest",    label: "Schritt 2" },
  { id: "confirm",  label: "Schritt 3" },
  { id: "done",     label: "Bestätigung" },
];

const PREVIEW_DONE_VARIANTS: { id: BookingPreviewDoneVariant; label: string }[] = [
  { id: "confirmed", label: "Bestätigt" },
  { id: "pending",   label: "Anfrage" },
  { id: "verify",    label: "E-Mail-Bestätigung" },
];

type PreviewWidth = "desktop" | "mobile";

// The admin restaurant payload is the loosely-typed API response; this page
// reads dozens of optional fields from it, so it stays untyped here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type RestaurantDraft = Record<string, any>;

// Clamp the Eckenradius input: "" keeps the previous value, anything else is
// parsed and clamped to 0…24 so NaN can never reach the save payload.
function parseCornerRadius(raw: string, previous: number): number {
  if (raw.trim() === "") return previous;
  const n = Number(raw);
  if (!Number.isFinite(n)) return previous;
  return Math.max(0, Math.min(24, Math.round(n)));
}

export default function BookingPagePage() {
  const [activeTab, setActiveTab] = useState<Tab>("design");
  const [restaurant, setRestaurant] = useState<RestaurantDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Save state (pending / error / "Gespeichert" flash keyed by tab).
  const save = useAsyncAction();

  // Single pending-edits buffer. Every input is controlled via effective = {...restaurant, ...edits}.
  // This makes the preview update on every keystroke without touching the server.
  const [edits, setEdits] = useState<RestaurantDraft>({});
  const [copied, setCopied] = useState<string | null>(null);
  const [previewStep, setPreviewStep] = useState<BookingPreviewStep>("datetime");
  const [previewDoneVariant, setPreviewDoneVariant] = useState<BookingPreviewDoneVariant>("confirmed");
  const [previewWidth, setPreviewWidth] = useState<PreviewWidth>("desktop");

  // Per-tab saves mean a user can leave with pending edits on another tab.
  const hasEdits = Object.keys(edits).length > 0;
  useEffect(() => {
    if (!hasEdits) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      // Legacy browsers need returnValue for the prompt to appear.
      e.returnValue = "";
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasEdits]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const r = await api.admin.getRestaurant();
        if (cancelled) return;
        setRestaurant(r);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error && err.message ? err.message : "Fehler beim Laden");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, []);

  function setField(key: string, value: unknown) {
    setEdits((e) => ({ ...e, [key]: value }));
  }

  // Effective values = saved restaurant overlaid with pending edits
  const eff: RestaurantDraft | null = restaurant ? { ...restaurant, ...edits } : null;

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

  const r: RestaurantDraft = eff ?? {};
  const isActive = r.bookingPageActive ?? true;
  // Public URLs live on the restaurant subdomain (see lib/restaurant-url.ts /
  // proxy.ts), not on whatever origin the admin happens to be served from.
  const bookingUrl = restaurantOrigin(r.slug);
  const widgetScriptTag = `<script async src="${rootOrigin()}/widget.js"></script>`;
  const embedCode = `<iframe data-platzeo-embed src="${restaurantOrigin(r.slug)}/embed?id=platzeo-1" width="100%" height="720" style="border:none;width:100%;display:block;" title="Reservierung"></iframe>\n${widgetScriptTag}`;
  const jsEmbedCode = `<div data-platzeo-booking="${r.slug}"></div>\n${widgetScriptTag}`;
  const primaryInvalid = typeof r.primaryColor === "string" && r.primaryColor !== "" && !isValidHex(r.primaryColor);
  const sidebysideWithoutImage = r.heroStyle === "sidebyside" && !r.heroImageUrl;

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
              {hasEdits && (
                <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-[var(--color-primary-container)] text-[var(--color-on-primary-container)]">
                  Ungespeicherte Änderungen
                </span>
              )}
              <div className="ml-auto flex items-center gap-1">
                <SegmentedControl
                  ariaLabel="Vorschau-Breite"
                  value={previewWidth}
                  onChange={setPreviewWidth}
                  options={[
                    { id: "desktop", label: "Desktop", icon: Monitor },
                    { id: "mobile",  label: "Mobil",   icon: Smartphone },
                  ]}
                />
                <a
                  href={bookingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-xs font-medium text-[var(--color-primary)] hover:bg-[var(--color-surface-container)] transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Live-Seite öffnen
                </a>
              </div>
            </div>

            {/* Step switcher: every setting in "Formularfelder" and "Inhalte" is
                visible on some step, so the preview can be driven to each one. */}
            <div className="flex items-center gap-2 mb-3 flex-wrap">
              <SegmentedControl
                ariaLabel="Vorschau-Schritt"
                value={previewStep}
                onChange={setPreviewStep}
                options={PREVIEW_STEPS}
              />
              {previewStep === "done" && (
                <SegmentedControl
                  ariaLabel="Bestätigungs-Variante"
                  value={previewDoneVariant}
                  onChange={setPreviewDoneVariant}
                  options={PREVIEW_DONE_VARIANTS}
                />
              )}
            </div>

            <div
              className={cn("mx-auto transition-[max-width] duration-200", previewWidth === "mobile" ? "max-w-[375px]" : "max-w-none")}
            >
              <BookingPageShell
                restaurant={r}
                slug={r.slug}
                scope={PREVIEW_SCOPE}
                mode="preview"
                className="rounded-xl overflow-hidden border border-[var(--color-surface-container)]"
                formProps={{ previewMode: true, previewStep, previewDoneVariant }}
              >
                <ActivitiesSection slug={r.slug} />
                <EventsList slug={r.slug} />
              </BookingPageShell>
            </div>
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
                      onChange={e => setField("primaryColor", e.target.value.trim())}
                      placeholder="#14422b"
                      className="max-w-[120px]"
                      error={primaryInvalid ? "Bitte als #rrggbb angeben, z. B. #14422b" : undefined}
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
                {sidebysideWithoutImage && (
                  <p className="text-xs text-[var(--color-on-surface-variant)] -mt-3">
                    „Nebeneinander“ benötigt ein Hero-Bild – fällt sonst auf Gradient zurück.
                  </p>
                )}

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
                  step={1}
                  onChange={e => setField("cornerRadius", parseCornerRadius(e.target.value, r.cornerRadius ?? 8))}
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
                    Fortgeschritten: Der Code wird in <code>.platzeo-booking-page {"{"} … {"}"}</code> eingebettet. Erlaubt sind daher
                    CSS-Deklarationen (z.&nbsp;B. <code>letter-spacing: 0.02em;</code>) oder verschachtelte Regeln
                    (CSS Nesting, z.&nbsp;B. <code>h1 {"{"} text-transform: uppercase; {"}"}</code>). Ganze Selektoren auf oberster Ebene funktionieren nicht.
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

                <div className="space-y-3">
                  <Input
                    label="Impressum-URL"
                    type="url"
                    value={r.impressumUrl ?? ""}
                    placeholder="https://www.beispiel.de/impressum"
                    onChange={e => setField("impressumUrl", e.target.value)}
                  />
                  <Input
                    label="Datenschutz-URL"
                    type="url"
                    value={r.privacyUrl ?? ""}
                    placeholder="https://www.beispiel.de/datenschutz"
                    onChange={e => setField("privacyUrl", e.target.value)}
                  />
                  <p className="text-xs text-[var(--color-on-surface-variant)]">
                    Die Links erscheinen im Footer der Buchungsseite und des Embeds. Leer lassen, um sie auszublenden.
                  </p>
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
                keys={["pageTitle", "welcomeText", "formHeading", "stepLabels", "confirmationMsg", "pendingMsg", "footerText", "impressumUrl", "privacyUrl", "bookingLanguage"]}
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
                  <p className="text-xs text-[var(--color-on-surface-variant)] leading-relaxed mb-3">
                    Das Script passt die Höhe des iFrames automatisch an den Inhalt an – kein Scrollen im Formular.
                  </p>
                  <textarea
                    readOnly
                    value={embedCode}
                    rows={5}
                    className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] bg-transparent resize-none font-mono text-xs"
                  />
                  <p className="text-xs text-[var(--color-on-surface-variant)] leading-relaxed mt-2">
                    Optionen als URL-Parameter, z.&nbsp;B. <code>/embed?id=platzeo-1&amp;compact=1</code>:
                    {" "}<code>compact=1</code> (ohne Kopfbereich, nur Formular),
                    {" "}<code>theme=dark</code> oder <code>theme=auto</code> (Farbmodus),
                    {" "}<code>lang=en</code> (Sprache),
                    {" "}<code>primary=1a73e8</code> (Primärfarbe).
                    Bei mehreren iFrames auf einer Seite jedem eine eigene <code>id</code> geben.
                  </p>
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
   Live preview. Renders the shared BookingPageShell (the same
   component as app/[slug]/page.tsx) with the real BookingForm
   in previewMode, so preview and public page cannot drift.
   ────────────────────────────────────────────────────────── */

const PREVIEW_SCOPE = "platzeo-booking-admin-preview";

function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { id: T; label: string; icon?: React.ComponentType<{ className?: string }> }[];
  ariaLabel: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="inline-flex items-center gap-0.5 p-0.5 rounded-md bg-[var(--color-surface-container)]"
    >
      {options.map(({ id, label, icon: Icon }) => {
        const active = value === id;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={active}
            title={label}
            onClick={() => onChange(id)}
            className={cn(
              "inline-flex items-center gap-1 h-6 px-2 rounded text-xs font-medium transition-colors cursor-pointer",
              active
                ? "bg-[var(--color-surface-container-lowest)] text-[var(--color-on-surface)] shadow-sm"
                : "text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]"
            )}
          >
            {Icon && <Icon className="w-3.5 h-3.5" />}
            <span className={Icon ? "hidden sm:inline" : undefined}>{label}</span>
          </button>
        );
      })}
    </div>
  );
}
