import { and, eq, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { guests, loyaltyCards, loyaltyPrograms, restaurants } from "@/lib/db/schema";
import { visitAmount } from "@/lib/loyalty/card-state";
import { cardFields, type StaffCardFields } from "@/lib/loyalty/card-fields";
import { rewardOptions } from "@/lib/loyalty/redeem";
import { guestOrigin } from "@/lib/custom-domain/active";
import { cardPageUrl } from "@/lib/restaurant-url";

/**
 * What staff are shown of a card, in one shape for the list, the single
 * card, the scan and the answers of the balance writes.
 *
 * Two things are held back from roles without `loyalty.export`, the same
 * rule the card list applies: the QR token and everything that leads to it
 * (the link to the guest's card page, the wallet serial), because whoever
 * has it has the card, and the guest's contact data, because a list of them
 * is an export.
 */

type CardRow = typeof loyaltyCards.$inferSelect;

export { cardFields, type StaffCardFields };

type ProgramRow = typeof loyaltyPrograms.$inferSelect;

function programFields(program: ProgramRow) {
  return {
    id: program.id,
    active: program.active,
    mode: program.mode,
    stampsRequired: program.stampsRequired,
    pointsPerVisit: program.pointsPerVisit,
    rewardTitle: program.rewardTitle,
    rewardDescription: program.rewardDescription,
    rewardPointsCost: program.rewardPointsCost,
    rewardResetsProgress: program.rewardResetsProgress,
    unitNameSingular: program.unitNameSingular,
    unitNamePlural: program.unitNamePlural,
    earnCooldownMinutes: program.earnCooldownMinutes,
    maxEarnPerDay: program.maxEarnPerDay,
    /** What one visit credits (see lib/loyalty/card-state.ts). */
    visitAmount: visitAmount(program),
  };
}

export interface CardLookupRow {
  card: CardRow;
  program: ProgramRow;
  guest: typeof guests.$inferSelect;
  restaurantSlug: string;
  restaurantName: string;
  restaurantColor: string | null;
}

const lookupSelection = {
  card: loyaltyCards,
  program: loyaltyPrograms,
  guest: guests,
  restaurantSlug: restaurants.slug,
  restaurantName: restaurants.name,
  restaurantColor: restaurants.primaryColor,
};

/** A card of this restaurant by id. */
export async function findCardById(restaurantId: string, cardId: string): Promise<CardLookupRow | null> {
  const [row] = await db
    .select(lookupSelection)
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .innerJoin(restaurants, eq(loyaltyPrograms.restaurantId, restaurants.id))
    .innerJoin(guests, eq(loyaltyCards.guestId, guests.id))
    .where(and(eq(loyaltyCards.id, cardId), eq(loyaltyPrograms.restaurantId, restaurantId)))
    .limit(1);
  return row ?? null;
}

/**
 * A card of this restaurant by what staff have in front of them: the content
 * of the QR code, or the number printed on the card ("HAFES0-0012-4HF5",
 * typed in any case, with or without the dashes).
 */
export async function findCardByCode(restaurantId: string, code: string): Promise<CardLookupRow | null> {
  const trimmed = code.trim();
  if (!trimmed) return null;
  const compact = trimmed.replace(/[\s-]/g, "").toUpperCase();
  const [row] = await db
    .select(lookupSelection)
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .innerJoin(restaurants, eq(loyaltyPrograms.restaurantId, restaurants.id))
    .innerJoin(guests, eq(loyaltyCards.guestId, guests.id))
    .where(
      and(
        eq(loyaltyPrograms.restaurantId, restaurantId),
        or(
          eq(loyaltyCards.qrToken, trimmed),
          sql`upper(replace(${loyaltyCards.cardNumber}, '-', '')) = ${compact}`,
        ),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** The answer of the scan and of the single card: card, programme, holder, what can be redeemed. */
export async function staffCardView(row: CardLookupRow, opts: { canExport: boolean }) {
  const now = new Date();
  return {
    card: {
      ...cardFields(row.card, now),
      // The card itself, in other words: only for roles that may export.
      qrToken: opts.canExport ? row.card.qrToken : null,
      cardUrl: opts.canExport ? cardPageUrl(await guestOrigin(row.restaurantSlug), row.card.id) : null,
    },
    program: programFields(row.program),
    guest: {
      id: row.guest.id,
      firstName: row.guest.firstName,
      lastName: row.guest.lastName,
      email: opts.canExport ? row.guest.email : null,
      phone: opts.canExport ? row.guest.phone : null,
      hasAccount: !!row.guest.accountId,
    },
    rewards: await rewardOptions(row.program, row.card, now),
  };
}

export type StaffCardView = Awaited<ReturnType<typeof staffCardView>>;
