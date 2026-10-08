import { authorize, notFound } from "@/lib/permissions/authorize";
import { isUuid } from "@/lib/loyalty/card-state";
import { withIdempotency } from "@/lib/loyalty/idempotency";
import { CARD_NOT_FOUND, unreadableBodyResponse, validationResponse } from "@/lib/loyalty/messages";
import { applyRedeem } from "@/lib/loyalty/redeem";
import { findCardById } from "@/lib/loyalty/staff-view";
import { loyaltyWriteErrorResponse } from "@/lib/loyalty/write-guards";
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
 * The rules and the write live in lib/loyalty/redeem.ts (`applyRedeem`): one
 * transaction with the card locked FOR UPDATE, the card must be active and
 * not expired, the reward must belong to the programme, be active, inside
 * its validity and below its limits, and the balance must cover it.
 */
const schema = z.object({
  rewardId: z.string().nullable().optional(),
  idempotencyKey: z.string().min(1).max(128).optional(),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("loyalty.redeem");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;
  const { id } = await params;

  // An empty body redeems the main reward; a body that is not JSON is refused.
  const text = await req.text();
  let body: unknown = {};
  if (text.trim()) {
    try {
      body = JSON.parse(text);
    } catch {
      return unreadableBodyResponse();
    }
  }
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) return validationResponse(parsed.error.issues, { rewardId: "Belohnung" });

  // Looked up before the idempotency key is claimed: the key table points at
  // the card, so a key for a card that does not exist cannot be stored.
  if (!isUuid(id) || !(await findCardById(restaurantId, id))) return notFound(CARD_NOT_FOUND);
  const rewardId = parsed.data.rewardId ?? null;
  if (rewardId !== null && !isUuid(rewardId)) return notFound("Diese Belohnung gibt es nicht (mehr).");

  try {
    // The key is scoped to the restaurant and this route, so a retry can
    // only ever be answered with the caller's own earlier result.
    const scopedKey = parsed.data.idempotencyKey
      ? `${restaurantId}:redeem:${parsed.data.idempotencyKey}`
      : undefined;
    const result = await withIdempotency(id, scopedKey, () =>
      applyRedeem({ cardId: id, restaurantId, userId: ctx.user.id, rewardId, by: ctx }),
    );
    return Response.json(result);
  } catch (err) {
    const res = loyaltyWriteErrorResponse(err);
    if (res) return res;
    throw err;
  }
}
