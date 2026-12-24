/**
 * The restaurant's own words in the mails to guests: which mails take them,
 * the placeholders, what is checked when they are saved, and how they are
 * put into a mail.
 *
 * Plain text only. The facts of a mail (date, time, guests, links) are not
 * part of it, so no text can break them.
 *
 * No imports from the server: the settings page uses this file.
 */

export const OWN_TEXT_MAILS = {
  confirmation: "Bestätigung",
  reminder: "Erinnerung",
  cancellation: "Stornierung",
  review: "Nach dem Besuch",
} as const;
export type OwnTextMail = keyof typeof OWN_TEXT_MAILS;
export const isOwnTextMail = (value: unknown): value is OwnTextMail =>
  typeof value === "string" && Object.hasOwn(OWN_TEXT_MAILS, value);

export const OWN_TEXT_LANGS = { de: "Deutsch", en: "Englisch" } as const;
export type OwnTextLang = keyof typeof OWN_TEXT_LANGS;
export const isOwnTextLang = (value: unknown): value is OwnTextLang => value === "de" || value === "en";

export type OwnTexts = { above: string; below: string };

/** Per text. */
export const OWN_TEXT_MAX = 1000;

export type OwnTextFacts = { name: string; date: string; time: string; guests: number };

/** What the buttons put in, by language. Either spelling works in either text. */
export const PLACEHOLDERS: Record<OwnTextLang, { fact: keyof OwnTextFacts; token: string; label: string }[]> = {
  de: [
    { fact: "name", token: "{Name}", label: "Name" },
    { fact: "date", token: "{Datum}", label: "Datum" },
    { fact: "time", token: "{Uhrzeit}", label: "Uhrzeit" },
    { fact: "guests", token: "{Personen}", label: "Personenzahl" },
  ],
  en: [
    { fact: "name", token: "{name}", label: "Name" },
    { fact: "date", token: "{date}", label: "Datum" },
    { fact: "time", token: "{time}", label: "Uhrzeit" },
    { fact: "guests", token: "{guests}", label: "Personenzahl" },
  ],
};

const FACT_BY_TOKEN = new Map(
  Object.values(PLACEHOLDERS)
    .flat()
    .map((p) => [p.token.toLowerCase(), p.fact]),
);
const factOf = (token: string) => FACT_BY_TOKEN.get(`{${token.slice(1, -1).trim()}}`.toLowerCase());

const IN_BRACES = /\{[^{}]*\}/g;
/** An address, without the full stop of the sentence it ends. */
const LINK = /https:\/\/[^\s<>"{}\\]*[^\s<>"{}\\.,;:!?)\]'“”]/gi;

/** One line ending, no control characters, nothing around it. */
export const cleanOwnText = (text: string) =>
  text
    .replace(/\r\n?/g, "\n")
     
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u2028\u2029]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** Why a text cannot be saved, or null. */
export function ownTextProblem(text: string): string | null {
  if (text.length > OWN_TEXT_MAX) return `Höchstens ${OWN_TEXT_MAX} Zeichen, das sind ${text.length}.`;
  const unknown = (text.match(IN_BRACES) ?? []).find((token) => !factOf(token));
  if (unknown) return `${unknown} ist kein Platzhalter. Bitte nehmen Sie die Schaltflächen über dem Feld.`;
  if (/[{}]/.test(text.replace(IN_BRACES, ""))) return "Eine geschweifte Klammer steht allein. Bitte löschen oder ergänzen Sie sie.";
  // Every other scheme too: javascript://, ftp://.
  const scheme = [...text.matchAll(/([a-z][a-z0-9+.-]*):\/\//gi)].find((m) => m[1].toLowerCase() !== "https");
  if (scheme) return `Links bitte mit https:// beginnen, nicht mit ${scheme[1]}://.`;
  // Left-to-right and right-to-left marks show an address as another one.
  if (/\p{Bidi_Control}/u.test(text)) {
    return "Der Text enthält unsichtbare Zeichen, die die Schreibrichtung ändern. Bitte tippen Sie ihn neu, statt ihn einzufügen.";
  }
  // https://sparkasse.de@example.com leads to example.com.
  const disguised = [...text.matchAll(/https:[/\\]{2}[^\s/?#]*/gi)].find(([start]) => /[@\\]/.test(start.slice(8)));
  if (disguised) return `Der Link ${disguised[0]} enthält Zugangsdaten. Bitte schreiben Sie nur die Adresse der Seite.`;
  return null;
}

/**
 * The text cut into what is said and what is a link. Links are found before
 * the placeholders are filled in, so nothing a guest typed as their name
 * becomes one.
 */
export function ownTextParts(text: string, facts: OwnTextFacts): { text: string; link: boolean }[] {
  const fill = (piece: string) =>
    piece.replace(IN_BRACES, (token) => {
      const fact = factOf(token);
      return fact ? String(facts[fact]) : token;
    });
  const parts: { text: string; link: boolean }[] = [];
  let at = 0;
  for (const match of text.matchAll(LINK)) {
    if (match.index > at) parts.push({ text: fill(text.slice(at, match.index)), link: false });
    parts.push({ text: match[0], link: true });
    at = match.index + match[0].length;
  }
  if (at < text.length) parts.push({ text: fill(text.slice(at)), link: false });
  return parts;
}
