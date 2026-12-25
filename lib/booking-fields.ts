// Limits and shapes of what a restaurant configures for its booking form and
// what a guest then sends back. The admin schema (restaurantUpdateSchema) and
// the guest schema (bookingReserveApiSchema) both read them from here, so the
// admin can never store something the guest route refuses. A label of 103
// characters used to save fine and then failed every online booking.

import { z } from "zod";

export const BOOKING_FIELD_LIMITS = {
  /** Extra fields a restaurant may add to its form. */
  customFields: 3,
  customFieldLabel: 100,
  customFieldValue: 500,
  /** Choices of a select field, and of the occasion list. */
  options: 20,
  /** One choice. A chosen occasion is sent as `occasion`, hence the same cap. */
  optionLength: 100,
  /** Largest party a booking request may carry. */
  partySize: 200,
} as const;

/** Upper bounds of the booking-page texts. Generous; they keep a pasted
 *  document out of the page and the database. */
export const BOOKING_TEXT_LIMITS = {
  pageTitle: 120,
  welcomeText: 600,
  formHeading: 120,
  stepLabel: 40,
  confirmationMsg: 1000,
  pendingMsg: 1000,
  footerText: 600,
  newsletterLabel: 200,
  deactivationMessage: 1000,
  ogTitle: 120,
  ogDescription: 300,
} as const;

/** Bounds of the booking rules. The columns are smallint: a value above
 *  32767 used to end in a 500 with an empty body. */
export const BOOKING_RULE_BOUNDS = {
  minAdvanceHours: { min: 0, max: 720 },
  maxAdvanceDays: { min: 1, max: 730 },
  slotIntervalMinutes: { min: 5, max: 240 },
  defaultTurnoverMinutes: { min: 15, max: 720 },
  bufferMinutes: { min: 0, max: 240 },
  minPartySize: { min: 1, max: BOOKING_FIELD_LIMITS.partySize },
  maxPartySize: { min: 1, max: BOOKING_FIELD_LIMITS.partySize },
  tableWarningMinutes: { min: 0, max: 240 },
  guestChangeHours: { min: 0, max: 336 },
  waitlistOfferMinutes: { min: 15, max: 1440 },
  noShowWarnAfter: { min: 1, max: 20 },
  autoNoShowMinutes: { min: 5, max: 240 },
  guaranteeFromPartySize: { min: 1, max: BOOKING_FIELD_LIMITS.partySize },
  guaranteeDeadlineHours: { min: 0, max: 336 },
  guaranteePayHours: { min: 1, max: 336 },
} as const;

/** The longest visit staff can enter: a day. */
export const MAX_VISIT_MINUTES = 24 * 60;

export type BookingRuleKey = keyof typeof BOOKING_RULE_BOUNDS;

/** A whole number inside the bounds of a booking rule, with German messages. */
export function boundedRule(key: BookingRuleKey) {
  const { min, max } = BOOKING_RULE_BOUNDS[key];
  const range = `Bitte eine ganze Zahl von ${min} bis ${max} eingeben`;
  return z.number({ message: range }).int(range).min(min, range).max(max, range);
}

const tooLong = (what: string, max: number) => `${what} darf höchstens ${max} Zeichen lang sein`;

/** A text of the booking page: null or at most `max` characters. */
export function boundedText(what: string, max: number) {
  return z.string().max(max, tooLong(what, max)).nullable().optional();
}

// ── Custom fields: configuration (admin) ────────────────────────────

const CUSTOM_FIELD_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

const optionField = z
  .string()
  .max(BOOKING_FIELD_LIMITS.optionLength, tooLong("Eine Option", BOOKING_FIELD_LIMITS.optionLength));

export const optionListSchema = z
  .array(optionField)
  .max(BOOKING_FIELD_LIMITS.options, `Höchstens ${BOOKING_FIELD_LIMITS.options} Optionen`);

export const customFieldConfigSchema = z.object({
  // Stable key of the field. Answers are matched by it, never by the label:
  // two fields may carry the same label, and a label may be renamed.
  id: z.string().regex(CUSTOM_FIELD_ID_RE, "Ungültige Feld-ID").optional(),
  label: z
    .string()
    .trim()
    .min(1, "Jedes eigene Feld braucht eine Bezeichnung")
    .max(
      BOOKING_FIELD_LIMITS.customFieldLabel,
      tooLong("Die Bezeichnung eines eigenen Feldes", BOOKING_FIELD_LIMITS.customFieldLabel),
    ),
  type: z.enum(["text", "select"]),
  required: z.boolean(),
  options: optionListSchema.optional(),
}).refine((f) => f.type !== "select" || usableOptions(f.options).length > 0, {
  message: "Ein Auswahlfeld braucht mindestens eine Option",
});

