import { and, count, eq, isNull, or, sql } from "drizzle-orm";
import { db, type Database } from "@/lib/db";
import { guests, loyaltyCards, loyaltyRewards, loyaltyTransactions } from "@/lib/db/schema";
import { markCardUpdatedAndNotify } from "@/lib/loyalty/apns";
import { cardBalance, mainRewardCost, mirrorsMainReward } from "@/lib/loyalty/card-state";
import { cardFields } from "@/lib/loyalty/card-fields";
import { REWARD_NOT_FOUND } from "@/lib/loyalty/messages";
import { formatUnits, formatUnitsDative, unitLabel, unitPlural } from "@/lib/loyalty/units";
import { LoyaltyWriteError, assertCardUsable, lockCardForUpdate } from "@/lib/loyalty/write-guards";
import { dispatchWebhook } from "@/lib/webhooks";
import { recordEvent, change, shortGuestName, type EventBy } from "@/lib/events";
import { DEFAULT_TIMEZONE } from "@/lib/dates";

/**
 * Redeeming a reward, for both routes that can do it (the redeem route and
 * the adjust route when a client sends `type: "redeem"`), and the answer to
 * "what can this card redeem right now" for the staff screens.
 *
 * A programme has one main reward (its own title, costing the stamps of a
 * full card or `rewardPointsCost`) and any number of further rewards in
 * `loyalty_rewards`. What redeeming does to the balance depends on the kind:
 *
 *   main reward   by the programme's switch "nach Einlösung zurücksetzen /
 *                 abziehen": stamps go back to 0, points go down by the cost;
 *                 switched off, the balance stays and only the redemption is
 *                 counted
 *   Stufe         (threshold) reached at a balance, costs nothing
 *   Einkauf       (points_cost) the guest pays the cost
 *   Gutschein     (coupon) the guest pays the cost, if it has one
 */

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Executor = Tx | Database;

type RewardRow = typeof loyaltyRewards.$inferSelect;

export interface RewardOption {
  /** null: the programme's main reward. */
  id: string | null;
  title: string;
  description: string | null;
  kind: "main" | RewardRow["kind"];
  /** Balance the card needs. */
  cost: number;
  /** What redeeming takes off a balance that covers it (a full stamp card starts again). */
  deducts: number;
  /**
   * What the reward needs and what redeeming does to the balance, as one
   * German line for staff in the programme's own unit ("Kostet 100
   * Seemeilen", "Ab 100 Seemeilen, das Guthaben bleibt"). `cost` alone reads
   * like a price also where nothing is taken.
   */
  terms: string;
  couponCode: string | null;
  /** Can be redeemed on this card right now. */
  available: boolean;
  /** Why not, as a short German reason for staff. */
  reason: string | null;
}

interface ProgramForRedeem {
  id: string;
  mode: "stamp" | "points";
  stampsRequired: number;
  pointsPerVisit: number;
  rewardPointsCost: number;
  rewardTitle: string;
  rewardDescription: string | null;
  rewardResetsProgress: boolean;
  unitNameSingular: string | null;
  unitNamePlural: string | null;
}

interface CardForRedeem {
  id: string;
  stampCount: number;
  pointsBalance: number;
}

function day(d: Date): string {
  // 08.09.2026, as everywhere else in the admin (not 8.9.2026).
  return d.toLocaleDateString("de-DE", { timeZone: DEFAULT_TIMEZONE, day: "2-digit", month: "2-digit", year: "numeric" });
}

/** How much the balance moves when this reward is redeemed (zero or negative). */
export function redemptionDelta(
  program: Pick<ProgramForRedeem, "mode" | "rewardResetsProgress">,
  balance: number,
  reward: { id: string | null; kind: RewardOption["kind"]; cost: number },
): number {
  if (reward.id === null) {
    if (!program.rewardResetsProgress) return 0;
    return program.mode === "stamp" ? -balance : -Math.min(balance, reward.cost);
  }
  if (reward.kind === "threshold") return 0;
  return -Math.min(balance, Math.max(0, reward.cost));
}

/**
 * Earlier redemptions of a reward: rows that point at it, plus rows from
 * before the ledger knew the reward (no reward id) whose note is its title.
 */
function redemptionsOf(reward: Pick<RewardRow, "id" | "title">) {
  return and(
    eq(loyaltyTransactions.type, "redeem"),
    or(
      eq(loyaltyTransactions.rewardId, reward.id),
      and(isNull(loyaltyTransactions.rewardId), eq(loyaltyTransactions.note, reward.title)),
    ),
  );
}

async function redemptionCounts(
  ex: Executor,
  programId: string,
  cardId: string,
  reward: Pick<RewardRow, "id" | "title" | "maxPerCard" | "maxRedemptions">,
): Promise<{ onCard: number; total: number | null }> {
  const [perCard] = await ex
    .select({ n: count() })
    .from(loyaltyTransactions)
    .where(and(eq(loyaltyTransactions.cardId, cardId), redemptionsOf(reward)));
  let total: number | null = null;
  if (reward.maxRedemptions !== null) {
    const [all] = await ex
      .select({ n: count() })
      .from(loyaltyTransactions)
      .innerJoin(loyaltyCards, eq(loyaltyTransactions.cardId, loyaltyCards.id))
      .where(and(eq(loyaltyCards.programId, programId), redemptionsOf(reward)));
    total = all?.n ?? 0;
  }
  return { onCard: perCard?.n ?? 0, total };
}

