/**
 * What a loyalty card is worth right now, in one place: whether it can be
 * used, how far it is from the reward, and how much one visit credits.
 * Dependency-free, so routes, pages and client components share it.
 */

export type CardStatus = "active" | "blocked" | "expired";

export interface CardStateSource {
  status: CardStatus | string;
  expiresAt: Date | string | null;
}

export interface ProgramRuleSource {
  mode: "stamp" | "points";
  stampsRequired: number;
  pointsPerVisit: number;
  rewardPointsCost: number;
}

export interface CardBalanceSource {
  stampCount: number;
  pointsBalance: number;
}

/** True when the card's validity date has passed. */
export function isPastExpiry(expiresAt: Date | string | null, now: Date = new Date()): boolean {
  if (!expiresAt) return false;
  const t = new Date(expiresAt).getTime();
  return Number.isFinite(t) && t < now.getTime();
}

/**
 * The status staff and guests are shown. Nothing flips the stored status when
 * the date passes, so a card past its date is "expired" whatever the row says
 * (a blocked card stays blocked: the block is the stronger statement).
 */
export function effectiveCardStatus(card: CardStateSource, now: Date = new Date()): CardStatus {
  if (card.status === "blocked") return "blocked";
  if (card.status === "expired" || isPastExpiry(card.expiresAt, now)) return "expired";
  return "active";
}

/** The balance the programme's mode looks at. */
export function cardBalance(card: CardBalanceSource, program: Pick<ProgramRuleSource, "mode">): number {
  return program.mode === "stamp" ? card.stampCount : card.pointsBalance;
}

/** What the main reward costs: the stamps of a full card, or its price in points. */
export function mainRewardCost(program: ProgramRuleSource): number {
  return program.mode === "stamp" ? program.stampsRequired : Math.max(0, program.rewardPointsCost);
}

/**
 * A row of the reward list that only repeats the main reward: same name
 * (ignoring case and outer spaces), same cost, not a coupon. Restaurants keep
 * such a row on purpose (so it carries a limit or a description), but every
 * list that shows the main reward already names it, so the row is left out
 * there: on the sign-up page and at the till (V2G-307, S3FL-01).
 */
export function mirrorsMainReward(
  program: ProgramRuleSource & { rewardTitle?: string | null },
  reward: { kind: string; cost: number; title: string },
): boolean {
  const main = program.rewardTitle?.trim().toLowerCase();
  if (!main) return false;
  return (
    reward.kind !== "coupon" && reward.cost === mainRewardCost(program) && reward.title.trim().toLowerCase() === main
  );
}

/**
 * What one visit credits: one stamp, or the programme's "Punkte pro Besuch"
 * (at least 1). A credit above this is a correction and needs the permission
 * for corrections.
 */
export function visitAmount(program: Pick<ProgramRuleSource, "mode" | "pointsPerVisit">): number {
  if (program.mode === "stamp") return 1;
  return Math.max(1, program.pointsPerVisit || 0);
}

export interface CardProgress {
  current: number;
  /** 0 when the programme has no target (points without a reward price). */
  target: number;
  /** 0 to 100, for a bar. */
  percent: number;
  /** The main reward can be redeemed now. */
  rewardReady: boolean;
  /** How many units are still missing; 0 when ready or without a target. */
  missing: number;
}

export function cardProgress(card: CardBalanceSource, program: ProgramRuleSource): CardProgress {
  const current = cardBalance(card, program);
  const target = mainRewardCost(program);
  if (target <= 0) return { current, target: 0, percent: 0, rewardReady: false, missing: 0 };
  return {
    current,
    target,
    percent: Math.max(0, Math.min(100, Math.round((current / target) * 100))),
    rewardReady: current >= target,
    missing: Math.max(0, target - current),
  };
}

// Highest balance a card may reach. Stamps are a smallint column; points an
// integer. A write that would pass these is refused instead of failing in the
// database.
export const MAX_STAMP_BALANCE = 10_000;
export const MAX_POINTS_BALANCE = 100_000_000;

/** Largest manual correction per call, by mode (the size of a starting balance). */
export function maxCorrection(program: Pick<ProgramRuleSource, "mode">): number {
  return program.mode === "stamp" ? 1_000 : 1_000_000;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ids are uuid columns: anything else never matches a row and must not reach the database. */
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}
