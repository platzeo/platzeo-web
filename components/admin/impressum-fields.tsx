"use client";

// The restaurant's Impressum in the booking-page editor (M-015): its own
// link and privacy link stay where they were; below them the facts from
// which Platzeo generates an Impressum page when there is no own link.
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

export function ImpressumFields({
  draft,
  saved,
  onChange,
  error,
}: {
  /** The restaurant with the unsaved edits on top. */
  draft: Draft;
  /** The restaurant as the server last sent it. */
  saved: Draft | null;
  onChange: (value: ImpressumData) => void;
  /** The server's or the page check's message for the setting, if any. */
  error?: string;
}) {
  // The profile fills what was never typed here; a field emptied by hand stays empty.
  const value: ImpressumData = {
    ...impressumFromProfile(draft),
    ...(draft.impressum && typeof draft.impressum === "object" ? (draft.impressum as ImpressumData) : {}),
  };
  const [touched, setTouched] = useState<Set<ImpressumField>>(new Set());
  const problems = formatErrors(value);
  const ownLink = usableLegalUrl(draft.impressumUrl);
  const missing = impressumMissing(value);
  const form = value.legalForm ? LEGAL_FORMS[value.legalForm as LegalForm] : undefined;
  const slug = draft.slug ?? "";
  const savedComplete = !!saved && impressumMissing(readImpressum(saved.impressum)).length === 0;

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
        <h4 className="text-sm font-medium text-[var(--color-on-surface)]">Impressum von Platzeo</h4>
        <p className="mt-1 text-xs text-[var(--color-on-surface-variant)]">
          {ownLink
            ? "Ihr eigener Impressum-Link geht vor. Die Angaben hier werden erst gezeigt, wenn Sie den Link entfernen."
            : (
              <>
                Ohne eigenen Link erstellt Platzeo aus diesen Angaben Ihr Impressum unter{" "}
                <span className="text-[var(--color-on-surface)] [overflow-wrap:anywhere]">{slug}.platzeo.de/impressum</span>{" "}
                und verlinkt es auf der Buchungsseite und im Embed. Für die Angaben sind Sie als Betreiber verantwortlich.
              </>
            )}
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

      <p className="text-sm text-[var(--color-on-surface)]" data-testid="impressum-status">
        {!form ? null : missing.length > 0 ? (
          <>Für ein vollständiges Impressum fehlen noch: {missingSentence(missing)}.</>
        ) : savedComplete ? (
          <>
            Die Angaben sind vollständig.{" "}
            {!ownLink && slug && (
              <a href={generatedImpressumUrl(slug)} target="_blank" rel="noopener noreferrer" className={LINK}>
                Impressum ansehen
              </a>
            )}
          </>
        ) : (
          "Die Angaben sind vollständig. Bitte speichern Sie sie."
        )}
      </p>
    </div>
  );
}

/**
 * The sentence under the two links while something is missing: who is
 * responsible, and what the forms show in the meantime. True for every
 * combination of own links, generated Impressum and privacy template.
 */
export function LegalLinksNote({ draft }: { draft: Draft }) {
  const imprint = hasImprint(draft);
  const ownPrivacy = !!usableLegalUrl(draft.privacyUrl);
  const generatedPrivacy = !ownPrivacy && privacyTemplateEnabled() && hasImprint({ impressum: draft.impressum });
  if (imprint && ownPrivacy) return null;
  const slug = draft.slug ?? "";
  return (
    <p className="text-sm text-[var(--color-on-surface)]" data-testid="legal-links-note">
      {!imprint && !ownPrivacy
        ? "Ein Impressum und eine Datenschutzerklärung fehlen noch."
        : !imprint
          ? "Ein Impressum fehlt noch."
          : "Die Datenschutzerklärung ist noch nicht verlinkt."}{" "}
      Die Buchungsseite ist Ihr Angebot: Für beides sind Sie als Betreiber verantwortlich.
      {!imprint && " Ohne Impressum lässt sich die Buchungsseite nicht einschalten."}
      {!ownPrivacy &&
        (generatedPrivacy ? (
          <>
            {" "}Solange der Datenschutz-Link fehlt, verweisen die Formulare auf die Datenschutzhinweise, die Platzeo für Ihr Restaurant erstellt:{" "}
            <a href={`${restaurantOrigin(slug)}/datenschutz`} target="_blank" rel="noopener noreferrer" className={LINK}>
              ansehen
            </a>
            .
          </>
        ) : (
          " Solange der Datenschutz-Link fehlt, nennen die Formulare Ihr Restaurant als Empfänger der Angaben und verweisen auf die Datenschutzhinweise von Platzeo."
        ))}
    </p>
  );
}
