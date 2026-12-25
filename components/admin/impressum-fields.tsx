"use client";

// "Impressum & Datenschutz" in the booking-page editor (M-015): what is
// missing, the restaurant's own two links, and the facts from which Platzeo
// generates an Impressum page when there is no own link.
// The facts are saved with the page's one "Speichern" as the setting
// `impressum` (lib/legal/impressum.ts).

import { useState } from "react";
import { Input, Select } from "@/components/ui/input";
import { More } from "@/components/ui/more";
import {
  IMPRESSUM_LABELS,
  LEGAL_FORMS,
  hasImprint,
  impressumFromProfile,
  impressumMissing,
  impressumSchema,
  missingSentence,
  readImpressum,
  usableLegalUrl,
  type ImpressumData,
  type ImpressumField,
  type LegalForm,
} from "@/lib/legal/impressum";
import { generatedImpressumUrl, privacyTemplateEnabled } from "@/lib/legal/links";
import { restaurantOrigin } from "@/lib/restaurant-url";

type Draft = {
  slug?: string | null;
  impressumUrl?: string | null;
  privacyUrl?: string | null;
  impressum?: unknown;
  bookingPageActive?: boolean | null;
  address?: string | null;
  city?: string | null;
  phone?: string | null;
  email?: string | null;
};

const LINK = "font-medium text-[var(--color-primary)] hover:underline [overflow-wrap:anywhere]";

const PLACEHOLDERS: Partial<Record<ImpressumField, string>> = {
  legalName: "z. B. Muster Gastro GmbH",
  representative: "z. B. Geschäftsführerin Maria Muster",
  street: "z. B. Hauptstraße 1",
  postalCode: "z. B. 31134",
  city: "z. B. Hildesheim",
  country: "Deutschland",
  phone: "z. B. +49 5121 123456",
  email: "z. B. kontakt@beispiel.de",
  registerCourt: "z. B. Amtsgericht Hildesheim",
  registerNumber: "z. B. HRB 12345",
  vatId: "z. B. DE123456789",
  economicId: "z. B. DE123456789-00001",
  authority: "z. B. Stadt Hildesheim, Ordnungsamt",
};

