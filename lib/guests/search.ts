/**
 * Finding a guest while somebody types: by name, address or number, in the
 * spellings of lib/search.ts ("mueller" and "muller" find Müller, 0611 finds
 * +49 611). The database filters, ranks and limits: whose name begins with
 * what was typed comes first, then who was here most.
 */
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { todayStr } from "@/lib/dates";
import { splitGuestText } from "@/lib/guest-text";
import { DELETED_GUEST_EMAIL, PLACEHOLDER_EMAIL_DOMAIN, WALKIN_GUEST_EMAIL } from "@/lib/guest-placeholder";
import { parseSearch, phoneDigits } from "@/lib/search";

const LIMIT = 8;
/** Of so many matches the visits are counted: two letters can match thousands. */
const CANDIDATES = 200;

export type FoundGuest = {
  id: string;
  firstName: string;
  lastName: string;
  /** Empty without an address. */
  email: string;
  phone: string | null;
  noShowCount: number;
  vip: boolean;
  allergies: string | null;
  notes: string | null;
  visits: number;
  lastVisit: string | null;
};

/** By plain letter, every letter with an accent that lib/search.ts reads as it. */
const VARIANTS = (() => {
  const by = new Map<string, string>();
  for (let code = 0xe0; code <= 0x24f; code++) {
    const letter = String.fromCharCode(code);
    const [token] = parseSearch(letter).tokens;
    if (token && /^[a-z]$/.test(token.plain)) by.set(token.plain, (by.get(token.plain) ?? "") + letter);
  }
  return by;
})();

/** What a name may have between two letters without being another name: O’Connor, an accent stored on its own. */
const BETWEEN = "['’‘`´\\u0300-\\u036f]*";
const UMLAUT = { ae: "ä", oe: "ö", ue: "ü", ss: "ß" } as const;

/**
 * One typed word as a pattern for Postgres that finds it in every spelling.
 * The names stay as they are stored: taking the accents off 20,000 of them
 * for each keystroke takes a hundred times as long.
 */
function pattern(word: string): string {
  let out = "";
  const letters = word.toLowerCase().normalize("NFC").replace(/['’‘`´]/g, "");
  for (let i = 0; i < letters.length; i++) {
    const pair = letters.slice(i, i + 2);
    if (pair in UMLAUT) {
      const [a, b] = pair;
      out += `(?:${letterPattern(a)}${BETWEEN}${letterPattern(b)}|${UMLAUT[pair as keyof typeof UMLAUT]})${BETWEEN}`;
      i++;
      continue;
    }
    const letter = letters[i];
    const spelled = Object.entries(UMLAUT).find(([, umlaut]) => umlaut === letter)?.[0];
    const plain = letter === "ß" ? null : (parseSearch(letter).tokens[0]?.plain ?? letter);
    out += `${spelled ? `(?:${plain ? `${letterPattern(plain)}|` : "ß|"}${spelled})` : letterPattern(plain ?? letter)}${BETWEEN}`;
  }
  return out;
}

function letterPattern(letter: string): string {
  const more = VARIANTS.get(letter);
  if (more) return `[${letter}${more}]`;
  return /[\p{L}\d]/u.test(letter) ? letter : `\\${letter}`;
}

/** Part of a number as lib/search.ts writes it (0611…, 0043…), in every notation somebody may have stored. */
function numberPattern(digits: string): string {
  const [prefix, rest] = digits.startsWith("00")
    ? ["(?:00|\\+)", digits.slice(2)]
    : digits.startsWith("0")
      ? ["(?:0|(?:\\+|00)\\D*49\\D*0?)", digits.slice(1)]
      : ["", digits];
  return [prefix, ...rest].filter(Boolean).join("\\D*");
}

export async function searchGuests(restaurantId: string, text: string): Promise<FoundGuest[]> {
  const typed = splitGuestText(text.slice(0, 100));
  const words = typed.name.split(/[\s-]+/).filter(Boolean).map(pattern).filter(Boolean);
  // "+49 (0)611": the zero in brackets is not dialled with the prefix.
  const phone = phoneDigits(typed.phone.replace(/^(\s*(?:\+|00)\s*\d{1,3}\s*)\(0\)/, "$1"));
  if (words.length === 0 && phone.length < 3) return [];

  const name = sql`(first_name || ' ' || last_name || CASE WHEN email LIKE ${`%@${PLACEHOLDER_EMAIL_DOMAIN}`} THEN '' ELSE ' ' || email END)`;
  const all = (before: string) =>
    words.length > 0 ? sql.join(words.map((word) => sql`${name} ~* ${before + word}`), sql` AND `) : sql`true`;
  const rows = await db.execute<FoundGuest>(sql`
    WITH matching AS MATERIALIZED (
      SELECT id, ${all("(?:^|[ -])")} AS begins
      FROM guests
      WHERE restaurant_id = ${restaurantId} AND email NOT IN (${WALKIN_GUEST_EMAIL}, ${DELETED_GUEST_EMAIL})
        AND email NOT LIKE '%@walkin.platzeo.de'
        AND ${all("")}
        AND ${
          phone
            ? sql`phone ~ ${numberPattern(phone)}`
            : sql`true`
        }
      ORDER BY begins DESC, id
      LIMIT ${CANDIDATES}
    )
    SELECT g.id, g.first_name AS "firstName", g.last_name AS "lastName",
      CASE WHEN g.email LIKE ${`%@${PLACEHOLDER_EMAIL_DOMAIN}`} THEN '' ELSE g.email END AS email,
      g.phone, g.no_show_count AS "noShowCount", g.vip, g.allergies, g.notes,
      h.visits, h.last AS "lastVisit"
    FROM matching m
    JOIN guests g ON g.id = m.id
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS visits, max(r.date)::text AS last FROM reservations r
      WHERE r.guest_id = g.id AND r.status IN ('completed', 'seated') AND r.date < ${todayStr()}::date
    ) h
    ORDER BY m.begins DESC, h.visits DESC, g.last_name, g.first_name, g.id
    LIMIT ${LIMIT}
  `);
  return [...rows];
}
