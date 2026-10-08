import { db } from "@/lib/db";
import { guests, loyaltyCards, loyaltyTransactions } from "@/lib/db/schema";
import { and, count, desc, eq, gt, gte, sql } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
import type { RestaurantPermission } from "@/lib/permissions/catalogue";
import { markCardUpdatedAndNotify } from "@/lib/loyalty/apns";
import { cardFields } from "@/lib/loyalty/card-fields";
import {
  MAX_POINTS_BALANCE,
  MAX_STAMP_BALANCE,
  cardBalance,
  isUuid,
  maxCorrection,
  visitAmount,
} from "@/lib/loyalty/card-state";
import { withIdempotency } from "@/lib/loyalty/idempotency";
import { CARD_NOT_FOUND, unreadableBodyResponse, validationResponse } from "@/lib/loyalty/messages";
import { applyRedeem } from "@/lib/loyalty/redeem";
import { findCardById } from "@/lib/loyalty/staff-view";
import { unitPlural } from "@/lib/loyalty/units";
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

// The widest a single call may go; the real limits depend on what the call
// is (see below) and are checked once the programme is known.
const MAX_DELTA = 1_000_000;

const adjustSchema = z.object({
  delta: z
    .number()
    .int()
    .min(-MAX_DELTA)
    .max(MAX_DELTA)
    .refine((n) => n !== 0, "Bitte eine Anzahl ungleich 0 angeben."),
  type: z.enum(["earn", "redeem", "adjust"]).optional(),
  note: z.string().max(500).optional(),
  // Client-generated key; a retry with the same key returns the first result
  // instead of writing twice (see lib/loyalty/idempotency.ts).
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
 *
 * The permission is not the whole rule, the amount belongs to it:
 *   - A stamp is one visit: one stamp, or the programme's "Punkte pro
 *     Besuch". More than that in one call is a correction and needs
 *     `loyalty.adjust` on top; it then bypasses cooldown and daily limit
 *     like any correction and is booked as one.
 *   - A redemption costs what the main reward costs and goes through the
 *     same code as the redeem route (lib/loyalty/redeem.ts). Any other
 *     amount is refused: taking points off a card without a reward is a
 *     correction.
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
  type: "earn" | "adjust";
  note: string | null;
  /** Who acts, for the audit entry. */
  by: EventBy;
}

const AUDIT_ACTION = {
  earn: "loyalty.stamped",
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

    // Earning rules only apply to genuine earn events; corrections (which
    // need loyalty.adjust) bypass cooldown / daily limits.
    if (type === "earn") {
      if (!program.active) {
        throw new LoyaltyWriteError(
          409,
          "Das Treueprogramm ist ausgeschaltet. Gutschriften sind erst wieder möglich, wenn es eingeschaltet ist.",
        );
      }
      if (program.earnCooldownMinutes > 0) {
        // Only credits count: a correction made a minute ago is no visit.
        const [last] = await tx
          .select({ createdAt: loyaltyTransactions.createdAt })
          .from(loyaltyTransactions)
          .where(
            and(
              eq(loyaltyTransactions.cardId, cardId),
              eq(loyaltyTransactions.type, "earn"),
              gt(loyaltyTransactions.delta, 0),
            ),
          )
          .orderBy(desc(loyaltyTransactions.createdAt))
          .limit(1);
        if (last) {
          const cooldownMs = program.earnCooldownMinutes * 60_000;
          const elapsed = Date.now() - new Date(last.createdAt).getTime();
          if (elapsed < cooldownMs) {
            const remainingMin = Math.max(1, Math.ceil((cooldownMs - elapsed) / 60_000));
            throw new LoyaltyWriteError(
              409,
              `Diese Karte hat gerade erst eine Gutschrift bekommen. Die nächste ist in ${remainingMin} Min. möglich.`,
            );
          }
        }
      }

      // "Gutschriften pro Tag" counts earn events per restaurant-local calendar day.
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
          throw new LoyaltyWriteError(
            409,
            program.maxEarnPerDay === 1
              ? "Diese Karte hat heute schon eine Gutschrift bekommen."
              : `Diese Karte hat heute schon ${program.maxEarnPerDay} Gutschriften bekommen (Höchstzahl pro Tag).`,
          );
        }
      }
    }

    const isStamp = program.mode === "stamp";
    const before = cardBalance(card, program);
    const ceiling = isStamp ? MAX_STAMP_BALANCE : MAX_POINTS_BALANCE;
    if (delta > 0 && before + delta > ceiling) {
      throw new LoyaltyWriteError(
        409,
        `Mehr als ${ceiling.toLocaleString("de-DE")} ${unitPlural(program)} passen nicht auf eine Karte.`,
      );
    }
    const now = new Date();

    const [next] = await tx
      .update(loyaltyCards)
      .set({
        ...(isStamp
          ? { stampCount: sql`GREATEST(0, ${loyaltyCards.stampCount} + ${delta}::int)` }
          : { pointsBalance: sql`GREATEST(0, ${loyaltyCards.pointsBalance} + ${delta}::int)` }),
        lastUsedAt: now,
        updatedAt: now,
      })
      .where(and(eq(loyaltyCards.id, cardId), eq(loyaltyCards.status, "active")))
      .returning();
    if (!next) throw new LoyaltyWriteError(409, "Diese Karte ist nicht aktiv.");

    const after = cardBalance(next, program);
    const appliedDelta = after - before;
    if (appliedDelta === 0) {
      // Clamped to zero - nothing to book; roll back so no ledger row is written.
      throw new LoyaltyWriteError(409, "Auf dieser Karte ist kein Guthaben, das abgezogen werden könnte.");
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
  }

  // The answer never carries the QR token or the wallet ids of the card.
  return { ...cardFields(outcome.card), appliedDelta: outcome.appliedDelta };
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize(["loyalty.stamp", "loyalty.redeem", "loyalty.adjust"]);
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;
  const { id } = await params;

  const body: unknown = await req.json().catch(() => undefined);
  if (body === undefined) return unreadableBodyResponse();
  const parsed = adjustSchema.safeParse(body);
  if (!parsed.success) {
    return validationResponse(parsed.error.issues, { delta: "Anzahl", note: "Grund", type: "Art" });
  }

  const { delta, note, idempotencyKey } = parsed.data;
  let type = kindOf(delta, parsed.data.type);
  const denied = await ctx.require(KIND_PERMISSION[type]);
  if (denied) return denied;

  const row = isUuid(id) ? await findCardById(restaurantId, id) : null;
  if (!row) return notFound(CARD_NOT_FOUND);
  const { program } = row;
  const unit = unitPlural(program);

  if (type === "earn") {
    const perVisit = visitAmount(program);
    if (delta > perVisit) {
      // More than one visit's worth is a correction.
      const refused = await ctx.require("loyalty.adjust");
      if (refused) {
        return Response.json(
          {
            error: `Pro Besuch können Sie ${perVisit} ${unit} gutschreiben. Für mehr auf einmal fehlt Ihnen die Berechtigung „Guthaben korrigieren“.`,
            code: "FORBIDDEN",
            permission: "loyalty.adjust",
          },
          { status: 403 },
        );
      }
      type = "adjust";
    }
  }
  if (type === "adjust" && Math.abs(delta) > maxCorrection(program)) {
    const max = maxCorrection(program).toLocaleString("de-DE");
    return Response.json(
      {
        error: `Anzahl: höchstens ${max} ${unit} pro Korrektur.`,
        code: "VALIDATION_FAILED",
        errors: { delta: `Höchstens ${max} ${unit} pro Korrektur.` },
      },
      { status: 400 },
    );
  }

  try {
    // The key is scoped to the restaurant and this route, so a retry can
    // only ever be answered with the caller's own earlier result.
    const scopedKey = idempotencyKey ? `${restaurantId}:adjust:${idempotencyKey}` : undefined;
    const result = await withIdempotency(id, scopedKey, () =>
      type === "redeem"
        ? applyRedeem({
            cardId: id,
            restaurantId,
            userId: ctx.user.id,
            rewardId: null,
            expectedCost: -delta,
            by: ctx,
          })
        : applyAdjust({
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