export const customFieldsConfigSchema = z
  .array(customFieldConfigSchema)
  .max(BOOKING_FIELD_LIMITS.customFields, `Höchstens ${BOOKING_FIELD_LIMITS.customFields} eigene Felder`)
  .refine(
    (fields) => {
      const ids = fields.map((f) => f.id).filter((id): id is string => !!id);
      return new Set(ids).size === ids.length;
    },
    { message: "Zwei eigene Felder haben dieselbe ID" },
  );

export interface CustomFieldConfig {
  id?: string;
  label: string;
  type: string; // "text" | "select"
  required: boolean;
  options?: string[];
}

export type IdentifiedCustomField = CustomFieldConfig & { id: string };

/** Id for a field the admin adds. Random, short, safe in a DOM id. */
export function newCustomFieldId(): string {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  return `cf_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Every configured field with an id. Fields saved before ids existed get one
 * from their position (`legacy-1` …), which is the same on every read as long
 * as the list is not edited; the admin editor stores real ids on its next
 * save. Ids that repeat are replaced the same way.
 */
export function withCustomFieldIds(
  fields: readonly CustomFieldConfig[] | null | undefined,
): IdentifiedCustomField[] {
  const list = fields ?? [];
  const valid = (f: CustomFieldConfig) => typeof f.id === "string" && CUSTOM_FIELD_ID_RE.test(f.id);
  // Stored ids first, so a made-up one can never take the place of a real one.
  const taken = new Set<string>();
  const keeps = list.map((f) => {
    if (!valid(f) || taken.has(f.id as string)) return false;
    taken.add(f.id as string);
    return true;
  });
  return list.map((field, index) => {
    if (keeps[index]) return { ...field, id: field.id as string };
    let n = index + 1;
    while (taken.has(`legacy-${n}`)) n++;
    taken.add(`legacy-${n}`);
    return { ...field, id: `legacy-${n}` };
  });
}

/** Trims, drops empty rows and repeats, and drops what the guest route would
 *  refuse (too long, too many), so a stored bad value cannot fail a booking. */
export function usableOptions(list: readonly unknown[] | null | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list ?? []) {
    const s = typeof raw === "string" ? raw.trim() : "";
    if (!s || s.length > BOOKING_FIELD_LIMITS.optionLength || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (out.length >= BOOKING_FIELD_LIMITS.options) break;
  }
  return out;
}

/**
 * Fields a guest can actually fill in: with a label, and for a select with
 * at least one choice. Form and server both skip the others, so a field that
 * cannot be answered can never be a required one.
 */
export function answerableCustomFields(
  fields: readonly CustomFieldConfig[] | null | undefined,
): IdentifiedCustomField[] {
  return withCustomFieldIds(fields).filter(
    (f) => f.label.trim() !== "" && (f.type !== "select" || usableOptions(f.options).length > 0),
  );
}

// ── Custom fields: answers (guest) ──────────────────────────────────

export const customFieldAnswerSchema = z.object({
  id: z.string().max(64).optional(),
  // Only read for clients that do not send ids yet (older widget builds, the
  // WordPress plugin). Not length-checked against the label limit on purpose:
  // the label is the restaurant's text, not the guest's.
  label: z.string().max(1000).optional(),
  value: z
    .string()
    .max(BOOKING_FIELD_LIMITS.customFieldValue, tooLong("Die Antwort", BOOKING_FIELD_LIMITS.customFieldValue)),
});

export const customFieldAnswersSchema = z
  .array(customFieldAnswerSchema)
  .max(BOOKING_FIELD_LIMITS.customFields);

export interface CustomFieldAnswerInput {
  id?: string;
  label?: string;
  value: string;
}

export interface StoredCustomFieldAnswer {
  /** Absent on reservations made before fields had ids. */
  id?: string;
  /** The label at the time of booking, so mails and lists need no lookup. */
  label: string;
  value: string;
}

export type CustomFieldMatch =
  | { ok: true; answers: StoredCustomFieldAnswer[] }
  | { ok: false; missing: IdentifiedCustomField };

/**
 * Pairs what the guest sent with the configured fields. By id where the
 * client sends one; otherwise by label, taking answers in order so that two
 * fields with the same label each get their own (the second "Firma" used to
 * receive the first one's value). Answers to fields that are not configured
 * are dropped. Reports the first required field without a value.
 */
export function matchCustomFieldAnswers(
  configured: readonly CustomFieldConfig[] | null | undefined,
  submitted: readonly CustomFieldAnswerInput[] | null | undefined,
): CustomFieldMatch {
  const fields = answerableCustomFields(configured);
  const pool = [...(submitted ?? [])];
  const answers: StoredCustomFieldAnswer[] = [];

  for (const field of fields) {
    let at = pool.findIndex((a) => a.id !== undefined && a.id === field.id);
    if (at < 0) at = pool.findIndex((a) => a.id === undefined && a.label === field.label);
    const value = at >= 0 ? pool[at].value.trim() : "";
    if (at >= 0) pool.splice(at, 1);
    if (!value) {
      if (field.required) return { ok: false, missing: field };
      continue;
    }
    answers.push({ id: field.id, label: field.label, value });
  }
  return { ok: true, answers };
}
