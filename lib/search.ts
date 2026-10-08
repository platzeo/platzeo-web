/**
 * Search matching for names, e-mail addresses and phone numbers as staff type
 * them: "muller" and "mueller" find Müller, "ozturk" finds Öztürk, a
 * typographic apostrophe finds O'Connor, "schmidt anna" finds Anna Schmidt,
 * and a phone number matches in any notation ("+49 176 …", "0176…").
 *
 * No imports, so the admin pages and the API routes share one definition.
 */

const UMLAUTS: Record<string, string> = { ä: "ae", ö: "oe", ü: "ue", ß: "ss" };

/** Lower case, apostrophes and punctuation dropped, accents removed. */
function foldPlain(value: string): string {
  return value
    .toLowerCase()
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ł/g, "l")
    .replace(/ø/g, "o")
    .replace(/đ/g, "d")
    .replace(/ı/g, "i")
    .replace(/['’‘`´]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The German spelling without umlauts: ä → ae, ö → oe, ü → ue, ß → ss. */
function foldGerman(value: string): string {
  return foldPlain(value.toLowerCase().replace(/[äöüß]/g, (c) => UMLAUTS[c]));
}

/** Digits of a phone number with the country prefix reduced to a leading 0. */
export function phoneDigits(value: string): string {
  const trimmed = value.trim();
  let digits = trimmed.replace(/\D/g, "");
  if (trimmed.startsWith("+")) digits = `00${digits}`;
  // 0049 176 … and 0176 … are the same number for a German restaurant.
  if (digits.startsWith("0049")) digits = `0${digits.slice(4)}`;
  return digits;
}

export type SearchQuery = {
  empty: boolean;
  /** Every token has to be found in the text; each in either spelling. */
  tokens: Array<{ plain: string; german: string }>;
  /** Set when the query looks like (part of) a phone number. */
  phone: string | null;
};

export function parseSearch(query: string): SearchQuery {
  const trimmed = query.trim();
  const tokens = trimmed
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => ({ plain: foldPlain(t), german: foldGerman(t) }))
    .filter((t) => t.plain.length > 0);
  const looksLikePhone = /^[+\d][\d\s()/.-]*$/.test(trimmed) && trimmed.replace(/\D/g, "").length >= 3;
  return {
    empty: tokens.length === 0,
    tokens,
    phone: looksLikePhone ? phoneDigits(trimmed) : null,
  };
}

/**
 * Does `query` match a person? `texts` are name parts and the e-mail address,
 * `phone` the stored number. An empty query matches everything.
 */
export function matchesSearch(
  query: SearchQuery | string,
  texts: Array<string | null | undefined>,
  phone?: string | null,
): boolean {
  const q = typeof query === "string" ? parseSearch(query) : query;
  if (q.empty) return true;

  if (q.phone && phone) {
    const stored = phoneDigits(phone);
    if (stored.includes(q.phone)) return true;
  }

  const joined = texts.filter(Boolean).join(" ");
  const plain = foldPlain(joined);
  const german = foldGerman(joined);
  return q.tokens.every(
    (t) =>
      plain.includes(t.plain) ||
      german.includes(t.german) ||
      plain.includes(t.german) ||
      german.includes(t.plain),
  );
}