/** The id of each field, for labels and for links from the first-steps guide. */
export function impressumFieldId(field: ImpressumField): string {
  return `impressum-${field.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
}

/** The facts with what the profile knows; a field emptied by hand stays empty. */
function withProfile(draft: Draft): ImpressumData {
  return {
    ...impressumFromProfile(draft),
    ...(draft.impressum && typeof draft.impressum === "object" ? (draft.impressum as ImpressumData) : {}),
  };
}

/** Where to go on: the id of the first field that is still empty. */
export function firstEmptyLegalField(draft: Draft): string {
  if (usableLegalUrl(draft.impressumUrl)) return "datenschutz-url";
  const missing = impressumMissing(withProfile(draft));
  // Without a legal form the other fields are not there yet.
  if (missing.includes("legalForm")) return impressumFieldId("legalForm");
  return missing.length > 0 ? impressumFieldId(missing[0]) : "datenschutz-url";
}

/** Per field, the first format problem of what is typed now. */
function formatErrors(value: ImpressumData): Partial<Record<ImpressumField, string>> {
  const parsed = impressumSchema.safeParse(value);
  if (parsed.success) return {};
  const out: Partial<Record<ImpressumField, string>> = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path[0] as ImpressumField | undefined;
    if (key && !out[key]) out[key] = issue.message;
  }
  return out;
}

function ImpressumFields({
  draft,
  onChange,
  error,
}: {
  /** The restaurant with the unsaved edits on top. */
  draft: Draft;
  onChange: (value: ImpressumData) => void;
  /** The server's or the page check's message for the setting, if any. */
  error?: string;
}) {
  const value = withProfile(draft);
  const [touched, setTouched] = useState<Set<ImpressumField>>(new Set());
  const problems = formatErrors(value);
  const form = value.legalForm ? LEGAL_FORMS[value.legalForm as LegalForm] : undefined;
  const slug = draft.slug ?? "";

  function set(field: ImpressumField, v: string) {
    onChange({ ...value, [field]: v });
  }

  function setForm(legalForm: string) {
    const chosen = LEGAL_FORMS[legalForm as LegalForm] as (typeof LEGAL_FORMS)[LegalForm] | undefined;
    onChange({
      ...value,
      legalForm: legalForm as LegalForm,
      // A field this form does not have must not stay filled out of sight.
      ...(chosen?.person ? { representative: "" } : {}),
      ...(legalForm === "einzelunternehmen" ? { registerCourt: "", registerNumber: "" } : {}),
    });
  }

  function field(name: ImpressumField, props: { label?: string; placeholder?: string; type?: string; inputMode?: "email" | "tel" | "text"; autoComplete?: string; hint?: string } = {}) {
    const id = impressumFieldId(name);
    const shownError = touched.has(name) || error ? problems[name] : undefined;
    return (
      <div className={["legalName", "representative", "street", "email", "vatId", "economicId", "authority"].includes(name) ? "sm:col-span-2" : undefined}>
        <Input
          id={id}
          label={props.label ?? IMPRESSUM_LABELS[name]}
          type={props.type ?? "text"}
          inputMode={props.inputMode}
          autoComplete={props.autoComplete ?? "off"}
          value={(value[name] as string | undefined) ?? ""}
          placeholder={props.placeholder ?? PLACEHOLDERS[name]}
          onChange={(e) => set(name, e.target.value)}
          onBlur={() => setTouched((t) => new Set(t).add(name))}
          error={shownError}
          aria-invalid={shownError ? true : undefined}
        />
        {props.hint && <p className="mt-1 text-xs text-[var(--color-on-surface-variant)]">{props.hint}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="impressum-fields">
      <div>
        <h4 className="font-display text-sm font-semibold text-[var(--color-on-surface)]">Impressum von Platzeo</h4>
        <p className="mt-1 text-xs text-[var(--color-on-surface-variant)]">
          Ohne eigenen Link steht Ihr Impressum unter{" "}
          <span className="text-[var(--color-on-surface)] [overflow-wrap:anywhere]">{slug}.platzeo.de/impressum</span>. Für die Angaben sind Sie verantwortlich.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Select
            id={impressumFieldId("legalForm")}
            label={IMPRESSUM_LABELS.legalForm}
            value={value.legalForm ?? ""}
            onChange={(e) => setForm(e.target.value)}
            options={[
              { value: "", label: "Bitte wählen" },
              ...(Object.keys(LEGAL_FORMS) as LegalForm[]).map((key) => ({ value: key, label: LEGAL_FORMS[key].label })),
            ]}
            error={error ? problems.legalForm : undefined}
          />
        </div>
        {form && (
          <>
            {field("legalName", {
              label: value.legalForm === "einzelunternehmen" ? "Vor- und Nachname" : form.register ? "Name der Firma, wie im Register" : "Name der Gesellschaft",
              placeholder: value.legalForm === "einzelunternehmen" ? "z. B. Maria Muster" : undefined,
              autoComplete: value.legalForm === "einzelunternehmen" ? "name" : "organization",
            })}
            {!form.person && field("representative")}
            {field("street", { autoComplete: "street-address" })}
            {field("postalCode", { autoComplete: "postal-code" })}
            {field("city", { autoComplete: "address-level2" })}
            {field("phone", { type: "tel", inputMode: "tel", autoComplete: "tel" })}
            {field("email", { type: "email", inputMode: "email", autoComplete: "email" })}
            {form.register && field("registerCourt")}
            {form.register && field("registerNumber")}
            {field("vatId", { hint: "Nur, wenn Sie eine haben." })}
          </>
        )}
      </div>
      {form && (
        <More force={["registerCourt", "registerNumber", "country", "economicId", "authority"].some((f) => problems[f as ImpressumField])}>
          <div className="mt-2 grid grid-cols-1 gap-4 sm:grid-cols-2">
            {field("economicId", { hint: "Statt der Umsatzsteuer-Nummer, wenn Sie nur diese haben." })}
            {field("authority", { hint: "Nur wenn Ihr Betrieb eine Erlaubnis braucht, etwa eine Gaststättenerlaubnis: die Behörde, die sie erteilt hat." })}
            {!form.register && !form.person && field("registerCourt")}
            {!form.register && !form.person && field("registerNumber")}
            {field("country", { autoComplete: "country-name" })}
          </div>
        </More>
      )}

      {error && !Object.keys(problems).length && (
        <p role="alert" className="text-xs text-[var(--color-error)]">{error}</p>
      )}
    </div>
  );
}

/** What is still missing, in one or two sentences. */
function LegalStatus({ draft, saved }: { draft: Draft; saved: Draft | null }) {
  if (usableLegalUrl(draft.impressumUrl)) return null;
  const value = withProfile(draft);
  const missing = impressumMissing(value);
  const stored = !!saved && !usableLegalUrl(saved.impressumUrl) && impressumMissing(readImpressum(saved.impressum)).length === 0;
  return (
    <p className="text-sm text-[var(--color-on-surface)]" data-testid="legal-status">
      {missing.length > 0 ? (
        <>
          {missing.includes("legalForm")
            ? "Ihre Buchungsseite braucht ein Impressum. Tragen Sie den Link zu Ihrem eigenen ein, oder wählen Sie Ihre Rechtsform."
            : `Für das Impressum fehlen noch: ${missingSentence(missing)}.`}
          {draft.bookingPageActive === false && " Ohne Impressum lässt sich die Buchungsseite nicht einschalten."}
        </>
      ) : stored && draft.slug ? (
        <a href={generatedImpressumUrl(draft.slug)} target="_blank" rel="noopener noreferrer" className={LINK}>
          Impressum ansehen
        </a>
      ) : (
        "Die Angaben für das Impressum sind vollständig. Bitte speichern Sie sie."
      )}
    </p>
  );
}

/** What the forms say while there is no own privacy page. */
function PrivacyHint({ draft }: { draft: Draft }) {
  if (usableLegalUrl(draft.privacyUrl)) return null;
  if (!privacyTemplateEnabled() || !hasImprint({ impressum: draft.impressum })) {
    return <>Ohne Link nennen die Formulare Ihr Restaurant als Empfänger der Angaben und verweisen auf die Datenschutzhinweise von Platzeo.</>;
  }
  return (
    <>
      Ohne Link verweisen die Formulare auf die{" "}
      <a href={`${restaurantOrigin(draft.slug ?? "")}/datenschutz`} target="_blank" rel="noopener noreferrer" className={LINK}>
        Datenschutzhinweise
      </a>
      , die Platzeo für Ihr Restaurant erstellt.
    </>
  );
}

/** The section "Impressum & Datenschutz". Nobody goes online without an Impressum, so what is missing comes first. */
export function LegalSettings({
  draft,
  saved,
  setField,
  errors,
}: {
  /** The restaurant with the unsaved edits on top. */
  draft: Draft;
  /** The restaurant as the server last sent it. */
  saved: Draft | null;
  setField: (key: "impressumUrl" | "privacyUrl" | "impressum", value: unknown) => void;
  errors: Record<string, string>;
}) {
  return (
    <section className="max-w-lg space-y-6">
      <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] max-md:sr-only mb-4">Impressum & Datenschutz</h3>
      <LegalStatus draft={draft} saved={saved} />
      <div className="space-y-5">
        <Input
          label="Impressum-URL"
          type="url"
          inputMode="url"
          value={draft.impressumUrl ?? ""}
          placeholder="https://www.beispiel.de/impressum"
          onChange={(e) => setField("impressumUrl", e.target.value.trim())}
          error={errors.impressumUrl}
        />
        <div>
          <Input
            label="Datenschutz-URL"
            type="url"
            inputMode="url"
            value={draft.privacyUrl ?? ""}
            placeholder="https://www.beispiel.de/datenschutz"
            onChange={(e) => setField("privacyUrl", e.target.value.trim())}
            error={errors.privacyUrl}
          />
          <p className="mt-1 text-xs text-[var(--color-on-surface-variant)]">
            <PrivacyHint draft={draft} />
          </p>
        </div>
      </div>
      {/* The own page counts, so there is nothing to fill in. */}
      {!usableLegalUrl(draft.impressumUrl) && (
        <ImpressumFields draft={draft} onChange={(value) => setField("impressum", value)} error={errors.impressum} />
      )}
    </section>
  );
}
