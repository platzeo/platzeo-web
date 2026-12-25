"use client";

// "Verzeichnis" of the booking page settings: whether the restaurant is found
// on www.platzeo.de/restaurants, and what stands there (lib/directory). The
// page's own save bar saves it with everything else.

import { useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ExternalLink, Loader2, X } from "lucide-react";
import { EntryRow } from "@/components/directory/entry-row";
import { TimeLinks } from "@/components/directory/time-links";
import { marketingPageClass } from "@/components/marketing/page-shell";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import type { AdminRestaurant } from "@/lib/api-types";
import { todayStr } from "@/lib/dates";
import { CUISINE_KEYS, DIRECTORY_LIMITS, cuisineNames, directoryPictures, missingForDirectory } from "@/lib/directory/cuisines";
import { directoryEntry } from "@/lib/directory/entry";
import { restaurantPath } from "@/lib/directory/search";
import { rootOrigin } from "@/lib/restaurant-url";

const LABEL = "text-sm font-medium text-[var(--color-on-surface-variant)]";
const LINK = "text-[var(--color-primary)] underline underline-offset-2";
const ICON_BUTTON =
  "w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 lg:pointer-fine:w-8 lg:pointer-fine:h-8 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors cursor-pointer disabled:opacity-50";

const CUISINE_CHOICES = CUISINE_KEYS.map((value) => ({ value, label: cuisineNames([value], "de")[0] })).sort((a, b) =>
  a.label.localeCompare(b.label, "de"),
);
const CUISINE_LABELS = ["Küche", "Zweite Küche", "Dritte Küche"];

export function DirectorySettings({
  draft,
  saved,
  setField,
  errors,
  canEdit,
  readableError,
}: {
  /** With the edits that are not saved yet. */
  draft: Partial<AdminRestaurant>;
  saved: Partial<AdminRestaurant> | null;
  setField: (key: string, value: unknown) => void;
  errors: Record<string, string>;
  canEdit: boolean;
  readableError: (err: unknown, fallback: string) => string;
}) {
  const profile = { ...draft, id: draft.id ?? "" };
  const missing = missingForDirectory(profile);
  const cuisines = draft.cuisines ?? [];
  // Shown once saved: what guests see is the stored entry.
  const savedProfile = saved?.id ? { ...saved, id: saved.id } : null;
  const shown =
    savedProfile && saved?.directoryListed && saved.bookingPageActive && missingForDirectory(savedProfile).length === 0
      ? `${rootOrigin()}${restaurantPath(directoryEntry(saved as AdminRow))}`
      : null;

  return (
    <section className="max-w-lg space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)]">
            Im Verzeichnis zeigen
          </h3>
          <p className="mt-1 text-sm text-[var(--color-on-surface-variant)]">
            Gäste finden Sie dann mit Ihren freien Tischen auf{" "}
            <a href={`${rootOrigin()}/restaurants`} target="_blank" rel="noopener noreferrer" className={LINK}>
              platzeo.de/restaurants
            </a>
            .
          </p>
        </div>
        <Switch
          checked={draft.directoryListed ?? false}
          onChange={(next) => setField("directoryListed", next)}
          disabled={!canEdit}
          label="Im Verzeichnis zeigen"
        />
      </div>

      {shown && (
        <a href={shown} target="_blank" rel="noopener noreferrer" className={`inline-flex min-h-10 items-center gap-1.5 text-sm ${LINK}`}>
          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
          Eintrag öffnen
        </a>
      )}

      {missing.length > 0 && (
        <p className="text-sm text-[var(--color-on-surface)]" role="status">
          Dafür fehlt noch:{" "}
          {missing.map((what, i) => (
            <span key={what}>
              {i > 0 && ", "}
              {what === "address" || what === "postcode" || what === "town" ? (
                <Link href="/admin/settings" className={LINK}>
                  {{ address: "die Adresse", postcode: "die Postleitzahl", town: "der Ort" }[what]} im Profil
                </Link>
              ) : what === "cuisine" ? (
                "die Küche"
              ) : (
                "ein Bild"
              )}
            </span>
          ))}
          .
        </p>
      )}
      {draft.directoryListed && saved?.bookingPageActive === false && (
        <p className="text-sm text-[var(--color-on-surface)]" role="status">
          Der Eintrag erscheint, sobald die Online-Buchung eingeschaltet ist.
        </p>
      )}

      <div>
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
          {CUISINE_LABELS.slice(0, Math.min(DIRECTORY_LIMITS.cuisines, cuisines.length + 1)).map((label, i) => (
            <Select
              key={label}
              label={label}
              value={cuisines[i] ?? ""}
              disabled={!canEdit}
              onChange={(e) => setField("cuisines", replaceAt(cuisines, i, e.target.value))}
              options={[
                { value: "", label: i === 0 ? "Bitte wählen" : "Keine" },
                ...CUISINE_CHOICES.filter(({ value }) => value === cuisines[i] || !cuisines.includes(value)),
              ]}
            />
          ))}
        </div>
        <Problem text={errors.cuisines} />
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="directory-text" className={LABEL}>
          Ein Satz über Ihr Restaurant
        </label>
        <textarea
          id="directory-text"
          value={draft.directoryText ?? ""}
          onChange={(e) => setField("directoryText", e.target.value)}
          rows={3}
          maxLength={DIRECTORY_LIMITS.text}
          disabled={!canEdit}
          placeholder={(draft.description ?? "").trim() || "z. B. Hausgemachte Pasta und Weine aus dem Piemont."}
          className="input-underline w-full resize-none [field-sizing:content] min-h-20 bg-transparent py-2 text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] pointer-coarse:min-h-11 pointer-coarse:text-base"
        />
        <Problem text={errors.directoryText} />
      </div>

      <Pictures draft={profile} setField={setField} error={errors.directoryImages} canEdit={canEdit} readableError={readableError} />

      <Input
        label="Link zur Speisekarte"
        type="url"
        inputMode="url"
        value={draft.menuUrl ?? ""}
        placeholder="https://www.beispiel.de/speisekarte"
        disabled={!canEdit}
        onChange={(e) => setField("menuUrl", e.target.value.trim())}
        error={errors.menuUrl}
      />
    </section>
  );
}