/** Why a reward of the list cannot be redeemed now, or null. Throws nothing. */
async function rewardBlock(
  ex: Executor,
  program: ProgramForRedeem,
  card: CardForRedeem,
  r: RewardRow,
  now: Date,
): Promise<{ status: number; reason: string } | null> {
  if (!r.active) return { status: 409, reason: "Diese Belohnung ist pausiert." };
  if (r.validFrom && r.validFrom.getTime() > now.getTime()) {
    return { status: 409, reason: `Diese Belohnung gilt erst ab dem ${day(r.validFrom)}.` };
  }
  if (r.validUntil && r.validUntil.getTime() < now.getTime()) {
    return { status: 409, reason: `Diese Belohnung galt bis zum ${day(r.validUntil)}.` };
  }
  const counts = await redemptionCounts(ex, program.id, card.id, r);
  if (r.maxPerCard > 0 && counts.onCard >= r.maxPerCard) {
    return {
      status: 409,
      reason:
        r.maxPerCard === 1
          ? "Diese Belohnung wurde auf dieser Karte schon eingelöst."
          : `Diese Belohnung wurde auf dieser Karte schon ${r.maxPerCard}-mal eingelöst (Höchstzahl).`,
    };
  }
  if (r.maxRedemptions !== null && (counts.total ?? 0) >= r.maxRedemptions) {
    return { status: 409, reason: "Diese Belohnung ist vergriffen." };
  }
  const balance = cardBalance(card, program);
  const cost = Math.max(0, r.cost);
  if (balance < cost) {
    return { status: 409, reason: missingText(program, balance, cost) };
  }
  return null;
}

function missingText(program: ProgramForRedeem, balance: number, cost: number): string {
  const missing = cost - balance;
  const verb = missing === 1 ? "Es fehlt" : "Es fehlen";
  return `${verb} noch ${missing} ${unitLabel(program, missing)} (${balance} von ${cost}).`;
}

/** The line `RewardOption.terms` carries; the web till prints the same sentences. */
export function rewardTermsText(
  program: Pick<ProgramForRedeem, "mode" | "unitNameSingular" | "unitNamePlural">,
  reward: Pick<RewardOption, "kind" | "cost" | "deducts">,
): string {
  if (reward.kind === "threshold") return `Stufe ab ${formatUnitsDative(program, reward.cost)}, kostet nichts`;
  if (reward.cost <= 0) return "Kostet nichts";
  if (reward.deducts <= 0) return `Ab ${formatUnitsDative(program, reward.cost)}, das Guthaben bleibt`;
  if (reward.kind === "main" && program.mode === "stamp") {
    return `Volle Karte (${formatUnits(program, reward.cost)}), danach beginnt sie neu`;
  }
  return `Kostet ${formatUnits(program, reward.cost)}`;
}

/** Every reward of the programme with what it would do on this card. Main reward first. */
export async function rewardOptions(
  program: ProgramForRedeem,
  card: CardForRedeem,
  now: Date = new Date(),
): Promise<RewardOption[]> {
  const balance = cardBalance(card, program);
  const mainCost = mainRewardCost(program);
  const main: RewardOption = {
    id: null,
    title: program.rewardTitle?.trim() || "Belohnung",
    description: program.rewardDescription,
    kind: "main",
    cost: mainCost,
    deducts: program.rewardResetsProgress ? mainCost : 0,
    terms: rewardTermsText(program, {
      kind: "main",
      cost: mainCost,
      deducts: program.rewardResetsProgress ? mainCost : 0,
    }),
    couponCode: null,
    available: mainCost > 0 && balance >= mainCost,
    reason:
      mainCost <= 0
        ? "Für die Belohnung ist noch kein Preis festgelegt (Programm, Punkte-Kosten)."
        : balance >= mainCost
          ? null
          : missingText(program, balance, mainCost),
  };

  const rows = await db
    .select()
    .from(loyaltyRewards)
    .where(eq(loyaltyRewards.programId, program.id))
    .orderBy(loyaltyRewards.sortOrder, loyaltyRewards.createdAt);

  const options: RewardOption[] = [main];
  for (const r of rows) {
    // A paused reward is not offered at the till at all.
    if (!r.active) continue;
    // Nor a row that repeats the main reward, which is already first (S3FL-01).
    if (mirrorsMainReward(program, r)) continue;
    const block = await rewardBlock(db, program, card, r, now);
    const cost = Math.max(0, r.cost);
    options.push({
      id: r.id,
      title: r.title,
      description: r.description,
      kind: r.kind,
      cost,
      deducts: r.kind === "threshold" ? 0 : cost,
      terms: rewardTermsText(program, { kind: r.kind, cost, deducts: r.kind === "threshold" ? 0 : cost }),
      couponCode: r.kind === "coupon" ? r.couponCode : null,
      available: block === null,
      reason: block?.reason ?? null,
    });
  }
  return options;
}

