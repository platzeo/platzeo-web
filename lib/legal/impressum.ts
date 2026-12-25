/**
 * The Impressum Platzeo generates for a restaurant that has no page of its
 * own (M-015, owner's decision of 2026-10-12). The restaurant enters the
 * facts in the admin (Buchungsseite, Impressum & Datenschutz); they are stored as
 * one JSON value on the restaurant (`restaurants.impressum`, migration
 * 0072) and shown at <slug>.platzeo.de/impressum.
 *
 * What a complete Impressum needs follows § 5 Abs. 1 DDG for a business
 * that offers a digital service for money (a restaurant's booking page):
 *  - Nr. 1: name and the address where the business is established; for a
 *    company also its legal form and who represents it,
 *  - Nr. 2: a quick electronic way to reach it, the e-mail address
 *    included (we also ask for a phone number: the second direct channel
 *    courts expect next to the e-mail),
 *  - Nr. 3: the supervisory authority, only where the activity needs an
 *    official licence (a Gaststättenerlaubnis can be one, depending on the
 *    state and on whether alcohol is served: optional here),
 *  - Nr. 4: the register and the register number, where registered,
 *  - Nr. 6: the VAT identification number or the business identification
 *    number, where the business has one.
 * Nr. 5 (regulated professions) and Nr. 7 (companies in liquidation) do not
 * fit a restaurant's booking page and are not asked for.
 *
 * Pure: no database, so the admin form, the public page and the go-live
 * check share it.
 */
import { z } from "zod";

/** The legal forms a restaurant business usually has. */
export const LEGAL_FORMS = {
  einzelunternehmen: { label: "Einzelunternehmen", person: true, register: false },
  ek: { label: "Eingetragene Kauffrau / eingetragener Kaufmann (e. K.)", person: true, register: true },
  gbr: { label: "Gesellschaft bürgerlichen Rechts (GbR)", person: false, register: false },
  ohg: { label: "Offene Handelsgesellschaft (OHG)", person: false, register: true },
  kg: { label: "Kommanditgesellschaft (KG)", person: false, register: true },
  gmbh_co_kg: { label: "GmbH & Co. KG", person: false, register: true },
  gmbh: { label: "Gesellschaft mit beschränkter Haftung (GmbH)", person: false, register: true },
  ug: { label: "Unternehmergesellschaft (haftungsbeschränkt)", person: false, register: true },
  ag: { label: "Aktiengesellschaft (AG)", person: false, register: true },
  eg: { label: "Eingetragene Genossenschaft (eG)", person: false, register: true },
  ev: { label: "Eingetragener Verein (e. V.)", person: false, register: true },
  other: { label: "Andere Rechtsform", person: false, register: false },
} as const;

export type LegalForm = keyof typeof LEGAL_FORMS;

const LEGAL_FORM_KEYS = Object.keys(LEGAL_FORMS) as [LegalForm, ...LegalForm[]];

/** The fields in the order the form and the page show them. */
export const IMPRESSUM_FIELDS = [
  "legalName",
  "legalForm",
  "representative",
  "street",
  "postalCode",
  "city",
  "country",
  "phone",
  "email",
  "registerCourt",
  "registerNumber",
  "vatId",
  "economicId",
  "authority",
] as const;

export type ImpressumField = (typeof IMPRESSUM_FIELDS)[number];

/** Labels of the admin form; also used to name what is missing. */
export const IMPRESSUM_LABELS: Record<ImpressumField, string> = {
  legalName: "Name des Inhabers oder der Firma",
  legalForm: "Rechtsform",
  representative: "Vertreten durch",
  street: "Straße und Hausnummer",
  postalCode: "Postleitzahl",
  city: "Ort",
  country: "Land",
  phone: "Telefon",
  email: "E-Mail-Adresse",
  registerCourt: "Registergericht",
  registerNumber: "Registernummer",
  vatId: "Umsatzsteuer-Identifikationsnummer",
  economicId: "Wirtschafts-Identifikationsnummer",
  authority: "Zuständige Aufsichtsbehörde",
};

const text = (label: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, `${label}: höchstens ${max} Zeichen`)
    .optional();

/**
 * What the admin may save. Every field may be empty, so a half-filled form
 * can be saved and finished later; `impressumMissing` says what a complete
 * Impressum still lacks. A field that is filled must have a usable form.
 */
