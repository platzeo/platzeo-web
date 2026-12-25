/**
 * Text messages to guests: which can go out, to which numbers, under which
 * sender and in which words. Pure, no imports from the server; the settings
 * page uses it too.
 */
import { addDaysStr, dateStrInTz } from "@/lib/dates";
import { VISIT_DAY, type VisitDay } from "@/lib/reminder-time";
import type { GuestMailKind } from "@/lib/events/mail/guest-kinds";

/** What a restaurant switches on, one by one. */
export type SmsSettings = {
  confirmation: boolean;
  reminder: boolean;
  /** Moved or cancelled by the restaurant, for a visit today or tomorrow. */
  changes: boolean;
  /** Empty: made of the restaurant's name. */
  sender: string;
  /** Platzeo's number instead of the name. */
  fromNumber: boolean;
};
export const SMS_OFF: SmsSettings = { confirmation: false, reminder: false, changes: false, sender: "", fromNumber: false };

const SETTING_OF: Partial<Record<GuestMailKind, "confirmation" | "reminder" | "changes">> = {
  "reservation.confirmed": "confirmation",
  "reservation.reminder": "reminder",
  "reservation.changed": "changes",
  "reservation.cancelled": "changes",
};

/** Does this message go out as a text? `date`: the day of the visit. */
export function wantsText(settings: SmsSettings, kind: GuestMailKind, date: string, now: Date): boolean {
  const setting = SETTING_OF[kind];
  if (!setting || !settings[setting]) return false;
  return setting !== "changes" || date <= addDaysStr(dateStrInTz(now), 1);
}

// ── Limits ────────────────────────────────────────────────────────

/** Texts to one number in a day, from all restaurants together. */
export const SMS_PER_NUMBER = 5;

/**
 * Texts of one restaurant in a day. A full house turned twice, two guests to
 * a table and a text for the confirmation and one for the reminder: two per
 * seat. Above it somebody books to cost the restaurant money.
 */
export const dailyCeiling = (seats: number) => Math.max(20, 2 * seats);

// ── Numbers ───────────────────────────────────────────────────────

export type SmsCountry = "DE" | "AT" | "CH";
const CALLING_CODE: Record<SmsCountry, string> = { DE: "49", AT: "43", CH: "41" };
/**
 * The ranges given to mobile networks, after the calling code. Not 0161 and
 * 0164 to 0169 in Germany and not 074 in Switzerland: pagers and ranges
 * nobody has. Landlines take no texts.
 */
const MOBILE: Record<SmsCountry, RegExp> = {
  DE: /^1(?:5\d{9}|6[023]\d{7,8}|7\d{8,9})$/,
  AT: /^6[5-9]\d{8,11}$/,
  CH: /^7[5-9]\d{7}$/,
};

/**
 * A German, Austrian or Swiss mobile number as people type it, in the form
 * the provider takes ("4915112345678"), or null. A number without a calling
 * code is read as one of the restaurant's country.
 */
export function mobileNumber(phone: string | null | undefined, home: string | null | undefined): { number: string; country: SmsCountry } | null {
  const typed = (phone ?? "").trim().replace(/^((?:\+|00)\s*\d{2}\s*)\(0\)/, "$1");
  let digits = typed.replace(/[\s()/.\-\u2013]/g, "");
  if (!/^\+?\d+$/.test(digits)) return null;
  if (digits.startsWith("+")) digits = digits.slice(1);
  else if (digits.startsWith("00")) digits = digits.slice(2);
  else if (digits.startsWith("0")) digits = CALLING_CODE[home === "AT" || home === "CH" ? home : "DE"] + digits.slice(1);
  else return null;
  for (const country of Object.keys(CALLING_CODE) as SmsCountry[]) {
    const code = CALLING_CODE[country];
    // "+49 0151 …": the zero of the national form stays in by mistake.
    const rest = digits.startsWith(code) ? digits.slice(code.length).replace(/^0/, "") : "";
    if (MOBILE[country].test(rest)) return { number: code + rest, country };
  }
  return null;
}

// ── The sender ────────────────────────────────────────────────────

export const SMS_SENDER_MAX = 11;

/** Letters every phone shows: "Löwen" → "Loewen". */
const plain = (text: string) =>
  text
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue")
    .replace(/Ä/g, "Ae").replace(/Ö/g, "Oe").replace(/Ü/g, "Ue")
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[^A-Za-z0-9 ]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** The sender when the restaurant chose none: "Zum Goldenen Löwen" → "ZumGoldenen". */
export function defaultSender(restaurantName: string): string {
  const name = plain(restaurantName);
  const short = (name.length <= SMS_SENDER_MAX ? name : name.replace(/ /g, "")).slice(0, SMS_SENDER_MAX);
  return /[A-Za-z]/.test(short) && short.length >= 3 ? short : "Platzeo";
}

