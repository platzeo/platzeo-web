import { and, eq, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import { loyaltyRewards } from "@/lib/db/schema";

/**
 * Rules for a reward that span several fields, shared by the routes that
 * create and change one. Returns the field and the sentence for the form, or
 * null.
 */
export interface RewardShape {
  kind: "threshold" | "points_cost" | "coupon";
  couponCode: string | null;
  couponType: "percent" | "fixed_cents" | "free_item" | "custom" | null;
  couponValue: number;
  validFrom: Date | null;
  validUntil: Date | null;
}

export const REWARD_LABELS: Record<string, string> = {
  title: "Titel",
  description: "Beschreibung",
  kind: "Art",
  cost: "Kosten",
  couponCode: "Gutschein-Code",
  couponType: "Art des Gutscheins",
  couponValue: "Wert des Gutscheins",
  maxRedemptions: "Höchstens insgesamt",
  maxPerCard: "Höchstens pro Karte",
  validFrom: "Gültig ab",
  validUntil: "Gültig bis",
  active: "Aktiv",
  sortOrder: "Position in der Liste",
  imageUrl: "Adresse des Bilds",
};

export const DUPLICATE_COUPON = "Dieser Gutschein-Code ist bereits vergeben.";

export function rewardRuleProblem(r: RewardShape): { field: string; message: string } | null {
  if (r.couponType === "percent" && r.couponValue > 100) {
    return { field: "couponValue", message: "Ein Rabatt kann höchstens 100 % betragen." };
  }
  if (r.validFrom && r.validUntil && r.validUntil.getTime() <= r.validFrom.getTime()) {
    return { field: "validUntil", message: "„Gültig bis“ muss nach „Gültig ab“ liegen." };
  }
  return null;
}

export function rewardRuleResponse(r: RewardShape): Response | null {
  const problem = rewardRuleProblem(r);
  if (!problem) return null;
  return Response.json(
    { error: problem.message, code: "VALIDATION_FAILED", errors: { [problem.field]: problem.message } },
    { status: 400 },
  );
}

/** A coupon code is unique within a programme; an empty one is no code. */
export function normaliseCouponCode(code: string | null | undefined): string | null {
  const trimmed = code?.trim().toUpperCase();
  return trimmed ? trimmed : null;
}

export async function couponCodeTaken(
  programId: string,
  code: string | null,
  exceptRewardId?: string,
): Promise<boolean> {
  if (!code) return false;
  const [clash] = await db
    .select({ id: loyaltyRewards.id })
    .from(loyaltyRewards)
    .where(
      and(
        eq(loyaltyRewards.programId, programId),
        eq(loyaltyRewards.couponCode, code),
        ...(exceptRewardId ? [ne(loyaltyRewards.id, exceptRewardId)] : []),
      ),
    )
    .limit(1);
  return !!clash;
}

export function duplicateCouponResponse(): Response {
  return Response.json(
    { error: DUPLICATE_COUPON, errors: { couponCode: DUPLICATE_COUPON }, code: "DUPLICATE_COUPON_CODE" },
    { status: 409 },
  );
}