export const impressumSchema = z
  .object({
    legalName: text("Der Name", 200),
    legalForm: z.enum(LEGAL_FORM_KEYS, { message: "Bitte wählen Sie eine Rechtsform aus der Liste." }).or(z.literal("")).optional(),
    representative: text("Vertreten durch", 300),
    street: text("Die Straße", 200),
    postalCode: z
      .string()
      .trim()
      .regex(/^$|^[A-Za-z0-9][A-Za-z0-9 -]{2,9}$/, "Bitte geben Sie eine gültige Postleitzahl an.")
      .optional(),
    city: text("Der Ort", 120),
    country: text("Das Land", 80),
    phone: z
      .string()
      .trim()
      .regex(/^$|^\+?[0-9][0-9 ()/.-]{4,30}$/, "Bitte geben Sie eine Telefonnummer an, z. B. +49 5121 123456.")
      .optional(),
    email: z
      .string()
      .trim()
      .max(254, "Die E-Mail-Adresse ist zu lang.")
      .regex(/^$|^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Bitte geben Sie eine gültige E-Mail-Adresse an.")
      .optional(),
    registerCourt: text("Das Registergericht", 120),
    registerNumber: text("Die Registernummer", 60),
    vatId: z
      .string()
      .trim()
      .regex(/^$|^[A-Za-z]{2} ?[0-9A-Za-z+*. ]{2,14}$/, "Bitte geben Sie die USt-IdNr. so an, wie sie vergeben wurde, z. B. DE123456789.")
      .optional(),
    economicId: z
      .string()
      .trim()
      .regex(/^$|^DE ?[0-9]{9}-[0-9]{5}$/, "Bitte geben Sie die W-IdNr. so an, wie sie vergeben wurde, z. B. DE123456789-00001.")
      .optional(),
    authority: text("Die Aufsichtsbehörde", 300),
  })
  .strict();

export type ImpressumData = z.infer<typeof impressumSchema>;

function filled(value: string | null | undefined): boolean {
  return typeof value === "string" && value.trim() !== "";
}

/**
 * The required fields that are still empty, in form order. An empty list
 * means the Impressum is complete and can be shown. Pure.
 */
export function impressumMissing(data: ImpressumData | null | undefined): ImpressumField[] {
  const d = data ?? {};
  const missing: ImpressumField[] = [];
  const form = filled(d.legalForm) ? LEGAL_FORMS[d.legalForm as LegalForm] : undefined;
  if (!filled(d.legalName)) missing.push("legalName");
  if (!form) missing.push("legalForm");
  // A company names who represents it; a sole trader is that person.
  if (form && !form.person && !filled(d.representative)) missing.push("representative");
  if (!filled(d.street)) missing.push("street");
  if (!filled(d.postalCode)) missing.push("postalCode");
  if (!filled(d.city)) missing.push("city");
  if (!filled(d.phone)) missing.push("phone");
  if (!filled(d.email)) missing.push("email");
  // Register: required for the forms that must be registered, and as a
  // pair once one half is given.
  const registerNeeded = !!form?.register || filled(d.registerCourt) || filled(d.registerNumber);
  if (registerNeeded && !filled(d.registerCourt)) missing.push("registerCourt");
  if (registerNeeded && !filled(d.registerNumber)) missing.push("registerNumber");
  return missing;
}

/** All required facts are there. Pure. */
export function impressumComplete(data: ImpressumData | null | undefined): boolean {
  return !!data && impressumMissing(data).length === 0;
}

/** The restaurant's own Impressum link, when it is a usable web address. */
export function usableLegalUrl(value: string | null | undefined): string | null {
  return typeof value === "string" && /^https?:\/\/\S+$/i.test(value.trim()) ? value.trim() : null;
}

/**
 * Whether the restaurant has an Impressum guests can open: its own link, or
 * a complete generated one. Going live needs this (owner's decision of
 * 2026-10-12). Pure.
 */
export function hasImprint(r: { impressumUrl?: string | null; impressum?: unknown }): boolean {
  return !!usableLegalUrl(r.impressumUrl) || impressumComplete(readImpressum(r.impressum));
}

/**
 * The stored JSON as Impressum data, or null when there is none or it does
 * not have the expected shape (it is never trusted blindly on a public page).
 */
export function readImpressum(value: unknown): ImpressumData | null {
  if (!value || typeof value !== "object") return null;
  const parsed = impressumSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * A stored value without empty strings, or null when nothing is left, so
 * an emptied form clears the column. Pure.
 */
export function compactImpressum(data: ImpressumData | null | undefined): ImpressumData | null {
  if (!data) return null;
  const out: Record<string, string> = {};
  for (const key of IMPRESSUM_FIELDS) {
    const v = data[key];
    if (typeof v === "string" && v.trim() !== "") out[key] = v.trim();
  }
  return Object.keys(out).length > 0 ? (out as ImpressumData) : null;
}

type Profile = { address?: string | null; city?: string | null; phone?: string | null; email?: string | null };

/** What the profile says about the Impressum's fields. The postcode stands with the address or with the town. */
export function impressumFromProfile(profile: Profile): ImpressumData {
  const address = (profile.address ?? "").trim();
  const [, street, codeInAddress, townInAddress] = /^(.+?)[,\s]+(\d{5})(?:\s+(.+))?$/.exec(address) ?? [];
  const [, codeInCity, city = ""] = /^(?:(\d{5})\s+)?(.*)$/.exec((profile.city ?? "").trim()) ?? [];
  return {
    street: (street ?? address).replace(/,\s*$/, ""),
    postalCode: codeInAddress ?? codeInCity ?? "",
    city: townInAddress ?? city,
    phone: (profile.phone ?? "").trim(),
    email: (profile.email ?? "").trim(),
  };
}

/** The other way round: values for the fields of the profile that are still empty. */
export function profileFromImpressum(data: ImpressumData, profile: Profile): Profile {
  const { street, postalCode, city, phone, email } = compactImpressum(data) ?? {};
  const out: Profile = {};
  if (street && !filled(profile.address)) {
    out.address = postalCode && city ? `${street}, ${postalCode} ${city}` : street;
  }
  if (city && !filled(profile.city)) out.city = city;
  if (phone && !filled(profile.phone)) out.phone = phone;
  if (email && !filled(profile.email)) out.email = email;
  return out;
}

/** "Name, Rechtsform und Telefon" for a sentence about what is missing. */
export function missingSentence(fields: ImpressumField[]): string {
  const names = fields.map((f) => IMPRESSUM_LABELS[f]);
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} und ${names[names.length - 1]}`;
}
