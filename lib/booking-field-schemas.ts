/** The limits of lib/booking-fields.ts as schemas, for what the server takes. */
import { z } from "zod";
import { BOOKING_FIELD_LIMITS, BOOKING_RULE_BOUNDS, CUSTOM_FIELD_ID_RE, usableOptions, type BookingRuleKey } from "@/lib/booking-fields";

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
