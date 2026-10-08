import { db } from "@/lib/db";
import { guests, loyaltyCards, loyaltyTransactions } from "@/lib/db/schema";
import { and, count, desc, eq, gt, gte, sql } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import type { RestaurantPermission } from "@/lib/permissions/catalogue";
import { markCardUpdatedAndNotify } from "@/lib/loyalty/apns";
import { withIdempotency } from "@/lib/loyalty/idempotency";
import {
  LoyaltyWriteError,
  assertCardUsable,
  lockCardForUpdate,
  loyaltyWriteErrorResponse,
} from "@/lib/loyalty/write-guards";
import { todayStr, zonedMidnight } from "@/lib/dates";
import { dispatchWebhook } from "@/lib/webhooks";
import { recordEvent, change, shortGuestName, type EventBy } from "@/lib/events";
import { z } from "zod";

// Hard cap on delta magnitude. Caps a compromised staff bearer to small
// per-call swings; legitimate redemptions of larger reward thresholds
// can be done in multiple calls or via the dashboard.
const MAX_DELTA = 100;

const adjustSchema = z.object({
  delta: z
    .number()
    .int()
    .min(-MAX_DELTA, `Delta must be >= -${MAX_DELTA}`)
    .max(MAX_DELTA, `Delta must be <= ${MAX_DELTA}`)
    .refine((n) => n !== 0, "Delta must be non-zero"),
  type: z.enum(["earn", "redeem", "adjust"]).optional(),
  note: z.string().max(500).optional(),
  // Client-generated key; a retry with the same key within 60s returns the
  // first result instead of writing twice (see lib/loyalty/idempotency.ts).
  idempotencyKey: z.string().min(1).max(128).optional(),
});

type AdjustType = "earn" | "redeem" | "adjust";

const KIND_PERMISSION: Record<AdjustType, RestaurantPermission> = {
  earn: "loyalty.stamp",
  redeem: "loyalty.redeem",
  adjust: "loyalty.adjust",
};

/**
 * What a request is, decided from the validated body and never taken from
 * the client as it stands: a client that could name the kind could pick
 * "adjust" to get around cooldown and daily limit.
 *   - a positive delta sent as "earn" or without a type is a stamp
 *   - a negative delta sent as "redeem" is a redemption
 *   - everything else is a manual correction
 */
function kindOf(delta: number, type: AdjustType | undefined): AdjustType {
  if (delta > 0 && (type === undefined || type === "earn")) return "earn";
  if (delta < 0 && type === "redeem") return "redeem";
  return "adjust";
}

interface AdjustInput {
  cardId: string;
  restaurantId: string;
  userId: string;
  delta: number;
  type: AdjustType;
  note: string | null;
  /** Who acts, for the audit entry. */
  by: EventBy;
}

const AUDIT_ACTION = {
  earn: "loyalty.stamped",
  redeem: "loyalty.redeemed",
  adjust: "loyalty.adjusted",
} as const;

/**
 * Atomic balance write: lock the card, enforce program rules, apply the
 * clamped delta with a single UPDATE and record the *applied* delta in the
 * ledger - all in one transaction.
 */
