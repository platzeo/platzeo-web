"use client";

import Link from "next/link";
import { Suspense, useState, useEffect, useMemo, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { Check, Loader2, Plus, X, Copy, ClipboardCheck, ExternalLink, Monitor, Smartphone, Eye, Printer } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Modal } from "@/components/ui/modal";
import { FileUpload } from "@/components/ui/file-upload";
import { api, ApiError } from "@/lib/api";
import type { AdminRestaurant } from "@/lib/api-types";
import { SectionSelect } from "@/components/ui/section-select";
import { cn } from "@/lib/utils";
import { isValidHex } from "@/lib/booking-styling";
import {
  BOOKING_FIELD_LIMITS,
  BOOKING_TEXT_LIMITS,
  newCustomFieldId,
  withCustomFieldIds,
  type CustomFieldConfig,
  type IdentifiedCustomField,
} from "@/lib/booking-fields";
import { restaurantUpdateSchema, zodFieldErrors } from "@/lib/validations";
import { restaurantImagePath } from "@/lib/restaurant-image";
import { ownNameOrigin, restaurantOrigin, rootOrigin } from "@/lib/restaurant-url";
import type { CustomDomainAnswer } from "@/lib/custom-domain/view";
import { CustomDomainSettings } from "@/components/admin/custom-domain";
import { DirectoryPreview, DirectorySettings } from "@/components/admin/directory-settings";
import { useAsyncAction } from "@/components/admin/use-async-action";
import { useAccess } from "@/components/access-provider";
import { useUnsavedChanges } from "@/lib/use-unsaved-changes";
import { BookingPageShell } from "@/components/booking/booking-page-shell";
import { ActivitiesSection } from "@/components/booking/activities-section";
import { EventsList } from "@/components/booking/events-list";
import type { BookingPreviewStep, BookingPreviewDoneVariant } from "@/components/booking/booking-form";
import { PreviewFrame, type PreviewWidth } from "./preview-frame";
import { ImpressumFields, LegalLinksNote } from "@/components/admin/impressum-fields";
import { Switch } from "@/components/ui/switch";

// Each tab with the settings it holds. One "Speichern" saves every pending
// edit, whatever tab it was made on; the keys say where an edit or an error
// belongs, so the page can name the tab.
const TABS = [
  {
    id: "design",
    label: "Design & Layout",
    keys: ["primaryColor", "heroStyle", "themeMode", "fontFamily", "cornerRadius", "buttonStyle", "customCss"],
  },
  {
    id: "content",
    label: "Inhalte & Texte",
    keys: ["pageTitle", "welcomeText", "menuUrl", "formHeading", "stepLabels", "confirmationMsg", "pendingMsg", "footerText", "impressumUrl", "privacyUrl", "impressum", "bookingLanguage"],
  },
  {
    id: "fields",
    label: "Formularfelder",
    keys: ["phoneVisible", "notesVisible", "occasionVisible", "occasionOptions", "termsEnabled", "termsUrl", "newsletterEnabled", "newsletterLabel", "guestCountStyle", "timeSlotStyle", "customFields"],
  },
  {
    id: "widgets",
    label: "Widgets",
    keys: ["ogTitle", "ogDescription"],
  },
  {
    id: "directory",
    label: "Verzeichnis",
    keys: ["directoryListed", "cuisines", "directoryText", "directoryImages"],
  },
  // Saves by itself: a name is checked the moment it is entered.
  { id: "domain", label: "Eigene Domain", keys: [] },
] as const;

type Tab = (typeof TABS)[number]["id"];

// Names of the settings as the page shows them, for messages that are not
// next to their field (an error on another tab).
const FIELD_LABELS: Record<string, string> = {
  primaryColor: "Primärfarbe",
  heroStyle: "Kopfbereich",
  themeMode: "Farbmodus",
  fontFamily: "Schriftart",
  cornerRadius: "Eckenradius",
  buttonStyle: "Schaltflächen",
  customCss: "Eigenes CSS",
  pageTitle: "Seitentitel",
  welcomeText: "Willkommenstext",
  formHeading: "Formular-Überschrift",
  stepLabels: "Schritt-Bezeichnungen",
  confirmationMsg: "Bestätigungsnachricht",
  pendingMsg: "Anfrage-Nachricht",
  footerText: "Footer-Text",
  impressumUrl: "Impressum-URL",
  privacyUrl: "Datenschutz-URL",
  impressum: "Angaben für das Impressum",
  bookingLanguage: "Sprache",
  occasionOptions: "Anlass-Optionen",
  termsUrl: "AGB-URL",
  newsletterLabel: "Newsletter-Label",
  customFields: "Eigene Felder",
  ogTitle: "Titel beim Teilen",
  ogDescription: "Beschreibung beim Teilen",
  directoryListed: "Im Verzeichnis zeigen",
  cuisines: "Küche",
  directoryText: "Ein Satz über Ihr Restaurant",
  directoryImages: "Bilder",
  menuUrl: "Link zur Speisekarte",
  deactivationMessage: "Nachricht bei Deaktivierung",
};

function tabOf(key: string): (typeof TABS)[number] | null {
  return TABS.find((t) => (t.keys as readonly string[]).includes(key)) ?? null;
}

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

// The restaurant as the server sent it, or the edits on top of it that are
// not saved yet: any field may be missing.
type RestaurantDraft = Partial<AdminRestaurant>;

/** A sentence the owner can act on, whatever the server or the network said. */
function readableError(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.status === 401) return "Sie sind nicht mehr angemeldet. Bitte melden Sie sich erneut an.";
    if (err.status === 403) return err.message || "Dafür fehlt Ihnen die Berechtigung.";
    if (err.status === 413) return "Die Datei ist zu groß.";
    // A 5xx carries no text for people ("Internal Server Error").
    if (err.status >= 500) return "Der Server hat einen Fehler gemeldet. Bitte versuchen Sie es in einem Moment erneut.";
    return err.message || fallback;
  }
  return "Keine Verbindung zum Server. Bitte prüfen Sie Ihre Internetverbindung.";
}

/** True from the `lg` breakpoint up, where preview and settings sit side by side. */
function useWideLayout(): boolean {
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 1024px)");
    const update = () => setWide(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return wide;
}

export default function BookingPagePage() {
  return (
    <Suspense>
      <BookingPageEditor />
    </Suspense>
  );
}

