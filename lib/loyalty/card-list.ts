import { and, asc, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { guests, loyaltyCards } from "@/lib/db/schema";
import type { CardStatus } from "@/lib/loyalty/card-state";

/**
 * The card list of the admin, one page at a time (finding LF-08): search,
 * status filter and sorting happen in the database, so a search finds a card
 * that is not on the first page, and a programme with many thousands of
 * cards does not send all of them to a browser.
 *
 * GET /api/admin/loyalty/cards
 *   ?limit=50      rows per page, 0 to 200 (0: only the numbers)
 *   &offset=0      rows to skip
 *   &q=            every word has to appear in what the row shows
 *   &status=all    all | active | blocked | expired (the status as shown)
 *   &sort=newest   newest | oldest | progress | name | lastUsed
 *   &fields=all    all | name (search in number and name only: the till)
 *
 * answers { cards, total, limit, offset, counts }: `total` is the number of
 * cards that match search and status, `counts` describes the whole
 * programme whatever the filters are.
 */

export const CARD_LIST_DEFAULT_LIMIT = 50;
export const CARD_LIST_MAX_LIMIT = 200;
/** Longer queries are cut; nobody types more to find a card. */
const MAX_QUERY_WORDS = 8;

const intParam = (min: number, max: number, fallback: number) =>
  z
    .string()
    .regex(/^\d{1,9}$/)
    .transform(Number)
    .pipe(z.number().int().min(min).max(max))
    .optional()
    .default(fallback);

export const cardListQuerySchema = z.object({
  limit: intParam(0, CARD_LIST_MAX_LIMIT, CARD_LIST_DEFAULT_LIMIT),
  offset: intParam(0, 10_000_000, 0),
  q: z.string().max(200).optional().default(""),
  status: z.enum(["all", "active", "blocked", "expired"]).optional().default("all"),
  sort: z.enum(["newest", "oldest", "progress", "name", "lastUsed"]).optional().default("newest"),
  fields: z.enum(["all", "name"]).optional().default("all"),
});

export type CardListQuery = z.infer<typeof cardListQuerySchema>;

export const CARD_LIST_LABELS = {
  limit: "Anzahl pro Seite",
  offset: "Beginn der Seite",
  q: "Suche",
  status: "Status",
  sort: "Sortierung",
  fields: "Suchbereich",
};

/** The query string as an object: the first value of each known parameter. */
export function cardListParams(url: URL): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of Object.keys(cardListQuerySchema.shape)) {
    const value = url.searchParams.get(key);
    if (value !== null && value !== "") out[key] = value;
  }
  return out;
}

/** `%`, `_` and the backslash mean themselves in a search. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * The status staff are shown, as SQL: the rule of `effectiveCardStatus`
 * (lib/loyalty/card-state.ts). A blocked card stays blocked, a card past its
 * date is expired whatever its row says.
 */
export function effectiveStatusSql(now: Date): SQL<CardStatus> {
  const at = now.toISOString();
  return sql<CardStatus>`CASE
    WHEN ${loyaltyCards.status} = 'blocked' THEN 'blocked'
    WHEN ${loyaltyCards.status} = 'expired'
      OR (${loyaltyCards.expiresAt} IS NOT NULL AND ${loyaltyCards.expiresAt} < ${at}::timestamptz) THEN 'expired'
    ELSE 'active' END`;
}

/**
 * Every word of the query has to appear somewhere in what the row shows:
 * the rule of `matchesCard` (lib/loyalty/card-search.ts), which searched the
 * list in the browser before. E-mail address and phone number are only
 * searched for a role that is shown them (`contact`): otherwise the search
 * would answer "is there a card for this address".
 */
export function cardSearchCondition(
  query: string,
  opts: { contact: boolean; fields: "all" | "name" },
): SQL | undefined {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean).slice(0, MAX_QUERY_WORDS);
  if (words.length === 0) return undefined;
  const columns =
    opts.fields === "name"
      ? [loyaltyCards.cardNumber, guests.firstName, guests.lastName]
      : [
          loyaltyCards.cardNumber,
          guests.firstName,
          guests.lastName,
          loyaltyCards.adminNotes,
          ...(opts.contact ? [guests.email, guests.phone] : []),
        ];
  return and(
    ...words.map((word) => {
      const pattern = `%${escapeLike(word)}%`;
      // A card number is also found when it is typed without its dashes.
      const bare = word.replace(/-/g, "");
      return or(
        ...columns.map((column) => ilike(column, pattern)),
        bare.length > 0
          ? sql`replace(${loyaltyCards.cardNumber}, '-', '') ILIKE ${`%${escapeLike(bare)}%`}`
          : undefined,
      );
    }),
  );
}

