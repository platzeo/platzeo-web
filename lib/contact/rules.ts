/** The contact form of the public site (/support#kontakt): its fields and their limits. */
import { z } from "zod";

export const CONTACT_LIMITS = { name: 120, email: 255, message: 4000 } as const;

/** What a link to the form may be about; it becomes the subject of the mail. */
export const CONTACT_TOPICS = {
  frage: "Frage",
  gruendungspartner: "Gründungspartner",
} as const;
export type ContactTopic = keyof typeof CONTACT_TOPICS;

export function contactTopic(value: unknown): ContactTopic {
  return typeof value === "string" && Object.hasOwn(CONTACT_TOPICS, value) ? (value as ContactTopic) : "frage";
}

/** The address of the form for one topic. */
export const contactHref = (topic: ContactTopic) => `/support?thema=${topic}#kontakt`;

// One line: a name is part of the subject.
const oneLine = /^[^\u0000-\u001f\u007f]*$/;

export const contactSchema = z.object({
  topic: z.unknown().transform(contactTopic),
  name: z
    .string()
    .trim()
    .min(1, "Bitte geben Sie Ihren Namen ein.")
    .max(CONTACT_LIMITS.name, "Der Name ist zu lang.")
    .regex(oneLine, "Bitte geben Sie Ihren Namen in einer Zeile ein."),
  email: z
    .string()
    .trim()
    .max(CONTACT_LIMITS.email, "Die E-Mail-Adresse ist zu lang.")
    .pipe(z.email("Bitte geben Sie eine gültige E-Mail-Adresse ein.")),
  message: z
    .string()
    .trim()
    .min(1, "Bitte schreiben Sie uns, worum es geht.")
    .max(CONTACT_LIMITS.message, "Die Nachricht ist zu lang."),
});
