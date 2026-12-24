import { cleanOwnText, isOwnTextLang, isOwnTextMail, ownTextProblem } from "@/lib/events/mail/guest-texts/rules";
import type { StoredOwnText } from "@/lib/events/mail/guest-texts/store";

/** One text of the form, or what is wrong with it: `above` and `below` by name. */
export function readOwnText(value: unknown): { text: StoredOwnText } | { errors: Record<string, string> } {
  const v = (value ?? {}) as Record<string, unknown>;
  if (!isOwnTextMail(v.mail) || !isOwnTextLang(v.lang)) return { errors: { mail: "Diese E-Mail gibt es nicht." } };
  const errors: Record<string, string> = {};
  const read = (key: "above" | "below") => {
    if (typeof v[key] !== "string") {
      errors[key] = "Bitte geben Sie einen Text ein.";
      return "";
    }
    const text = cleanOwnText(v[key]);
    const problem = ownTextProblem(text);
    if (problem) errors[key] = problem;
    return text;
  };
  const text: StoredOwnText = { mail: v.mail, lang: v.lang, above: read("above"), below: read("below") };
  return Object.keys(errors).length > 0 ? { errors } : { text };
}