function orderOf(sort: CardListQuery["sort"], mode: "stamp" | "points"): SQL[] {
  const balance = mode === "stamp" ? loyaltyCards.stampCount : loyaltyCards.pointsBalance;
  switch (sort) {
    case "oldest":
      return [asc(loyaltyCards.issuedAt), asc(loyaltyCards.id)];
    case "progress":
      return [desc(balance), desc(loyaltyCards.issuedAt), desc(loyaltyCards.id)];
    case "name":
      return [
        sql`lower(${guests.lastName})`,
        sql`lower(${guests.firstName})`,
        asc(loyaltyCards.cardNumber),
      ];
    case "lastUsed":
      return [sql`${loyaltyCards.lastUsedAt} DESC NULLS LAST`, desc(loyaltyCards.issuedAt), desc(loyaltyCards.id)];
    default:
      return [desc(loyaltyCards.issuedAt), desc(loyaltyCards.id)];
  }
}

export interface CardListCounts {
  all: number;
  active: number;
  blocked: number;
  expired: number;
  /** Cards with a balance above 0 in the programme's current mode. */
  withBalance: number;
}

/**
 * One page of a programme's cards. `full` is `loyalty.export`: without it
 * the QR token, the e-mail address and the phone number are null (the keys
 * stay) and the search does not look at the contact data.
 */
export async function listCards(
  program: { id: string; mode: "stamp" | "points" },
  query: CardListQuery,
  opts: { full: boolean; now?: Date },
) {
  const now = opts.now ?? new Date();
  const effective = effectiveStatusSql(now);
  const ofProgram = eq(loyaltyCards.programId, program.id);
  const where = and(
    ofProgram,
    query.status === "all" ? undefined : sql`${effective} = ${query.status}`,
    cardSearchCondition(query.q, { contact: opts.full, fields: query.fields }),
  );
  const balance = program.mode === "stamp" ? loyaltyCards.stampCount : loyaltyCards.pointsBalance;

  const [countRows, totalRows, rows] = await Promise.all([
    db
      .select({
        all: sql<number>`count(*)::int`,
        active: sql<number>`(count(*) FILTER (WHERE ${effective} = 'active'))::int`,
        blocked: sql<number>`(count(*) FILTER (WHERE ${effective} = 'blocked'))::int`,
        expired: sql<number>`(count(*) FILTER (WHERE ${effective} = 'expired'))::int`,
        withBalance: sql<number>`(count(*) FILTER (WHERE ${balance} > 0))::int`,
      })
      .from(loyaltyCards)
      .where(ofProgram),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(loyaltyCards)
      .innerJoin(guests, eq(loyaltyCards.guestId, guests.id))
      .where(where),
    query.limit === 0
      ? Promise.resolve([])
      : db
          .select({
            id: loyaltyCards.id,
            cardNumber: loyaltyCards.cardNumber,
            qrToken: loyaltyCards.qrToken,
            stampCount: loyaltyCards.stampCount,
            pointsBalance: loyaltyCards.pointsBalance,
            redeemedCount: loyaltyCards.redeemedCount,
            status: loyaltyCards.status,
            effectiveStatus: effective,
            issuedAt: loyaltyCards.issuedAt,
            lastUsedAt: loyaltyCards.lastUsedAt,
            expiresAt: loyaltyCards.expiresAt,
            adminNotes: loyaltyCards.adminNotes,
            guestId: guests.id,
            firstName: guests.firstName,
            lastName: guests.lastName,
            email: guests.email,
            phone: guests.phone,
            accountId: guests.accountId,
          })
          .from(loyaltyCards)
          .innerJoin(guests, eq(loyaltyCards.guestId, guests.id))
          .where(where)
          .orderBy(...orderOf(query.sort, program.mode))
          .limit(query.limit)
          .offset(query.offset),
  ]);

  const counts: CardListCounts = countRows[0] ?? { all: 0, active: 0, blocked: 0, expired: 0, withBalance: 0 };
  return {
    cards: rows.map(({ accountId, ...r }) => ({
      ...r,
      // The QR token works like the card itself and the contact data makes
      // the list an export, so both need loyalty.export. The keys stay.
      ...(opts.full ? {} : { qrToken: null, email: null, phone: null }),
      hasAccount: !!accountId,
    })),
    total: totalRows[0]?.n ?? 0,
    limit: query.limit,
    offset: query.offset,
    counts,
  };
}

export type CardListAnswer = Awaited<ReturnType<typeof listCards>>;