function replaceAt(list: readonly string[], at: number, value: string): string[] {
  const next = [...list];
  next[at] = value;
  return next.filter(Boolean);
}

function Pictures({
  draft,
  setField,
  error,
  canEdit,
  readableError,
}: {
  draft: Partial<AdminRestaurant> & { id: string };
  setField: (key: string, value: unknown) => void;
  error?: string;
  canEdit: boolean;
  readableError: (err: unknown, fallback: string) => string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const own = (draft.directoryImages ?? []).length > 0;
  const pictures = directoryPictures(draft);
  const room = DIRECTORY_LIMITS.pictures - (own ? pictures.length : 0);

  async function upload(files: File[]) {
    setUploading(true);
    setProblem(null);
    let next = own ? pictures : [];
    try {
      for (const file of files.slice(0, room)) {
        next = [...next, await api.admin.uploadDirectoryImage(file)];
        setField("directoryImages", next);
      }
      if (files.length > room) setProblem(`Mehr als ${DIRECTORY_LIMITS.pictures} Bilder sind nicht möglich.`);
    } catch (err) {
      setProblem(readableError(err, "Das Bild konnte nicht hochgeladen werden."));
    } finally {
      setUploading(false);
    }
  }

  return (
    <div>
      <p className={`mb-2 ${LABEL}`}>Bilder</p>
      {pictures.length > 0 && (
        <ul className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {pictures.map((url, i) => (
            <li key={url}>
              {/* eslint-disable-next-line @next/next/no-img-element -- an upload, brought to size when it was stored */}
              <img src={url} alt={`Bild ${i + 1}`} className="aspect-[3/2] w-full rounded-md bg-[var(--color-surface-container)] object-cover" />
              {own && (
                <div className="flex justify-between">
                  <button
                    type="button"
                    className={`${ICON_BUTTON} ${i === 0 ? "invisible" : ""}`}
                    disabled={!canEdit}
                    aria-label={`Bild ${i + 1} nach vorn`}
                    title="Nach vorn"
                    onClick={() => setField("directoryImages", pictures.with(i, pictures[i - 1]).with(i - 1, url))}
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    className={ICON_BUTTON}
                    disabled={!canEdit}
                    aria-label={`Bild ${i + 1} entfernen`}
                    title="Entfernen"
                    onClick={() => setField("directoryImages", pictures.filter((other) => other !== url))}
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {!own && pictures.length > 0 && (
        <p className="mb-3 text-xs text-[var(--color-on-surface-variant)]">
          Ohne eigene Bilder wird das Titelbild verwendet.
        </p>
      )}
      <input
        ref={input}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp"
        aria-label="Bilder hochladen"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          if (files.length > 0) void upload(files);
        }}
      />
      {room > 0 && (
        <Button type="button" variant="secondary" disabled={!canEdit || uploading} onClick={() => input.current?.click()}>
          {uploading && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
          {uploading ? "Wird hochgeladen…" : "Bilder hochladen"}
        </Button>
      )}
      <Problem text={problem ?? error} />
    </div>
  );
}

function Problem({ text }: { text?: string | null }) {
  return text ? (
    <p className="mt-1 text-xs text-[var(--color-error)]" role="alert">
      {text}
    </p>
  ) : null;
}

type AdminRow = Parameters<typeof directoryEntry>[0];

/** The entry as guests see it in the list, with the edits that are not saved yet. */
export function DirectoryPreview({ draft }: { draft: Partial<AdminRestaurant> }) {
  const entry = directoryEntry({ ...(draft as AdminRow), cuisines: draft.cuisines ?? [] });
  return (
    // Nothing in the preview leads anywhere, as in the one of the booking page.
    <div className={marketingPageClass.replace("min-h-screen ", "")} inert>
      <div className="p-8">
        <EntryRow entry={entry} href="#" lang="de">
          <TimeLinks
            times={["18:30", "19:00", "19:30", "20:00"]}
            onRequest={draft.confirmationMode === "request"}
            name={entry.name}
            origin=""
            date={todayStr()}
            partySize={2}
            lang="de"
          />
        </EntryRow>
      </div>
    </div>
  );
}