async function applyAdjust(input: AdjustInput) {
  const { cardId, restaurantId, userId, delta, type, note, by } = input;

  const outcome = await db.transaction(async (tx) => {
    const { card, program } = await lockCardForUpdate(tx, cardId, restaurantId);
    assertCardUsable(card);

    // Earning rules only apply to genuine earn events; "adjust" corrections
    // (which need loyalty.adjust) bypass cooldown / daily limits.
    if (delta > 0 && type === "earn") {
      if (program.earnCooldownMinutes > 0) {
        const [last] = await tx
          .select({ createdAt: loyaltyTransactions.createdAt })
          .from(loyaltyTransactions)
          .where(and(eq(loyaltyTransactions.cardId, cardId), gt(loyaltyTransactions.delta, 0)))
          .orderBy(desc(loyaltyTransactions.createdAt))
          .limit(1);
        if (last) {
          const cooldownMs = program.earnCooldownMinutes * 60_000;
          const elapsed = Date.now() - new Date(last.createdAt).getTime();
          if (elapsed < cooldownMs) {
            const remainingMin = Math.max(1, Math.ceil((cooldownMs - elapsed) / 60_000));
            throw new LoyaltyWriteError(
              409,
              `Cooldown aktiv - nächste Gutschrift in ${remainingMin} Min. möglich`,
            );
          }
        }
      }

      // "Max. pro Tag" counts earn events per restaurant-local calendar day.
      if (program.maxEarnPerDay > 0) {
        const dayStart = zonedMidnight(todayStr());
        const [agg] = await tx
          .select({ n: count() })
          .from(loyaltyTransactions)
          .where(
            and(
              eq(loyaltyTransactions.cardId, cardId),
              eq(loyaltyTransactions.type, "earn"),
              gt(loyaltyTransactions.delta, 0),
              gte(loyaltyTransactions.createdAt, dayStart),
            ),
          );
        if ((agg?.n ?? 0) >= program.maxEarnPerDay) {
          throw new LoyaltyWriteError(409, "Tageslimit für Gutschriften auf dieser Karte erreicht");
        }
      }
    }

    const isStamp = program.mode === "stamp";
    const before = isStamp ? card.stampCount : card.pointsBalance;
    const now = new Date();

    const [next] = await tx
      .update(loyaltyCards)
      .set({
        ...(isStamp
          ? { stampCount: sql`GREATEST(0, ${loyaltyCards.stampCount} + ${delta}::int)` }
          : { pointsBalance: sql`GREATEST(0, ${loyaltyCards.pointsBalance} + ${delta}::int)` }),
        ...(type === "redeem" && delta < 0
          ? { redeemedCount: sql`${loyaltyCards.redeemedCount} + 1` }
          : {}),
        lastUsedAt: now,
        updatedAt: now,
      })
      .where(and(eq(loyaltyCards.id, cardId), eq(loyaltyCards.status, "active")))
      .returning();
    if (!next) throw new LoyaltyWriteError(409, "Karte ist nicht aktiv");

    const after = isStamp ? next.stampCount : next.pointsBalance;
    const appliedDelta = after - before;
    if (appliedDelta === 0) {
      // Clamped to zero - nothing to book; roll back so no ledger row is written.
      throw new LoyaltyWriteError(409, "Nicht genügend Guthaben auf der Karte");
    }

    await tx.insert(loyaltyTransactions).values({
      cardId,
      userId,
      type,
      delta: appliedDelta,
      note,
    });

    const [holder] = await tx
      .select({ firstName: guests.firstName, lastName: guests.lastName })
      .from(guests)
      .where(eq(guests.id, next.guestId))
      .limit(1);
    await recordEvent(
      by,
      {
        action: AUDIT_ACTION[type],
        entity: { type: "loyalty_card", id: cardId, label: shortGuestName(holder) },
        changes: [
          ...change("balance", before, after),
          // The reason staff gave for a manual correction, kept short.
          ...(type === "adjust" && note ? change("reason", null, note.slice(0, 120)) : []),
        ],
      },
      tx,
    );

    return { card: next, appliedDelta };
  });

  // updatedAt already moved inside the transaction; the hook pushes APNs and
  // re-syncs the Google Wallet object.
  void markCardUpdatedAndNotify(cardId);

  if (type === "earn") {
    dispatchWebhook({
      restaurantId,
      event: "loyalty.stamp.added",
      data: { card: outcome.card, delta: outcome.appliedDelta },
    });
  } else if (type === "redeem") {
    dispatchWebhook({
      restaurantId,
      event: "loyalty.reward.redeemed",
      data: { card: outcome.card, delta: outcome.appliedDelta },
    });
  }

  return { ...outcome.card, appliedDelta: outcome.appliedDelta };
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize(["loyalty.stamp", "loyalty.redeem", "loyalty.adjust"]);
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;
  const { id } = await params;

  const body = await req.json().catch(() => null);
  const parsed = adjustSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Invalid payload", issues: parsed.error.issues }, { status: 400 });
  }

  const { delta, note, idempotencyKey } = parsed.data;
  const type = kindOf(delta, parsed.data.type);
  const denied = await ctx.require(KIND_PERMISSION[type]);
  if (denied) return denied;

  try {
    // The key is scoped to the restaurant and this route, so a retry can
    // only ever be answered with the caller's own earlier result.
    const scopedKey = idempotencyKey ? `${restaurantId}:adjust:${idempotencyKey}` : undefined;
    const result = await withIdempotency(id, scopedKey, () =>
      applyAdjust({
        cardId: id,
        restaurantId,
        userId: ctx.user.id,
        delta,
        type,
        note: note ?? null,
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