export interface RedeemInput {
  cardId: string;
  restaurantId: string;
  userId: string;
  /** null: the programme's main reward. */
  rewardId: string | null;
  /**
   * Set by the adjust route: the amount the client says the redemption
   * costs. It has to be the price of the main reward, so a caller with the
   * permission to redeem cannot take any number of points off a card.
   */
  expectedCost?: number;
  /** Who acts, for the audit entry. */
  by: EventBy;
}

/**
 * One redemption, in one transaction with the card row locked: the card must
 * be usable, the reward available, the balance sufficient. Writes the
 * balance, the redemption count, the ledger row and the audit entry.
 */
export async function applyRedeem(input: RedeemInput) {
  const { cardId, restaurantId, userId, rewardId, by } = input;

  const outcome = await db.transaction(async (tx) => {
    const { card, program } = await lockCardForUpdate(tx, cardId, restaurantId);
    assertCardUsable(card);

    const before = cardBalance(card, program);
    let reward: { id: string | null; title: string; kind: RewardOption["kind"]; cost: number; couponCode: string | null };

    if (rewardId) {
      const [r] = await tx
        .select()
        .from(loyaltyRewards)
        .where(and(eq(loyaltyRewards.id, rewardId), eq(loyaltyRewards.programId, program.id)))
        .limit(1);
      if (!r) throw new LoyaltyWriteError(404, REWARD_NOT_FOUND);
      const block = await rewardBlock(tx, program, card, r, new Date());
      if (block) throw new LoyaltyWriteError(block.status, block.reason);
      reward = { id: r.id, title: r.title, kind: r.kind, cost: Math.max(0, r.cost), couponCode: r.couponCode };
    } else {
      const cost = mainRewardCost(program);
      if (cost <= 0) {
        throw new LoyaltyWriteError(
          409,
          "Für die Belohnung ist noch kein Preis festgelegt. Bitte unter Programm die Punkte-Kosten eintragen.",
        );
      }
      if (input.expectedCost !== undefined && input.expectedCost !== cost) {
        throw new LoyaltyWriteError(
          400,
          `Eine Einlösung kostet ${cost} ${unitPlural(program)}. Andere Beträge sind eine Korrektur.`,
        );
      }
      if (before < cost) throw new LoyaltyWriteError(409, missingText(program, before, cost));
      reward = {
        id: null,
        title: program.rewardTitle?.trim() || "Belohnung",
        kind: "main",
        cost,
        couponCode: null,
      };
    }

    const delta = redemptionDelta(program, before, reward);
    const isStamp = program.mode === "stamp";
    const now = new Date();
    const [next] = await tx
      .update(loyaltyCards)
      .set({
        ...(isStamp
          ? { stampCount: sql`GREATEST(0, ${loyaltyCards.stampCount} + ${delta}::int)` }
          : { pointsBalance: sql`GREATEST(0, ${loyaltyCards.pointsBalance} + ${delta}::int)` }),
        redeemedCount: sql`${loyaltyCards.redeemedCount} + 1`,
        lastUsedAt: now,
        updatedAt: now,
      })
      .where(and(eq(loyaltyCards.id, cardId), eq(loyaltyCards.status, "active")))
      .returning();
    if (!next) throw new LoyaltyWriteError(409, "Diese Karte ist nicht aktiv.");

    const after = cardBalance(next, program);
    const appliedDelta = after - before;

    await tx.insert(loyaltyTransactions).values({
      cardId,
      userId,
      type: "redeem",
      delta: appliedDelta,
      note: reward.title,
      rewardId: reward.id,
    });

    const [holder] = await tx
      .select({ firstName: guests.firstName, lastName: guests.lastName })
      .from(guests)
      .where(eq(guests.id, next.guestId))
      .limit(1);
    // The balance stays as it is when the redemption costs nothing: the
    // entry is written anyway, without a diff.
    const balance = change("balance", before, after);
    await recordEvent(
      by,
      {
        action: "loyalty.redeemed",
        entity: {
          type: "loyalty_card",
          id: cardId,
          label: `${shortGuestName(holder)}, ${reward.title}`,
        },
        ...(balance.length > 0 ? { changes: balance } : {}),
      },
      tx,
    );

    return { card: next, appliedDelta, reward };
  });

  void markCardUpdatedAndNotify(cardId);

  dispatchWebhook({
    restaurantId,
    event: "loyalty.reward.redeemed",
    data: {
      card: outcome.card,
      delta: outcome.appliedDelta,
      reward: { id: outcome.reward.id, title: outcome.reward.title },
    },
  });

  // The answer never carries the QR token or the wallet ids of the card.
  return {
    ...cardFields(outcome.card),
    appliedDelta: outcome.appliedDelta,
    reward: {
      id: outcome.reward.id,
      title: outcome.reward.title,
      couponCode: outcome.reward.couponCode,
    },
  };
}
