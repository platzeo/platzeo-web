import { db } from "@/lib/db";
import { guests, loyaltyCards, loyaltyRewards, loyaltyTransactions } from "@/lib/db/schema";
import { and, count, eq, sql } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { markCardUpdatedAndNotify } from "@/lib/loyalty/apns";
import { withIdempotency } from "@/lib/loyalty/idempotency";
import { unitPlural } from "@/lib/loyalty/units";
import {
  LoyaltyWriteError,
  assertCardUsable,
  lockCardForUpdate,
  loyaltyWriteErrorResponse,
} from "@/lib/loyalty/write-guards";
import { dispatchWebhook } from "@/lib/webhooks";
import { recordEvent, change, shortGuestName, type EventBy } from "@/lib/events";
import { z } from "zod";

/**
 * POST /api/admin/loyalty/cards/[id]/redeem
 *
 * Body: { rewardId?: string | null, idempotencyKey?: string }
 *
 * `rewardId` references a loyalty_rewards row of the card's program. When
 * omitted / null the program's main reward is redeemed (stampsRequired in
 * stamp mode, rewardPointsCost in points mode).
 *
 * Runs in one transaction with the card locked FOR UPDATE:
 *   - card must be active and not expired
 *   - reward must belong to the program, be active and inside its validity
 *   - balance >= cost
 *   - maxPerCard / maxRedemptions are enforced by counting earlier `redeem`
 *     ledger rows with the same note (loyalty_transactions has no reward FK;
 *     the note carries the reward title, which is also what the analytics
 *     route groups redemptions by)
 *   - balance is reduced (see `computeDelta`), redeemedCount incremented, a
 *     `redeem` ledger row written with the applied delta
 */
const schema = z.object({
  rewardId: z.string().uuid().nullable().optional(),
  idempotencyKey: z.string().min(1).max(128).optional(),
});

interface ResolvedReward {
  id: string | null;
  title: string;
  cost: number;
}

/**
 * How much the balance moves on redemption, honouring the program's
 * "Stempel nach Einlösung zurücksetzen / Punkte abziehen" toggle:
 *   - toggle off  -> balance untouched (redemption is only recorded)
 *   - stamp mode, main reward -> reset to 0
 *   - stamp mode, tiered reward -> minus its threshold (keeps surplus stamps)
 *   - points mode -> minus cost
 */
function computeDelta(
  program: { mode: "stamp" | "points"; rewardResetsProgress: boolean },
  balance: number,
  reward: ResolvedReward,
): number {
  if (!program.rewardResetsProgress) return 0;
  if (program.mode === "stamp" && reward.id === null) return -balance;
  return -Math.min(balance, reward.cost);
}

async function applyRedeem(input: {
  cardId: string;
  restaurantId: string;
  userId: string;
  rewardId: string | null;
  /** Who acts, for the audit entry. */
  by: EventBy;
}) {
  const { cardId, restaurantId, userId, rewardId, by } = input;

  const outcome = await db.transaction(async (tx) => {
    const { card, program } = await lockCardForUpdate(tx, cardId, restaurantId);
    assertCardUsable(card);

    let reward: ResolvedReward;
    if (rewardId) {
      const [r] = await tx
        .select()
        .from(loyaltyRewards)
        .where(and(eq(loyaltyRewards.id, rewardId), eq(loyaltyRewards.programId, program.id)))
        .limit(1);
      if (!r) throw new LoyaltyWriteError(404, "Belohnung nicht gefunden");
      if (!r.active) throw new LoyaltyWriteError(409, "Belohnung ist deaktiviert");
      const nowMs = Date.now();
      if (r.validFrom && new Date(r.validFrom).getTime() > nowMs) {
        throw new LoyaltyWriteError(409, "Belohnung ist noch nicht gültig");
      }
      if (r.validUntil && new Date(r.validUntil).getTime() < nowMs) {
        throw new LoyaltyWriteError(409, "Belohnung ist nicht mehr gültig");
      }

      if (r.maxPerCard > 0) {
        const [perCard] = await tx
          .select({ n: count() })
          .from(loyaltyTransactions)
          .where(
            and(
              eq(loyaltyTransactions.cardId, cardId),
              eq(loyaltyTransactions.type, "redeem"),
              eq(loyaltyTransactions.note, r.title),
            ),
          );
        if ((perCard?.n ?? 0) >= r.maxPerCard) {
          throw new LoyaltyWriteError(409, "Belohnung wurde auf dieser Karte bereits maximal eingelöst");
        }
      }
      if (r.maxRedemptions !== null) {
        const [total] = await tx
          .select({ n: count() })
          .from(loyaltyTransactions)
          .innerJoin(loyaltyCards, eq(loyaltyTransactions.cardId, loyaltyCards.id))
          .where(
            and(
              eq(loyaltyCards.programId, program.id),
              eq(loyaltyTransactions.type, "redeem"),
              eq(loyaltyTransactions.note, r.title),
            ),
          );
        if ((total?.n ?? 0) >= r.maxRedemptions) {
          throw new LoyaltyWriteError(409, "Belohnung ist vergriffen");
        }
      }

      reward = { id: r.id, title: r.title, cost: Math.max(0, r.cost) };
    } else {
      reward = {
        id: null,
        title: program.rewardTitle?.trim() || "Belohnung",
        cost: program.mode === "stamp" ? program.stampsRequired : program.rewardPointsCost,
      };
    }

    const isStamp = program.mode === "stamp";
    const before = isStamp ? card.stampCount : card.pointsBalance;
    if (before < reward.cost) {
      throw new LoyaltyWriteError(
        409,
        `Nicht genügend ${unitPlural(program)} (${before} / ${reward.cost})`,
      );
    }

    const delta = computeDelta(program, before, reward);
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
    if (!next) throw new LoyaltyWriteError(409, "Karte ist nicht aktiv");

    const after = isStamp ? next.stampCount : next.pointsBalance;
    const appliedDelta = after - before;

    await tx.insert(loyaltyTransactions).values({
      cardId,
      userId,
      type: "redeem",
      delta: appliedDelta,
      note: reward.title,
    });

    const [holder] = await tx
      .select({ firstName: guests.firstName, lastName: guests.lastName })
      .from(guests)
      .where(eq(guests.id, next.guestId))
      .limit(1);
    // The balance stays as it is when the programme does not deduct on
    // redemption: the entry is written anyway, without a diff.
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

  return {
    ...outcome.card,
    appliedDelta: outcome.appliedDelta,
    reward: { id: outcome.reward.id, title: outcome.reward.title },
  };
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("loyalty.redeem");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;
  const { id } = await params;

  const body = await req.json().catch(() => ({}));
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) {
    return Response.json({ error: "Invalid payload", issues: parsed.error.issues }, { status: 400 });
  }

  try {
    // The key is scoped to the restaurant and this route, so a retry can
    // only ever be answered with the caller's own earlier result.
    const scopedKey = parsed.data.idempotencyKey
      ? `${restaurantId}:redeem:${parsed.data.idempotencyKey}`
      : undefined;
    const result = await withIdempotency(id, scopedKey, () =>
      applyRedeem({
        cardId: id,
        restaurantId,
        userId: ctx.user.id,
        rewardId: parsed.data.rewardId ?? null,
        by: ctx,
      }),
    );
    return Response.json(result);
  } catch (err) {
    const res = loyaltyWriteErrorResponse(err);
    if (res) return res;
    throw err;
  }
}
