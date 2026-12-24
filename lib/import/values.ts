/**
 * Reading what people and programs write into a cell: dates, times, phone
 * numbers, names, yes and no, the state of a reservation. Pure.
 */
import { dateStrInTz, isDateStr, timeStrInTz } from "@/lib/dates";
import { phoneDigits } from "@/lib/search";

// ── Dates and times ───────────────────────────────────────────────

/** How "03/04/2026" is meant. A column is one or the other, never both. */
export type SlashOrder = "dmy" | "mdy";

/**
 * What the values of a column say about it: a number above 12 can only be
 * the day. `open`: a value that means two different days, when none decides.
 */
export function slashOrder(values: Iterable<string>): { order: SlashOrder | null; open: string | null } {
  let monthFirst = false;
  let open: string | null = null;
  for (const value of values) {
    const m = /^\D*(\d{1,2})[/-](\d{1,2})[/-](?:\d{4}|\d{2})(?!\d)/.exec(value);
    if (!m) continue;
    if (Number(m[1]) > 12) return { order: "dmy", open: null };
    if (Number(m[2]) > 12) monthFirst = true;
    else if (Number(m[1]) !== Number(m[2])) open ??= /\d{1,2}[/-]\d{1,2}[/-]\d+/.exec(value)![0];
  }
  return monthFirst ? { order: "mdy", open: null } : { order: null, open };
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, fev: 2, mar: 3, mae: 3, mrz: 3, apr: 4, avr: 4, mai: 5, may: 5, jun: 6, juin: 6,
  jul: 7, juil: 7, aug: 8, aou: 8, sep: 9, okt: 10, oct: 10, nov: 11, dez: 12, dec: 12,
};

function monthOf(word: string): number | null {
  const w = word.toLowerCase().replace(/ä/g, "ae").normalize("NFD").replace(/[^a-z]/g, "");
  return MONTHS[w.slice(0, 4)] ?? MONTHS[w.slice(0, 3)] ?? null;
}

const pad = (n: number) => String(n).padStart(2, "0");

function day(y: string, m: number, d: string): string | null {
  const year = y.length === 2 ? `20${y}` : y;
  const value = `${year}-${pad(m)}-${pad(Number(d))}`;
  return isDateStr(value) ? value : null;
}

export type DateAndTime = { date: string; time: string | null };

/** "24.12.2026", "Do., 24.12.26 19:30", "2026-12-24T18:30:00Z", "24. Dezember 2026", "Dec 24, 2026". */
export function parseDate(text: string, order: SlashOrder = "dmy"): DateAndTime | null {
  const value = text.trim();
  // An instant with its zone is a moment, shown on the restaurant's clock.
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) {
    const at = new Date(value.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
    return Number.isNaN(at.getTime()) ? null : { date: dateStrInTz(at), time: timeStrInTz(at) };
  }
  let m: RegExpExecArray | null;
  let date: string | null = null;
  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/.exec(value))) date = day(m[1], Number(m[2]), m[3]);
  else if ((m = /^(?:\p{L}+[.,]*\s*)?(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4}|\d{2})(?!\d)/u.exec(value))) date = day(m[3], Number(m[2]), m[1]);
  else if ((m = /^(?:\p{L}+[.,]*\s*)?(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})(?!\d)/u.exec(value))) {
    date = order === "dmy" ? day(m[3], Number(m[2]), m[1]) : day(m[3], Number(m[1]), m[2]);
  } else if ((m = /^(?:\p{L}+[.,]*\s+)?(\d{1,2})\.?[\s-]*(\p{L}{3,})\.?,?[\s-]*(\d{4})(?!\d)/u.exec(value))) {
    date = day(m[3], monthOf(m[2]) ?? 0, m[1]);
  } else if ((m = /^(?:\p{L}+[.,]*\s+)?(\p{L}{3,})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(?!\d)/u.exec(value))) {
    date = day(m[3], monthOf(m[1]) ?? 0, m[2]);
  }
  if (!m || !date) return null;
  const rest = value.slice(m[0].length).replace(/^[\s,T-]*(?:um\s+)?/i, "");
  return { date, time: rest ? parseTime(rest) : null };
}

/** "19:30", "19.30 Uhr", "7:30 PM", "19 Uhr", "19:00 - 21:00" (the start). */
export function parseTime(text: string): string | null {
  const value = text.trim().toLowerCase();
  const m =
    /^(\d{1,2})(?:[:.h](\d{2}))?(?::\d{2}(?:\.\d+)?)?\s*(a\.?m\.?|p\.?m\.?|uhr|h)?(?=$|[\s\-–(])/.exec(value) ??
    /^(\d{2})(\d{2})$/.exec(value);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2] ?? 0);
  const half = m[3]?.[0];
  if (half === "a" || half === "p") {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half === "p" ? 12 : 0);
  }
  return hour < 24 && minute < 60 ? `${pad(hour)}:${pad(minute)}` : null;
}

// ── Phone numbers ─────────────────────────────────────────────────

const NOTHING = /^(?:-+|–|n\/?a|keine?|unbekannt|none|null|0+|\?+)$/i;
export const isNothing = (text: string) => text.trim() === "" || NOTHING.test(text.trim());

