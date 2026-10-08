import { db } from "@/lib/db";
import { loyaltyRewards } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { ensureLoyaltyProgram } from "@/lib/loyalty/issuance";
import { recordEvent, diff, touched } from "@/lib/events";
import { isUuid } from "@/lib/loyalty/card-state";
import {
  REWARD_NOT_FOUND,
  isUniqueViolation,
  unreadableBodyResponse,
  validationResponse,
} from "@/lib/loyalty/messages";
import {
  REWARD_LABELS,
  couponCodeTaken,
  duplicateCouponResponse,
  normaliseCouponCode,
  rewardRuleResponse,
} from "@/lib/loyalty/reward-rules";
import { z } from "zod";

// Long text, the image and the coupon code: recorded as changed, without values.
const TOUCHED_FIELDS = new Set(["description", "imageUrl", "couponCode"]);

interface RouteParams { params: Promise<{ id: string }>; }

const updateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(2000).nullable().optional(),
  kind: z.enum(["threshold", "points_cost", "coupon"]).optional(),
  cost: z.number().int().min(0).max(1_000_000).optional(),
  couponCode: z.string().max(32).nullable().optional(),
  couponType: z.enum(["percent", "fixed_cents", "free_item", "custom"]).nullable().optional(),
  couponValue: z.number().int().min(0).max(1_000_000).optional(),
  maxRedemptions: z.number().int().min(1).max(1_000_000).nullable().optional(),
  maxPerCard: z.number().int().min(1).max(1000).optional(),
  validFrom: z.string().datetime().nullable().optional(),
  validUntil: z.string().datetime().nullable().optional(),
  active: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(10000).optional(),
  imageUrl: z.string().max(1000).nullable().optional(),
});

async function loadProgramScope(restaurantId: string) {
  const program = await ensureLoyaltyProgram(restaurantId);
  return program.id;
}

export async function PATCH(req: Request, { params }: RouteParams) {
  const ctx = await authorize("loyalty.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  // Not a uuid: no reward has that id, and the database would refuse the query.
  if (!isUuid(id)) return notFound(REWARD_NOT_FOUND);
  const body: unknown = await req.json().catch(() => undefined);
  if (body === undefined) return unreadableBodyResponse();
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) return validationResponse(parsed.error.issues, REWARD_LABELS);

  const programId = await loadProgramScope(ctx.restaurantId);

  const patch: Record<string, unknown> = { updatedAt: new Date() };
  for (const [k, v] of Object.entries(parsed.data)) {
    if (v === undefined) continue;
    if (k === "validFrom" || k === "validUntil") {
      patch[k] = v ? new Date(v as string) : null;
    } else if (k === "couponCode") {
      // An empty code is no code: two rewards without one do not clash.
      patch[k] = normaliseCouponCode(v as string | null);
    } else {
      patch[k] = v;
    }
  }

  const [before] = await db
    .select()
    .from(loyaltyRewards)
    .where(and(eq(loyaltyRewards.id, id), eq(loyaltyRewards.programId, programId)))
    .limit(1);

  if (!before) return notFound(REWARD_NOT_FOUND);

  // Rules across fields, checked on what the reward will be afterwards.
  const next = { ...before, ...patch } as typeof before;
  const refused = rewardRuleResponse(next);
  if (refused) return refused;
  if ("couponCode" in patch && (await couponCodeTaken(programId, next.couponCode, id))) {
    return duplicateCouponResponse();
  }

  let row: typeof before | undefined;
  try {
    [row] = await db
      .update(loyaltyRewards)
      .set(patch)
      .where(and(eq(loyaltyRewards.id, id), eq(loyaltyRewards.programId, programId)))
      .returning();
  } catch (err) {
    // Two requests with the same code at the same moment: the index decides.
    if (isUniqueViolation(err)) return duplicateCouponResponse();
    throw err;
  }

  if (!row) return notFound(REWARD_NOT_FOUND);

  const fields = Object.keys(patch);
  await recordEvent(ctx, {
    action: "loyalty.reward.updated",
    entity: { type: "loyalty_reward", id: row.id, label: row.title },
    changes: [
      ...diff(before, row, fields.filter((f) => !TOUCHED_FIELDS.has(f))),
      ...touched(before, row, fields.filter((f) => TOUCHED_FIELDS.has(f))),
    ],
  });

  return Response.json(row);
}

export async function DELETE(_req: Request, { params }: RouteParams) {
  const ctx = await authorize("loyalty.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  if (!isUuid(id)) return notFound(REWARD_NOT_FOUND);
  const programId = await loadProgramScope(ctx.restaurantId);

  const [deleted] = await db
    .delete(loyaltyRewards)
    .where(and(eq(loyaltyRewards.id, id), eq(loyaltyRewards.programId, programId)))
    .returning({ id: loyaltyRewards.id, title: loyaltyRewards.title });

  // A reward of another restaurant is answered like one that does not exist.
  if (!deleted) return notFound(REWARD_NOT_FOUND);

  await recordEvent(ctx, {
    action: "loyalty.reward.deleted",
    entity: { type: "loyalty_reward", id: deleted.id, label: deleted.title },
  });

  return new Response(null, { status: 204 });
}