function BookingPageEditor() {
  const { can, canAccount, overview } = useAccess();
  // The server checks every save; this only decides what the page offers.
  const canEdit = can("settings.booking_page");

  const [activeTab, setActiveTab] = useState<Tab>("design");
  const [restaurant, setRestaurant] = useState<RestaurantDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Save state (pending / error / "Gespeichert" flash).
  const save = useAsyncAction();
  // Messages per setting, from the check before saving or from the server.
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  // Why the text in "Eckenradius" is no number the page can use, or null.
  // The field keeps what was typed; nothing is saved meanwhile.
  const [radiusProblem, setRadiusProblem] = useState<string | null>(null);
  // Counted up by "Verwerfen", so that the field drops a refused text too.
  const [discards, setDiscards] = useState(0);

  // Single pending-edits buffer. Every input is controlled via effective = {...restaurant, ...edits}.
  // This makes the preview update on every keystroke without touching the server.
  const [edits, setEdits] = useState<RestaurantDraft>({});
  const [copied, setCopied] = useState<string | null>(null);
  const [customDomain, setCustomDomain] = useState<CustomDomainAnswer | null>(null);
  const [previewStep, setPreviewStep] = useState<BookingPreviewStep>("datetime");
  const [previewDoneVariant, setPreviewDoneVariant] = useState<BookingPreviewDoneVariant>("confirmed");
  const [previewWidth, setPreviewWidth] = useState<PreviewWidth>("desktop");
  // Below `lg` the preview is a sheet over the settings, opened on demand:
  // stacked above them it pushed the first setting 1600 px down the page.
  const wide = useWideLayout();
  const [previewOpen, setPreviewOpen] = useState(false);
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);

  const hasEdits = Object.keys(edits).length > 0;
  const unsaved = useUnsavedChanges(hasEdits);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const [r, own] = await Promise.all([
          api.admin.getRestaurant(),
          api.admin.getCustomDomain().catch(() => null),
        ]);
        if (cancelled) return;
        setRestaurant(r);
        setCustomDomain(own);
      } catch (err) {
        if (!cancelled) setError(readableError(err, "Fehler beim Laden"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, []);

  // The first-steps guide links to a tab and a field, e.g.
  // ?tab=content&field=impressum-url for a missing legal link: the tab opens
  // and the field gets the cursor once the page has loaded.
  const params = useSearchParams();
  const wantedTab = params.get("tab");
  const wantedField = params.get("field");
  useEffect(() => {
    const tab = TABS.find((t) => t.id === wantedTab);
    if (tab) setActiveTab(tab.id);
  }, [wantedTab]);
  useEffect(() => {
    if (!wantedField || loading) return;
    const frame = requestAnimationFrame(() => {
      const field = document.getElementById(wantedField);
      if (!(field instanceof HTMLElement)) return;
      field.scrollIntoView({ block: "center" });
      field.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [wantedField, wantedTab, loading]);

  // A phone starts with the phone preview.
  useEffect(() => {
    if (window.matchMedia("(max-width: 639px)").matches) setPreviewWidth("mobile");
  }, []);

  // The preview sheet is a dialog: Escape closes it, like the other dialogs
  // of the admin. It used to close only through its button.
  useEffect(() => {
    if (wide || !previewOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPreviewOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [wide, previewOpen]);

  function setField(key: string, value: unknown) {
    setEdits((e) => ({ ...e, [key]: value }));
    setFieldErrors((errs) => {
      if (!(key in errs)) return errs;
      const next = { ...errs };
      delete next[key];
      return next;
    });
  }

  // Effective values = saved restaurant overlaid with pending edits
  const eff: RestaurantDraft | null = restaurant ? { ...restaurant, ...edits } : null;

  // Tabs that hold unsaved edits or errors, for the marks in the tab row.
  const dirtyTabs = useMemo(
    () => new Set(Object.keys(edits).map((k) => tabOf(k)?.id).filter(Boolean) as Tab[]),
    [edits],
  );
  const errorTabs = useMemo(
    () => new Set(Object.keys(fieldErrors).map((k) => tabOf(k)?.id).filter(Boolean) as Tab[]),
    [fieldErrors],
  );

  /** Shows the errors and opens the first tab that has one. */
  function showFieldErrors(errors: Record<string, string>) {
    setFieldErrors(errors);
    const first = Object.keys(errors).map((k) => tabOf(k)).find(Boolean);
    if (first && !Object.keys(errors).some((k) => tabOf(k)?.id === activeTab)) setActiveTab(first.id);
  }

  /** Saves every pending edit, on whichever tab it was made. */
  async function saveAll(only?: string[]) {
    if (!eff) return;
    const data: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(edits)) {
      if (!only || only.includes(k)) data[k] = v;
    }
    const keys = Object.keys(data);
    if (radiusProblem && (!only || only.includes("cornerRadius"))) {
      showFieldErrors({ cornerRadius: radiusProblem });
      save.setError("Bitte prüfen Sie die markierten Angaben.");
      return;
    }
    if (keys.length === 0) return;

    // The same schema the server uses, so a refusal shows up at the field
    // before anything is sent.
    const checked = restaurantUpdateSchema.safeParse(data);
    if (!checked.success) {
      showFieldErrors(zodFieldErrors(checked.error));
      save.setError("Bitte prüfen Sie die markierten Angaben.");
      return;
    }
    setFieldErrors({});

    await save.run(async () => {
      try {
        const updated = await api.admin.updateRestaurant(data);
        setRestaurant(updated);
        setEdits((e) => {
          const next = { ...e };
          for (const k of keys) delete next[k as keyof RestaurantDraft];
          return next;
        });
      } catch (err) {
        if (err instanceof ApiError && err.fieldErrors) showFieldErrors(err.fieldErrors);
        throw new Error(readableError(err, "Die Änderungen konnten nicht gespeichert werden."));
      }
    }, only ? only[0] : "all");
  }

  function discardEdits() {
    setEdits({});
    setFieldErrors({});
    setDiscards((n) => n + 1);
    save.clearError();
  }

  async function setActivation(newVal: boolean) {
    if (!eff) return;
    // Optimistic: write to restaurant directly
    const previous = restaurant;
    setRestaurant({ ...restaurant, bookingPageActive: newVal });
    const ok = await save.run(async () => {
      try {
        const updated = await api.admin.updateRestaurant({ bookingPageActive: newVal });
        setRestaurant(updated);
      } catch (err) {
        throw new Error(readableError(err, "Die Buchungsseite konnte nicht umgeschaltet werden."));
      }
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
        <AdminHeader title="Buchungsseite" />
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
        </div>
      </div>
    );
  }

  if (error && !restaurant) {
    return (
      <div className="flex-1 flex flex-col">
        <AdminHeader title="Buchungsseite" />
        <div className="flex-1 flex items-center justify-center">
          <p className="text-sm text-[var(--color-error)]" role="alert">{error}</p>
        </div>
      </div>
    );
  }

  const r: RestaurantDraft = eff ?? {};
  const slug = r.slug ?? "";
  const isActive = r.bookingPageActive ?? true;
  // Public URLs live on the restaurant subdomain (see lib/restaurant-url.ts /
  // proxy.ts) or under the restaurant's own name, not on whatever origin the
  // admin happens to be served from.
  // An archived restaurant can only be looked at, but it must not keep its
  // domain from the owner's other restaurants.
  const mayRemoveWhileArchived =
    overview.restaurant?.archived === "read_only" &&
    (canAccount("org.restaurants.create") || canAccount("platform.restaurants.manage"));
  const ownDomain = customDomain?.domain ?? null;
  const bookingUrl =
    ownDomain?.state === "active" && !ownDomain.trouble ? ownNameOrigin(ownDomain.host) : restaurantOrigin(slug);
  const widgetScriptTag = `<script async src="${rootOrigin()}/widget.js"></script>`;
  // The embed keeps the platzeo address: visitors do not see it, and the form
  // on the website outlives a change of the restaurant's domain.
  const embedCode = `<iframe data-platzeo-embed src="${restaurantOrigin(slug)}/embed?id=platzeo-1" width="100%" height="720" style="border:none;width:100%;display:block;" title="Reservierung"></iframe>\n${widgetScriptTag}`;
  const jsEmbedCode = `<div data-platzeo-booking="${slug}"></div>\n${widgetScriptTag}`;
  const primaryInvalid = typeof r.primaryColor === "string" && r.primaryColor !== "" && !isValidHex(r.primaryColor);
  // Pictures as the booking page shows them: uploads of this restaurant or
  // pictures the app ships, never another restaurant's upload (S2LP-1).
  const picture = (value: unknown) => restaurantImagePath(value, r.id ?? "");
  const sidebysideWithoutImage = r.heroStyle === "sidebyside" && !picture(r.heroImageUrl);
  const customFields: IdentifiedCustomField[] = withCustomFieldIds(r.customFields);

  // Every refusal once more next to the save button, which is always in
  // view: the field itself may be further down the tab or on another tab
  // (then with the tab's name).
  const errorsElsewhere = Object.entries(fieldErrors).map(([k, message]) => {
    const tab = tabOf(k);
    const field = FIELD_LABELS[k] ?? k;
    return tab && tab.id !== activeTab ? `${tab.label}, ${field}: ${message}` : `${field}: ${message}`;
  });
  const dirtyTabLabels = TABS.filter((t) => dirtyTabs.has(t.id)).map((t) => t.label);
  const deactivationDirty = "deactivationMessage" in edits;
  const savedAll = save.success === "all";

  /** A menu that is a PDF: online at once, as the pictures are, and its address stands in the field. */
  async function uploadMenu(file: File) {
    try {
      const { restaurant: updated } = await api.admin.uploadImage(file, "menu");
      setRestaurant(updated);
      // What was typed into the field before gives way to it.
      setEdits((e) => {
        const next = { ...e };
        delete next.menuUrl;
        return next;
      });
      setFieldErrors((e) => {
        const next = { ...e };
        delete next.menuUrl;
        return next;
      });
    } catch (err) {
      throw new Error(readableError(err, "Die Speisekarte konnte nicht hochgeladen werden."));
    }
  }

  const upload = (type: "logo" | "hero" | "og") => ({
    onUpload: async (file: File) => {
      try {
        const { url, restaurant: updated } = await api.admin.uploadImage(file, type);
        setRestaurant(updated);
        return url;
      } catch (err) {
        throw new Error(readableError(err, "Das Bild konnte nicht hochgeladen werden."));
      }
    },
    onRemove: async () => {
      try {
        const { restaurant: updated } = await api.admin.removeImage(type);
        setRestaurant(updated);
      } catch (err) {
        throw new Error(readableError(err, "Das Bild konnte nicht entfernt werden."));
      }
    },
  });

  const previewControls = (
    <>
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <span className="text-sm font-medium text-[var(--color-on-surface)]">Vorschau</span>
        {hasEdits && (
          <span className="text-xs text-[var(--color-on-surface-variant)]">
            mit ungespeicherten Änderungen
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
            className="inline-flex items-center gap-1 h-10 pointer-coarse:h-11 lg:pointer-fine:h-7 px-2 rounded-md text-xs font-medium text-[var(--color-primary)] hover:bg-[var(--color-surface-container)] transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Live-Seite öffnen
          </a>
        </div>
      </div>

      {/* Step switcher: every setting in "Formularfelder" and "Inhalte" is
          visible on some step, so the preview can be driven to each one. */}
      {activeTab !== "directory" && (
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
      )}
    </>
  );

  // The same shell as the public page, laid out at the width of the chosen
  // device (see PreviewFrame), so "Desktop" shows the desktop layout.
  const previewPage = activeTab === "directory" ? (
    <PreviewFrame width={previewWidth}>
      <DirectoryPreview draft={r} />
    </PreviewFrame>
  ) : (
    <PreviewFrame width={previewWidth}>
      <BookingPageShell
        // The pictures as the public page shows them: another restaurant's
        // upload stored in the row is no picture here either (S2LP-1).
        restaurant={{ ...r, logoUrl: picture(r.logoUrl), heroImageUrl: picture(r.heroImageUrl) }}
        slug={slug}
        scope={PREVIEW_SCOPE}
        mode="preview"
        formProps={{ previewMode: true, previewStep, previewDoneVariant }}
      >
        <ActivitiesSection slug={slug} privacyUrl={r.privacyUrl} restaurantName={r.name} />
        <EventsList slug={slug} privacyUrl={r.privacyUrl} restaurantName={r.name} />
      </BookingPageShell>
    </PreviewFrame>
  );

  return (
    <div className="flex-1 flex flex-col">
      <AdminHeader title="Buchungsseite" />

      <div className="flex flex-col xl:flex-row flex-1 min-h-0">
        {/* Tab navigation. A column beside the editor only from `xl` up:
            below that the width goes to preview and settings, and status
            and tabs form a row above them. */}
        <aside className="flex flex-wrap items-center gap-x-3 xl:block xl:w-56 px-4 md:px-5 xl:py-6 flex-shrink-0 md:border-b xl:border-b-0 xl:border-r border-[var(--color-surface-container)]">
          <div className="w-full md:w-auto md:px-3 py-3 xl:pt-0 xl:pb-5">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="text-sm text-[var(--color-on-surface)]">
                {isActive ? "Online buchbar" : "Nicht buchbar"}
              </span>
              <Toggle
                checked={isActive}
                disabled={!canEdit || save.pending}
                ariaLabel="Online-Buchung"
                onChange={(next) => {
                  // Switching off stops every online booking: ask first.
                  if (next) setActivation(true);
                  else setConfirmDeactivate(true);
                }}
              />
            </label>
          </div>

          <SectionSelect
            label="Bereich der Buchungsseite"
            className="md:hidden mb-1"
            value={activeTab}
            options={TABS.map(({ id, label }) => ({
              id,
              label: errorTabs.has(id) ? `${label} (enthält Fehler)` : dirtyTabs.has(id) ? `${label} (nicht gespeichert)` : label,
            }))}
            onChange={setActiveTab}
          />
          <nav aria-label="Bereiche der Buchungsseite" className="hidden md:flex flex-wrap xl:flex-col gap-0.5 py-2 xl:py-0">
            {TABS.map(({ id, label }) => {
              const dirty = dirtyTabs.has(id);
              const invalid = errorTabs.has(id);
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  aria-current={activeTab === id ? "page" : undefined}
                  className={cn(
                    "flex items-center gap-2 whitespace-nowrap text-left px-3 py-2.5 xl:py-2 pointer-coarse:min-h-11 rounded-md text-sm transition-colors cursor-pointer",
                    activeTab === id
                      ? "bg-[var(--color-surface-container)] font-medium text-[var(--color-on-surface)]"
                      : "text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)]"
                  )}
                >
                  <span>{label}</span>
                  {(dirty || invalid) && (
                    <>
                      <span
                        aria-hidden="true"
                        className={cn(
                          "w-1.5 h-1.5 rounded-full flex-shrink-0",
                          invalid ? "bg-[var(--color-error)]" : "bg-[var(--color-primary)]"
                        )}
                      />
                      <span className="sr-only">
                        {invalid ? "(enthält Fehler)" : "(ungespeicherte Änderungen)"}
                      </span>
                    </>
                  )}
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Preview + Settings split */}
        <div className="flex-1 flex flex-col lg:flex-row min-h-0 min-w-0">
          {/* Live preview — renders the same layout as the public /[slug] page, inline */}
          {wide && (
            // Stays in view while the settings scroll: the effect of a change
            // is always next to the setting.
            <div className="lg:w-[50%] xl:w-[54%] lg:sticky lg:top-0 lg:self-start lg:max-h-screen bg-[var(--color-surface-container-low)] border-r border-[var(--color-surface-container)] p-6 overflow-y-auto">
              {previewControls}
              {previewPage}
            </div>
          )}

          {/* Content */}
          <main className="flex-1 min-w-0 flex flex-col">
          <div className="flex-1 px-4 sm:px-8 py-6 sm:py-8">

          {!canEdit && (
            <p className="max-w-lg mb-6 text-sm text-[var(--color-on-surface-variant)]">
              Ihre Rolle darf die Buchungsseite ansehen, aber nicht ändern.
            </p>
          )}

          {!isActive && (
            <div className="max-w-lg mb-8">
              <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-1">
                Die Online-Buchung ist ausgeschaltet
              </h3>
              <p className="text-sm text-[var(--color-on-surface-variant)] mb-4">
                Gäste sehen statt des Formulars einen Hinweis mit Ihrer Telefonnummer. Hier können Sie einen eigenen Text dazu schreiben.
              </p>
              <div className="space-y-4">
                <div className="flex flex-col gap-1">
                  <label htmlFor="deactivation-message" className="text-sm font-medium text-[var(--color-on-surface-variant)]">
                    Nachricht bei Deaktivierung
                  </label>
                  <textarea
                    id="deactivation-message"
                    value={r.deactivationMessage ?? ""}
                    onChange={e => setField("deactivationMessage", e.target.value)}
                    rows={3}
                    maxLength={BOOKING_TEXT_LIMITS.deactivationMessage}
                    placeholder="z.B. Wir sind derzeit im Urlaub. Ab dem 01.01. sind wir wieder für Sie da."
                    className="input-underline pointer-coarse:min-h-11 w-full py-2 text-sm pointer-coarse:text-base text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent resize-none"
                  />
                  <FieldError message={fieldErrors.deactivationMessage} />
                </div>
                <Button size="sm" onClick={() => saveAll(["deactivationMessage"])} disabled={!canEdit || save.pending || !deactivationDirty}>
                  {save.success === "deactivationMessage" ? "Gespeichert" : "Nachricht speichern"}
                </Button>
              </div>
            </div>
          )}

          {/* ── Design & Layout ── */}
          {activeTab === "design" && (
            <section className="max-w-lg space-y-6">
              <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] max-md:sr-only mb-4">
                Design & Layout
              </h3>
              <div className="space-y-5">
                <div>
                  <label htmlFor="primary-color-text" className="text-sm font-medium text-[var(--color-on-surface-variant)] block mb-2">
                    Primärfarbe
                  </label>
                  <div className="flex items-center gap-3">
                    <input
                      type="color"
                      aria-label="Primärfarbe wählen"
                      value={isValidHex(r.primaryColor) ? r.primaryColor : "#14422b"}
                      onChange={e => setField("primaryColor", e.target.value)}
                      className="w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md cursor-pointer border-none"
                    />
                    <Input
                      id="primary-color-text"
                      value={r.primaryColor ?? ""}
                      onChange={e => setField("primaryColor", e.target.value.trim())}
                      placeholder="#14422b"
                      className="max-w-[120px]"
                      error={primaryInvalid ? "Bitte als #rrggbb angeben, z. B. #14422b" : undefined}
                    />
                  </div>
                  <p className="text-xs text-[var(--color-on-surface-variant)] mt-2">
                    Texte und Schaltflächen bleiben mit jeder Farbe lesbar: wo es nötig ist, wird die Farbe für Schrift automatisch abgedunkelt oder aufgehellt.
                  </p>
                </div>

                <div>
                  <p className="text-sm font-medium text-[var(--color-on-surface-variant)] mb-2">
                    Logo
                  </p>
                  <FileUpload
                    currentUrl={picture(r.logoUrl)}
                    {...upload("logo")}
                    whole
                    recommendation="Empfohlen: 200 × 200 px"
                  />
                </div>

                <div>
                  <p className="text-sm font-medium text-[var(--color-on-surface-variant)] mb-2">
                    Titelbild
                  </p>
                  <FileUpload
                    currentUrl={picture(r.heroImageUrl)}
                    {...upload("hero")}
                    recommendation="Empfohlen: 1200 × 600 px"
                  />
                </div>

                <Select
                  label="Kopfbereich"
                  value={r.heroStyle ?? "gradient"}
                  onChange={e => setField("heroStyle", e.target.value)}
                  options={[
                    { value: "gradient",   label: "Farbe" },
                    { value: "fullwidth",  label: "Vollbreite" },
                    { value: "compact",    label: "Kompakt" },
                    { value: "sidebyside", label: "Nebeneinander" },
                  ]}
                />
                {sidebysideWithoutImage && (
                  <p className="text-xs text-[var(--color-on-surface-variant)] -mt-3">
                    „Nebeneinander“ braucht ein Bild. Ohne Bild erscheint „Farbe“.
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

                <div>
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
                  <p className="text-xs text-[var(--color-on-surface-variant)] mt-2">
                    Die Schriften liefert Platzeo selbst aus. Ihre Gäste werden dafür mit keinem anderen Anbieter verbunden.
                  </p>
                </div>

                <NumberInput
                  key={discards}
                  label="Eckenradius (px)"
                  value={r.cornerRadius ?? 8}
                  min={0}
                  max={24}
                  required
                  onChange={(n) => setField("cornerRadius", n)}
                  onProblem={setRadiusProblem}
                  error={fieldErrors.cornerRadius}
                />

                <Select
                  label="Schaltflächen"
                  value={r.buttonStyle ?? "filled"}
                  onChange={e => setField("buttonStyle", e.target.value)}
                  options={[
                    { value: "filled",   label: "Ausgefüllt" },
                    { value: "outlined", label: "Umrandet" },
                    { value: "soft",     label: "Sanft" },
                  ]}
                />

                <div className="flex flex-col gap-1">
                  <label htmlFor="custom-css" className="text-sm font-medium text-[var(--color-on-surface-variant)]">
                    Eigenes CSS
                  </label>
                  <p className="text-xs text-[var(--color-on-surface-variant)] mb-1">
                    Fortgeschritten: Der Code wird in <code>.platzeo-booking-page {"{"} … {"}"}</code> eingebettet. Erlaubt sind daher
                    CSS-Deklarationen (z.&nbsp;B. <code>letter-spacing: 0.02em;</code>) oder verschachtelte Regeln
                    (CSS Nesting, z.&nbsp;B. <code>h1 {"{"} text-transform: uppercase; {"}"}</code>). Ganze Selektoren auf oberster Ebene funktionieren nicht.
                    Bilder in <code>url(…)</code> müssen von Platzeo kommen (z.&nbsp;B. Ihr hochgeladenes Titelbild), nicht von anderen Servern.
                  </p>
                  <textarea
                    id="custom-css"
                    value={r.customCss ?? ""}
                    onChange={e => setField("customCss", e.target.value)}
                    rows={4}
                    placeholder="letter-spacing: 0.02em;"
                    spellCheck={false}
                    aria-invalid={fieldErrors.customCss ? true : undefined}
                    className="input-underline w-full py-2 text-xs pointer-coarse:text-base font-mono text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent resize-none"
                  />
                  <FieldError message={fieldErrors.customCss} />
                </div>
              </div>
            </section>
          )}

          {/* ── Content ── */}
          {activeTab === "content" && (
            <section className="max-w-lg space-y-6">
              <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] max-md:sr-only mb-4">
                Inhalte & Texte
              </h3>
              <div className="space-y-5">
                <Input
                  label="Seitentitel"
                  value={r.pageTitle ?? ""}
                  placeholder={r.name}
                  maxLength={BOOKING_TEXT_LIMITS.pageTitle}
                  onChange={e => setField("pageTitle", e.target.value)}
                  error={fieldErrors.pageTitle}
                />

                <TextArea
                  id="welcome-text"
                  label="Willkommenstext"
                  value={r.welcomeText ?? ""}
                  onChange={v => setField("welcomeText", v)}
                  rows={3}
                  maxLength={BOOKING_TEXT_LIMITS.welcomeText}
                  placeholder="Willkommen bei unserem Restaurant..."
                  error={fieldErrors.welcomeText}
                />

                <MenuField
                  value={r.menuUrl ?? ""}
                  onChange={(v) => setField("menuUrl", v)}
                  onUpload={uploadMenu}
                  error={fieldErrors.menuUrl}
                />

                <Input
                  label="Formular-Überschrift"
                  value={r.formHeading ?? ""}
                  placeholder="Tisch reservieren"
                  maxLength={BOOKING_TEXT_LIMITS.formHeading}
                  onChange={e => setField("formHeading", e.target.value)}
                  error={fieldErrors.formHeading}
                />

                <div>
                  <p className="text-sm font-medium text-[var(--color-on-surface-variant)] mb-2">
                    Schritt-Bezeichnungen
                  </p>
                  <div className="space-y-3">
                    <Input
                      label="Schritt 1"
                      value={r.stepLabels?.step1 ?? ""}
                      placeholder="Datum & Uhrzeit"
                      maxLength={BOOKING_TEXT_LIMITS.stepLabel}
                      onChange={e => setField("stepLabels", { ...(r.stepLabels ?? {}), step1: e.target.value })}
                    />
                    <Input
                      label="Schritt 2"
                      value={r.stepLabels?.step2 ?? ""}
                      placeholder="Ihre Daten"
                      maxLength={BOOKING_TEXT_LIMITS.stepLabel}
                      onChange={e => setField("stepLabels", { ...(r.stepLabels ?? {}), step2: e.target.value })}
                    />
                  </div>
                  <FieldError message={fieldErrors.stepLabels} />
                </div>

                <TextArea
                  id="confirmation-msg"
                  label="Bestätigungsnachricht"
                  value={r.confirmationMsg ?? ""}
                  onChange={v => setField("confirmationMsg", v)}
                  rows={3}
                  maxLength={BOOKING_TEXT_LIMITS.confirmationMsg}
                  placeholder="Vielen Dank! Ihre Reservierung wurde bestätigt."
                  error={fieldErrors.confirmationMsg}
                />

                <TextArea
                  id="pending-msg"
                  label="Anfrage-Nachricht"
                  value={r.pendingMsg ?? ""}
                  onChange={v => setField("pendingMsg", v)}
                  rows={3}
                  maxLength={BOOKING_TEXT_LIMITS.pendingMsg}
                  placeholder="Ihre Anfrage wird geprüft. Sie erhalten eine Bestätigung per E-Mail."
                  error={fieldErrors.pendingMsg}
                />

                <TextArea
                  id="footer-text"
                  label="Footer-Text"
                  value={r.footerText ?? ""}
                  onChange={v => setField("footerText", v)}
                  rows={2}
                  maxLength={BOOKING_TEXT_LIMITS.footerText}
                  error={fieldErrors.footerText}
                />

                <div className="space-y-3">
                  <Input
                    label="Impressum-URL"
                    type="url"
                    inputMode="url"
                    value={r.impressumUrl ?? ""}
                    placeholder="https://www.beispiel.de/impressum"
                    onChange={e => setField("impressumUrl", e.target.value.trim())}
                    error={fieldErrors.impressumUrl}
                  />
                  <Input
                    label="Datenschutz-URL"
                    type="url"
                    inputMode="url"
                    value={r.privacyUrl ?? ""}
                    placeholder="https://www.beispiel.de/datenschutz"
                    onChange={e => setField("privacyUrl", e.target.value.trim())}
                    error={fieldErrors.privacyUrl}
                  />
                  <p className="text-xs text-[var(--color-on-surface-variant)]">
                    Die Links erscheinen im Footer der Buchungsseite und des Embeds, der Datenschutz-Link zusätzlich unter den Formularen. Bitte die vollständige Adresse mit <code>https://</code> eintragen.
                  </p>
                  <LegalLinksNote draft={r} />
                  <ImpressumFields draft={r} saved={restaurant} onChange={(impressum) => setField("impressum", impressum)} error={fieldErrors.impressum} />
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
            </section>
          )}

          {/* ── Fields ── */}
          {activeTab === "fields" && (
            <section className="max-w-lg space-y-6">
              <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] max-md:sr-only mb-4">
                Formularfelder
              </h3>
              <div className="space-y-1">
                <ToggleRow
                  label="Telefonnummer anzeigen"
                  checked={r.phoneVisible ?? true}
                  onChange={v => setField("phoneVisible", v)}
                />

                <ToggleRow
                  label="Notizen anzeigen"
                  checked={r.notesVisible ?? true}
                  onChange={v => setField("notesVisible", v)}
                />

                <ToggleRow
                  label="Anlass anzeigen"
                  checked={r.occasionVisible ?? false}
                  onChange={v => setField("occasionVisible", v)}
                />

                {(r.occasionVisible ?? false) && (
                  <div className="py-3 border-t border-[var(--color-surface-container)]">
                    <p className="text-sm font-medium text-[var(--color-on-surface-variant)] mb-2">
                      Anlass-Optionen
                    </p>
                    <OptionList
                      options={r.occasionOptions ?? []}
                      onChange={(next) => setField("occasionOptions", next)}
                      itemLabel="Anlass"
                    />
                    <FieldError message={fieldErrors.occasionOptions} />
                  </div>
                )}

                <ToggleRow
                  label="AGB-Checkbox aktivieren"
                  description="Gäste müssen den AGB zustimmen"
                  checked={r.termsEnabled ?? false}
                  onChange={v => setField("termsEnabled", v)}
                />

                {(r.termsEnabled ?? false) && (
                  <div className="pb-3">
                    <Input
                      label="AGB-URL"
                      type="url"
                      inputMode="url"
                      value={r.termsUrl ?? ""}
                      placeholder="https://www.beispiel.de/agb"
                      onChange={e => setField("termsUrl", e.target.value.trim())}
                      error={fieldErrors.termsUrl}
                    />
                  </div>
                )}

                {restaurant?.newsletterConnected ? (
                  <ToggleRow
                    label="Newsletter-Checkbox aktivieren"
                    checked={r.newsletterEnabled ?? false}
                    onChange={v => setField("newsletterEnabled", v)}
                  />
                ) : (
                  <div className="flex items-center justify-between gap-4 py-3 border-t border-[var(--color-surface-container)]">
                    <p className="text-sm font-medium text-[var(--color-on-surface)]">Newsletter-Checkbox</p>
                    <Link
                      href="/admin/settings/connections"
                      className="inline-flex items-center text-sm font-medium text-[var(--color-primary)] hover:underline pointer-coarse:min-h-11"
                    >
                      Newsletter-Dienst verbinden
                    </Link>
                  </div>
                )}

                {restaurant?.newsletterConnected && (r.newsletterEnabled ?? false) && (
                  <div className="pb-3">
                    <Input
                      label="Newsletter-Label"
                      value={r.newsletterLabel ?? ""}
                      placeholder="Ich möchte den Newsletter erhalten"
                      maxLength={BOOKING_TEXT_LIMITS.newsletterLabel}
                      onChange={e => setField("newsletterLabel", e.target.value)}
                      error={fieldErrors.newsletterLabel}
                    />
                  </div>
                )}

                <div className="pt-3 border-t border-[var(--color-surface-container)] space-y-5">
                  <Select
                    label="Auswahl der Personenzahl"
                    value={r.guestCountStyle ?? "buttons"}
                    onChange={e => setField("guestCountStyle", e.target.value)}
                    options={[
                      { value: "buttons",  label: "Schaltflächen" },
                      { value: "dropdown", label: "Aufklappliste" },
                      { value: "stepper",  label: "Plus und Minus" },
                    ]}
                  />
                  <Select
                    label="Auswahl der Uhrzeit"
                    value={r.timeSlotStyle ?? "buttons"}
                    onChange={e => setField("timeSlotStyle", e.target.value)}
                    options={[
                      { value: "buttons",  label: "Schaltflächen" },
                      { value: "dropdown", label: "Aufklappliste" },
                      { value: "list",     label: "Liste" },
                    ]}
                  />
                </div>

                {/* Custom fields */}
                <div className="pt-4 border-t border-[var(--color-surface-container)]">
                  <p className="text-sm font-medium text-[var(--color-on-surface-variant)] mb-1">
                    Eigene Felder
                  </p>
                  <p className="text-xs text-[var(--color-on-surface-variant)] mb-3">
                    Bis zu {BOOKING_FIELD_LIMITS.customFields} zusätzliche Felder im Buchungsformular (z.&nbsp;B. Firmenname, Allergien).
                    Eine Bezeichnung darf höchstens {BOOKING_FIELD_LIMITS.customFieldLabel} Zeichen lang sein.
                  </p>
                  <CustomFieldsEditor
                    fields={customFields}
                    onChange={(next) => setField("customFields", next)}
                  />
                  <FieldError message={fieldErrors.customFields} />
                </div>
              </div>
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
                  <label htmlFor="booking-link" className="text-sm font-medium text-[var(--color-on-surface-variant)] block mb-2">
                    Direkter Buchungslink
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="booking-link"
                      type="text"
                      readOnly
                      value={bookingUrl}
                      className="input-underline pointer-coarse:min-h-11 flex-1 min-w-0 py-2 text-sm pointer-coarse:text-base text-[var(--color-on-surface)] bg-transparent"
                    />
                    <CopyButton copied={copied === "link"} label="Kopieren" onClick={() => copyToClipboard(bookingUrl, "link")} />
                  </div>
                  <a
                    href="/admin/booking-page/print"
                    target="_blank"
                    rel="noopener"
                    className="mt-2 inline-flex min-h-10 pointer-coarse:min-h-11 items-center gap-1.5 text-sm text-[var(--color-primary)] hover:underline"
                  >
                    <Printer className="w-4 h-4" aria-hidden="true" />
                    Tischaufsteller mit QR-Code drucken
                  </a>
                </div>

                <div>
                  <label htmlFor="embed-code" className="text-sm font-medium text-[var(--color-on-surface-variant)] block mb-2">
                    Embed-Code (iFrame)
                  </label>
                  <p className="text-xs text-[var(--color-on-surface-variant)] leading-relaxed mb-3">
                    Das Script passt die Höhe des iFrames automatisch an den Inhalt an – kein Scrollen im Formular.
                  </p>
                  <textarea
                    id="embed-code"
                    readOnly
                    value={embedCode}
                    rows={5}
                    className="input-underline pointer-coarse:min-h-11 w-full py-2 text-sm text-[var(--color-on-surface)] bg-transparent resize-none [field-sizing:content] font-mono text-xs pointer-coarse:text-base"
                  />
                  <p className="text-xs text-[var(--color-on-surface-variant)] leading-relaxed mt-2">
                    Optionen als URL-Parameter, z.&nbsp;B. <code>/embed?id=platzeo-1&amp;compact=1</code>:
                    {" "}<code>compact=1</code> (ohne Kopfbereich, nur Formular),
                    {" "}<code>theme=dark</code> oder <code>theme=auto</code> (Farbmodus),
                    {" "}<code>lang=en</code> (Sprache),
                    {" "}<code>primary=1a73e8</code> (Primärfarbe),
                    {" "}<code>seamless=1</code> (ohne eigenen Hintergrund, der Ihrer Seite scheint durch).
                    Mit <code>seamless=1</code> richtet sich der Farbmodus nach dem Hintergrund Ihrer Seite, solange
                    das Script mit eingebunden ist. Ohne das Script, bei einem Hintergrundbild oder einem Verlauf von
                    hell nach dunkel geben Sie <code>theme=light</code> oder <code>theme=dark</code> selbst an. Fehlt
                    die Angabe, ist das Formular hell, oder es behält seinen eigenen Hintergrund.
                    Bei mehreren iFrames auf einer Seite jedem eine eigene <code>id</code> geben.
                  </p>
                  <div className="mt-2">
                    <CopyButton copied={copied === "embed"} label="Code kopieren" onClick={() => copyToClipboard(embedCode, "embed")} />
                  </div>
                </div>

                <div>
                  <label htmlFor="js-embed-code" className="text-sm font-medium text-[var(--color-on-surface-variant)] block mb-2">
                    JavaScript Widget
                  </label>
                  <p className="text-xs text-[var(--color-on-surface-variant)] leading-relaxed mb-3">
                    Die kürzeste Variante: Das Script setzt das Buchungsformular an die Stelle des <code>div</code> und
                    passt die Höhe automatisch an. Technisch ist auch das ein iFrame, das CSS Ihrer Website wirkt
                    darin also nicht; Farben, Schrift und eigenes CSS stellen Sie hier unter „Design & Layout“ ein.
                  </p>
                  <textarea
                    id="js-embed-code"
                    readOnly
                    value={jsEmbedCode}
                    rows={3}
                    className="input-underline pointer-coarse:min-h-11 w-full py-2 text-sm text-[var(--color-on-surface)] bg-transparent resize-none [field-sizing:content] font-mono text-xs pointer-coarse:text-base"
                  />
                  <div className="mt-2">
                    <CopyButton copied={copied === "jsEmbed"} label="Code kopieren" onClick={() => copyToClipboard(jsEmbedCode, "jsEmbed")} />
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
                    maxLength={BOOKING_TEXT_LIMITS.ogTitle}
                    onChange={e => setField("ogTitle", e.target.value)}
                    error={fieldErrors.ogTitle}
                  />

                  <TextArea
                    id="og-description"
                    label="Beschreibung beim Teilen"
                    value={r.ogDescription ?? ""}
                    onChange={v => setField("ogDescription", v)}
                    rows={2}
                    maxLength={BOOKING_TEXT_LIMITS.ogDescription}
                    placeholder={r.welcomeText || "Reservieren Sie ganz einfach online einen Tisch."}
                    error={fieldErrors.ogDescription}
                  />

                  <div>
                    <p className="text-sm font-medium text-[var(--color-on-surface-variant)] mb-2">
                      Vorschaubild
                    </p>
                    <FileUpload
                      currentUrl={picture(r.ogImageUrl)}
                      {...upload("og")}
                      recommendation="Empfohlen: 1200 × 630 px"
                    />
                    <p className="text-xs text-[var(--color-on-surface-variant)] mt-1">
                      Ohne eigenes Bild wird das Titelbild verwendet.
                    </p>
                  </div>
                </div>
              </div>
            </section>
          )}

          {activeTab === "directory" && (
            <DirectorySettings
              draft={r}
              saved={restaurant}
              setField={setField}
              errors={fieldErrors}
              canEdit={canEdit}
              readableError={readableError}
            />
          )}

          {activeTab === "domain" && (
            <CustomDomainSettings
              answer={customDomain}
              onChange={setCustomDomain}
              canEdit={canEdit}
              remove={
                canEdit
                  ? api.admin.removeCustomDomain
                  : mayRemoveWhileArchived
                    ? async () => {
                        await api.platform.removeCustomDomain(r.id ?? "");
                        return api.admin.getCustomDomain();
                      }
                    : null
              }
              platzeoHost={restaurantOrigin(slug).replace(/^https?:\/\//, "")}
            />
          )}
          </div>

          {/* Save bar. Stays at the lower edge on every tab, so the button and
              any message are where the eye is, on a phone as on a desktop.
              "Eigene Domain" has nothing for it to save. */}
          {(activeTab !== "domain" || hasEdits) && (
          <div className="sticky bottom-0 z-10 border-t border-[var(--color-surface-container)] bg-[var(--color-surface-container-lowest)] px-4 sm:px-8 py-3">
            {(save.error || errorsElsewhere.length > 0) && (
              <div className="mb-2 text-sm text-[var(--color-error)]" role="alert">
                {save.error && <p>{save.error}</p>}
                {errorsElsewhere.map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </div>
            )}
            <div className="flex items-center gap-3 flex-wrap">
              {!wide && (
                <Button variant="secondary" onClick={() => setPreviewOpen(true)}>
                  <Eye className="w-4 h-4" />
                  Vorschau
                </Button>
              )}
              <Button
                onClick={() => saveAll()}
                disabled={!canEdit || savedAll || save.pending || !hasEdits}
                className={cn("transition-all", savedAll && "bg-[var(--color-status-confirmed)] opacity-100")}
              >
                {savedAll ? (
                  <span className="flex items-center gap-2">
                    <Check className="w-4 h-4" />
                    Gespeichert
                  </span>
                ) : save.pending ? (
                  "Speichern…"
                ) : (
                  "Speichern"
                )}
              </Button>
              {hasEdits && (
                <>
                  <Button variant="ghost" onClick={discardEdits} disabled={save.pending}>
                    Verwerfen
                  </Button>
                  <p className="text-xs text-[var(--color-on-surface-variant)] basis-full sm:basis-auto">
                    Ungespeicherte Änderungen
                    {dirtyTabLabels.length > 0 ? ` in ${dirtyTabLabels.join(", ")}` : ""}
                    {deactivationDirty && dirtyTabLabels.length > 0 ? " und im Hinweis zur Deaktivierung" : ""}
                    {deactivationDirty && dirtyTabLabels.length === 0 ? " im Hinweis zur Deaktivierung" : ""}
                  </p>
                </>
              )}
            </div>
          </div>
          )}
          </main>
        </div>
      </div>

      {/* Preview as a sheet over the settings (phone, portrait tablet). */}
      {!wide && previewOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Vorschau der Buchungsseite"
          className="fixed inset-0 z-50 flex flex-col bg-[var(--color-surface-container-low)]"
        >
          <div className="flex-1 overflow-y-auto p-4 sm:p-6">
            {previewControls}
            {previewPage}
          </div>
          <div className="border-t border-[var(--color-surface-container)] bg-[var(--color-surface-container-lowest)] px-4 py-3">
            <Button variant="secondary" className="w-full" onClick={() => setPreviewOpen(false)}>
              Zurück zu den Einstellungen
            </Button>
          </div>
        </div>
      )}

      {/* Switching the booking page off stops all online bookings. */}
      <Modal open={confirmDeactivate} onClose={() => setConfirmDeactivate(false)} title="Online-Buchung ausschalten?" className="max-w-md">
        <p className="text-sm text-[var(--color-on-surface)] leading-relaxed">
          Gäste können dann nicht mehr online reservieren, weder auf Ihrer Buchungsseite noch im eingebetteten Formular auf Ihrer Website.
          Sie sehen einen Hinweis mit Ihrer Telefonnummer. Bestehende Reservierungen bleiben erhalten.
        </p>
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={() => setConfirmDeactivate(false)}>
            Abbrechen
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              setConfirmDeactivate(false);
              setActivation(false);
            }}
          >
            Ausschalten
          </Button>
        </div>
      </Modal>

      {/* Leaving through a link with unsaved edits. */}
      <Modal open={unsaved.pendingHref !== null} onClose={unsaved.stay} title="Ungespeicherte Änderungen" className="max-w-md">
        <p className="text-sm text-[var(--color-on-surface)] leading-relaxed">
          Sie haben Änderungen
          {dirtyTabLabels.length > 0 ? ` in ${dirtyTabLabels.join(", ")}` : ""}, die noch nicht gespeichert sind.
          Wenn Sie die Seite verlassen, gehen sie verloren.
        </p>
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={unsaved.stay}>
            Auf der Seite bleiben
          </Button>
          <Button variant="destructive" onClick={unsaved.leave}>
            Verwerfen und verlassen
          </Button>
        </div>
      </Modal>
    </div>
  );
}

/* ──────────────────────────────────────────────────────────
   Presentational bits. Module-level so React keeps their DOM
   between renders (defining them inside the page component
   remounted them on every keystroke).
   ────────────────────────────────────────────────────────── */

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="text-xs text-[var(--color-error)] mt-1" role="alert">{message}</p>;
}

/** One link for the booking page and the directory, or a PDF from the owner's computer. */
function MenuField({
  value,
  onChange,
  onUpload,
  error,
}: {
  value: string;
  onChange: (url: string) => void;
  onUpload: (file: File) => Promise<void>;
  error?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function pick(file: File) {
    setUploading(true);
    setProblem(null);
    try {
      await onUpload(file);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : null);
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
      <div className="min-w-48 flex-1">
        <Input
          label="Link zur Speisekarte"
          type="url"
          inputMode="url"
          value={value}
          placeholder="https://www.beispiel.de/speisekarte"
          onChange={(e) => {
            setProblem(null);
            onChange(e.target.value.trim());
          }}
          error={problem ?? error}
        />
      </div>
      <input
        ref={input}
        type="file"
        accept="application/pdf"
        aria-label="Speisekarte als PDF"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void pick(file);
        }}
      />
      <Button type="button" variant="secondary" disabled={uploading} onClick={() => input.current?.click()}>
        {uploading && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
        {uploading ? "Wird hochgeladen…" : "PDF hochladen"}
      </Button>
    </div>
  );
}

function TextArea({
  id,
  label,
  value,
  onChange,
  rows,
  maxLength,
  placeholder,
  error,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  rows: number;
  maxLength?: number;
  placeholder?: string;
  error?: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium text-[var(--color-on-surface-variant)]">
        {label}
      </label>
      <textarea
        id={id}
        value={value}
        onChange={e => onChange(e.target.value)}
        rows={rows}
        maxLength={maxLength}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        className="input-underline pointer-coarse:min-h-11 w-full py-2 text-sm pointer-coarse:text-base text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent resize-none"
      />
      <FieldError message={error} />
    </div>
  );
}

function CopyButton({ copied, label, onClick }: { copied: boolean; label: string; onClick: () => void }) {
  return (
    <Button size="sm" variant="secondary" onClick={onClick} className="h-10 lg:h-8 flex-shrink-0">
      {copied ? (
        <span className="flex items-center gap-1.5">
          <ClipboardCheck className="w-3.5 h-3.5" />
          Kopiert
        </span>
      ) : (
        <span className="flex items-center gap-1.5">
          <Copy className="w-3.5 h-3.5" />
          {label}
        </span>
      )}
    </Button>
  );
}

function Toggle({
  checked,
  onChange,
  disabled,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (val: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  return <Switch checked={checked} onChange={onChange} disabled={disabled} label={ariaLabel ?? ""} />;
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
    <div className="flex items-center justify-between gap-4 py-3 border-t border-[var(--color-surface-container)]">
      <div>
        <p className="text-sm font-medium text-[var(--color-on-surface)]">{label}</p>
        {description && (
          <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">{description}</p>
        )}
      </div>
      <Toggle checked={checked} onChange={onChange} ariaLabel={label} />
    </div>
  );
}

/** Icon button to remove a row. 40 px on touch screens, 32 px from `lg` up. */
function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 lg:pointer-fine:w-8 lg:pointer-fine:h-8 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors cursor-pointer flex-shrink-0"
    >
      <X className="w-4 h-4" />
    </button>
  );
}

/** Editable list of choices (occasions, options of a select field). */
function OptionList({
  options,
  onChange,
  itemLabel,
}: {
  options: string[];
  onChange: (next: string[]) => void;
  itemLabel: string;
}) {
  const full = options.length >= BOOKING_FIELD_LIMITS.options;
  return (
    <div className="space-y-2">
      {options.map((option, idx) => (
        <div key={idx} className="flex items-center gap-2">
          <input
            type="text"
            aria-label={`${itemLabel} ${idx + 1}`}
            value={option}
            maxLength={BOOKING_FIELD_LIMITS.optionLength}
            onChange={e => onChange(options.map((o, i) => (i === idx ? e.target.value : o)))}
            className="input-underline pointer-coarse:min-h-11 flex-1 min-w-0 py-1.5 text-sm pointer-coarse:text-base text-[var(--color-on-surface)] bg-transparent"
          />
          <RemoveButton
            label={`${itemLabel} ${idx + 1} entfernen`}
            onClick={() => onChange(options.filter((_, i) => i !== idx))}
          />
        </div>
      ))}
      {full ? (
        <p className="text-xs text-[var(--color-on-surface-variant)]">
          Mehr als {BOOKING_FIELD_LIMITS.options} Optionen sind nicht möglich.
        </p>
      ) : (
        <button
          type="button"
          onClick={() => onChange([...options, ""])}
          className="flex items-center gap-1.5 min-h-10 pointer-coarse:min-h-11 lg:pointer-fine:min-h-0 text-sm text-[var(--color-primary)] hover:underline cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          Option hinzufügen
        </button>
      )}
    </div>
  );
}

/* ──────────────────────────────────────────────────────────
   Custom-fields editor (admin "customFields"). Up to 3 extra
   form fields, each text or select; select fields carry their
   own option list. Every field has a stable id from the moment
   it is added: answers are matched by it, so two fields may
   share a label and a label may be renamed later.
   ────────────────────────────────────────────────────────── */

function CustomFieldsEditor({
  fields,
  onChange,
}: {
  fields: IdentifiedCustomField[];
  onChange: (next: CustomFieldConfig[]) => void;
}) {
  const update = (id: string, patch: Partial<CustomFieldConfig>) =>
    onChange(fields.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  const remove = (id: string) => onChange(fields.filter((f) => f.id !== id));
  const add = () => {
    if (fields.length >= BOOKING_FIELD_LIMITS.customFields) return;
    onChange([...fields, { id: newCustomFieldId(), label: "", type: "text", required: false }]);
  };

  return (
    <div className="space-y-5">
      {fields.map((field, idx) => (
        <div
          key={field.id}
          // Separated by a line, not boxed: the settings column is one sheet.
          className={cn("space-y-3", idx > 0 && "pt-5 border-t border-[var(--color-surface-container)]")}
        >
          <div className="flex items-center gap-2">
            <input
              type="text"
              aria-label={`Bezeichnung von Feld ${idx + 1}`}
              value={field.label}
              maxLength={BOOKING_FIELD_LIMITS.customFieldLabel}
              placeholder="Feldbezeichnung (z.B. Firmenname)"
              onChange={e => update(field.id, { label: e.target.value })}
              className="input-underline pointer-coarse:min-h-11 flex-1 min-w-0 py-1.5 text-sm pointer-coarse:text-base text-[var(--color-on-surface)] bg-transparent"
            />
            <RemoveButton label={`Feld ${idx + 1} entfernen`} onClick={() => remove(field.id)} />
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <Select
              aria-label={`Art von Feld ${idx + 1}`}
              value={field.type}
              onChange={e => update(field.id, { type: e.target.value })}
              options={[
                { value: "text",   label: "Textfeld" },
                { value: "select", label: "Auswahl" },
              ]}
              className="max-w-[150px]"
            />
            <label className="flex items-center gap-2 min-h-10 pointer-coarse:min-h-11 text-sm text-[var(--color-on-surface)] cursor-pointer">
              <input
                type="checkbox"
                checked={field.required}
                onChange={e => update(field.id, { required: e.target.checked })}
                className="w-4 h-4 accent-[var(--color-primary)]"
              />
              Pflichtfeld
            </label>
          </div>

          {field.type === "select" && (
            <div className="pl-1 space-y-2">
              <p className="text-sm font-medium text-[var(--color-on-surface-variant)]">
                Optionen
              </p>
              <OptionList
                options={field.options ?? []}
                onChange={(next) => update(field.id, { options: next })}
                itemLabel="Option"
              />
            </div>
          )}
        </div>
      ))}

      {fields.length < BOOKING_FIELD_LIMITS.customFields && (
        <button
          type="button"
          onClick={add}
          className="flex items-center gap-1.5 min-h-10 pointer-coarse:min-h-11 lg:pointer-fine:min-h-0 text-sm text-[var(--color-primary)] hover:underline cursor-pointer"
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
            // 40 px high where fingers are used: on small screens and on
            // every touch screen, also a landscape tablet (1180 px). Compact
            // only from `lg` up with a mouse.
            className={cn(
              "inline-flex items-center gap-1 h-10 pointer-coarse:h-11 lg:pointer-fine:h-7 px-3 lg:pointer-fine:px-2 rounded text-xs font-medium transition-colors cursor-pointer",
              active
                ? "bg-[var(--color-surface-container-lowest)] text-[var(--color-on-surface)]"
                : "text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]"
            )}
          >
            {Icon && <Icon className="w-3.5 h-3.5" />}
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
}