/**
 * The number as it is stored: as written, with what spreadsheets take away
 * put back (the plus of 49…, the zero of a German number). null: no number
 * can be made of it.
 *
 * `wasNumber`: the cell held a number and not text, so a zero in front is
 * certainly gone. Digits in a text may be a local number without its area
 * code; there only mobile numbers are recognised.
 */
export function cleanPhone(text: string, wasNumber = false): string | null {
  let value = text.trim().replace(/^tel(?:efon)?\.?:?\s*/i, "");
  // 4,91761E+11: the digits are gone.
  if (/^\d(?:[.,]\d+)?e\+?\d+$/i.test(value)) return null;
  value = value.replace(/^(\+|00)\s*(\d{1,3})\s*\(0\)\s*/, "$1$2 ");
  const digits = value.replace(/\D/g, "");
  if (/^\d+$/.test(value)) {
    if (/^491[5-7]\d{8,9}$/.test(value)) value = `+${value}`;
    else if (/^1[5-7]\d{8,9}$/.test(value)) value = `0${value}`;
    // With the area code a number has 8 to 11 digits. 49 in front is the
    // country when the rest is still one, else an area code (04921 Emden).
    else if (wasNumber && /^49[2-9]\d{8,10}$/.test(value)) value = `+${value}`;
    else if (wasNumber && /^[2-9]\d{7,10}$/.test(value)) value = `0${value}`;
  }
  return digits.length >= 5 && digits.length <= 20 && value.length <= 50 && !/\p{L}{3,}/u.test(value) ? value : null;
}

/** The same key for every notation of one number; "" for no number. */
export function phoneKey(phone: string | null | undefined): string {
  if (!phone) return "";
  const digits = phoneDigits(phone.replace(/^(\s*(?:\+|00)\s*\d{1,3}\s*)\(0\)/, "$1"));
  return digits.length >= 5 ? digits : "";
}

// ── Names ─────────────────────────────────────────────────────────

const SALUTATION = /^(?:herrn?|frau|fr\.|hr\.|mr\.?|mrs\.?|ms\.?|mme|familie|fam\.)\s+/i;
/** Belongs to the last name: "Ludwig van Beethoven". */
const PARTICLE = /^(?:von|vom|van|zu|zur|zum|de|del|della|der|den|di|da|dos|du|le|la|el|al|ten|ter|bin|ben|abu|freiherr|graf|st\.)$/i;

export type PersonName = { firstName: string; lastName: string };

/** "Anna Schmidt", "Schmidt, Anna" or "Herr Schmidt" in one column. */
export function splitName(text: string): PersonName {
  const value = text.trim().replace(/\s+/g, " ").replace(SALUTATION, "");
  const comma = /^([^,]+),\s*([^,]+)$/.exec(value);
  if (comma) return { firstName: comma[2].trim(), lastName: comma[1].trim() };
  const words = value.split(" ");
  if (words.length === 1) return { firstName: value, lastName: "" };
  let at = words.length - 1;
  while (at > 1 && PARTICLE.test(words[at - 1])) at--;
  return { firstName: words.slice(0, at).join(" "), lastName: words.slice(at).join(" ") };
}

export const foldName = (name: string) =>
  name
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[^\p{L}\p{N}]/gu, "");

/** Can both be the same person? A missing part or an initial does not speak against it. */
export function namesAgree(a: PersonName, b: PersonName): boolean {
  const part = (x: string, y: string) => {
    const [p, q] = [foldName(x), foldName(y)];
    return !p || !q || p === q || (p.length === 1 && q.startsWith(p)) || (q.length === 1 && p.startsWith(q));
  };
  // One word stands in the first name whatever it is ("Schmidt").
  if (!foldName(a.lastName) || !foldName(b.lastName)) {
    const [one, other] = foldName(a.lastName) ? [b, a] : [a, b];
    const word = foldName(one.firstName);
    return !word || word === foldName(other.firstName) || word === foldName(other.lastName);
  }
  return part(a.firstName, b.firstName) && part(a.lastName, b.lastName);
}

// ── Yes and no, states ────────────────────────────────────────────

export const isYes = (text: string) =>
  /^(?:ja|j|yes|y|true|wahr|1|x|oui|si|sì|✓|subscribed|angemeldet|opt-?in|opted[ -]in)$/i.test(text.trim());

/** What becomes of a reservation with this state. null: unknown word. */
export function parseStatus(text: string): "confirmed" | "pending" | "ended" | null {
  const s = foldName(text);
  if (!s) return "confirmed";
  if (/^(?:storn|cancel|annul|abge|declin|reject|refus|noshow|nichtersch|complet|finish|done|beendet|left|expired|verfallen)/.test(s)) return "ended";
  if (/^(?:anfrage|angefragt|offen|pending|unconfirmed|unbestaetigt|request|wart|waiting|option)/.test(s)) return "pending";
  if (/^(?:bestaetigt|confirm|accept|angenommen|gebucht|booked|reserv|ok|aktiv|active|arrived|seated|amtisch|platziert|neu|new|open|assigned)/.test(s)) return "confirmed";
  return null;
}