/**
 * The sender as it is stored, or why it cannot be. Its letters have to come
 * from the restaurant's name, in their order: nobody can write under the
 * name of a bank or a parcel service.
 */
export function checkSender(typed: string, restaurantName: string): { sender: string } | { problem: string } {
  const sender = plain(typed);
  if (!sender) return { sender: "" };
  if (sender.length > SMS_SENDER_MAX) return { problem: `Höchstens ${SMS_SENDER_MAX} Zeichen, das sind ${sender.length}.` };
  if (sender.length < 3 || !/[A-Za-z]/.test(sender)) return { problem: "Bitte nehmen Sie mindestens drei Zeichen, davon einen Buchstaben." };
  const name = plain(restaurantName).toLowerCase().replace(/ /g, "");
  let at = 0;
  for (const letter of sender.toLowerCase().replace(/ /g, "")) {
    at = name.indexOf(letter, at) + 1;
    if (at === 0) return { problem: `Bitte kürzen Sie den Namen Ihres Restaurants, zum Beispiel „${defaultSender(restaurantName)}“.` };
  }
  return { sender };
}

// ── The text ──────────────────────────────────────────────────────

/** One message and one credit. A longer text is sent, and paid for, as several. */
export const SMS_LENGTH = 160;

const GSM = new Set(
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà",
);
/** Count twice. */
const GSM_EXTENDED = new Set("^{}\\[~]|€");
const LIKE: Record<string, string> = { "–": "-", "—": "-", "’": "'", "‘": "'", "“": '"', "”": '"', "„": '"', "…": "...", "·": "-" };

/** Only characters of the alphabet that fits 160 into a message; one outside it would halve that. */
export function gsmText(text: string): string {
  return [...text]
    .map((c) => {
      if (GSM.has(c) || GSM_EXTENDED.has(c)) return c;
      if (LIKE[c]) return LIKE[c];
      const base = c.normalize("NFD")[0];
      return GSM.has(base) ? base : /\s/.test(c) ? " " : "";
    })
    .join("");
}

export const gsmLength = (text: string) => [...text].reduce((n, c) => n + (GSM_EXTENDED.has(c) ? 2 : 1), 0);

export type TextFacts = {
  kind: "reservation.confirmed" | "reservation.reminder" | "reservation.changed" | "reservation.cancelled";
  lang: "de" | "en";
  restaurantName: string;
  restaurantPhone: string | null;
  date: string;
  time: string;
  partySize: number;
  day: VisitDay;
  /** The short manage link; none for a cancellation. */
  url: string | null;
};

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}.` : text);

/**
 * The message, never longer than one. What does not fit is left out: the
 * words before the link, the restaurant's name (the sender says it too), the
 * link, and the facts never.
 */
export function guestText(f: TextFacts): string {
  const de = f.lang === "de";
  const [year, month, day] = f.date.split("-").map(Number);
  const weekday = new Intl.DateTimeFormat(de ? "de-DE" : "en-GB", { weekday: "short", timeZone: "UTC" }).format(Date.UTC(year, month - 1, day));
  const when = de
    ? `${weekday}, ${day}.${month}., ${f.time} Uhr`
    : `${weekday} ${day} ${new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" }).format(Date.UTC(year, month - 1, day))}, ${f.time}`;
  const persons = de ? (f.partySize === 1 ? "1 Person" : `${f.partySize} Personen`) : f.partySize === 1 ? "1 guest" : `${f.partySize} guests`;
  const say = {
    "reservation.confirmed": de ? `Ihr Tisch ist reserviert: ${when}, ${persons}.` : `Your table is booked: ${when}, ${persons}.`,
    "reservation.reminder": de
      ? `Bis ${VISIT_DAY.de[f.day]}! Ihr Tisch: ${when}, ${persons}.`
      : `See you ${VISIT_DAY.en[f.day]}! Your table: ${when}, ${persons}.`,
    "reservation.changed": de ? `Ihre Reservierung wurde geändert. Neu: ${when}, ${persons}.` : `Your reservation has changed. Now: ${when}, ${persons}.`,
    "reservation.cancelled": de ? `Ihre Reservierung am ${when} ist storniert.` : `Your reservation on ${when} has been cancelled.`,
  }[f.kind];
  const phone = f.restaurantPhone?.trim();
  const call = phone ? (de ? `Fragen: ${phone}` : `Questions: ${phone}`) : "";
  const link = f.url ? [`${de ? "Ändern oder absagen" : "Change or cancel"}: ${f.url}`, f.url] : call ? [call] : [];
  const name = gsmText(f.restaurantName).trim();
  for (const end of [...link, ""]) {
    for (const start of [`${name}:`, `${clip(name, 20)}:`, ""]) {
      const text = gsmText([start, say, end].filter(Boolean).join(" "));
      if (gsmLength(text) <= SMS_LENGTH) return text;
    }
  }
  return gsmText(say).slice(0, SMS_LENGTH);
}
