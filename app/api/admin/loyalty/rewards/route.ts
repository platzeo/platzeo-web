import { db } from "@/lib/db";
import { loyaltyRewards } from "@/lib/db/schema";
import { asc, eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { ensureLoyaltyProgram, readLoyaltyProgram } from "@/lib/loyalty/issuance";
import { recordEvent, initial } from "@/lib/events";
import { isUniqueViolation, unreadableBodyResponse, validationResponse } from "@/lib/loyalty/messages";
import {
  REWARD_LABELS,
  couponCodeTaken,
  duplicateCouponResponse,
  normaliseCouponCode,
  rewardRuleResponse,
} from "@/lib/loyalty/reward-rules";
import { z } from "zod";

const createSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(2000).nullable().optional(),
  kind: z.enum(["threshold", "points_cost", "coupon"]).default("points_cost"),
  cost: z.number().int().min(0).max(1_000_000).default(0),
  couponCode: z.string().max(32).nullable().optional(),
  couponType: z.enum(["percent", "fixed_cents", "free_item", "custom"]).nullable().optional(),
  couponValue: z.number().int().min(0).max(1_000_000).default(0),
  maxRedemptions: z.number().int().min(1).max(1_000_000).nullable().optional(),
  maxPerCard: z.number().int().min(1).max(1000).default(1),
  validFrom: z.string().datetime().nullable().optional(),
  validUntil: z.string().datetime().nullable().optional(),
  active: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(10000).default(0),
  imageUrl: z.string().max(1000).nullable().optional(),
});

export async function GET() {
  const ctx = await authorize("loyalty.read");
  if (ctx instanceof Response) return ctx;

  const program = await readLoyaltyProgram(ctx.restaurantId); // a read never creates the programme row
  const rows = await db
    .select()
    .from(loyaltyRewards)
    .where(eq(loyaltyRewards.programId, program.id))
    .orderBy(asc(loyaltyRewards.sortOrder), asc(loyaltyRewards.createdAt));
  return Response.json(rows);
}

export async function POST(req: Request) {
  const ctx = await authorize("loyalty.manage");
  if (ctx instanceof Response) return ctx;

  const body: unknown = await req.json().catch(() => undefined);
  if (body === undefined) return unreadableBodyResponse();
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) return validationResponse(parsed.error.issues, REWARD_LABELS);

  const program = await ensureLoyaltyProgram(ctx.restaurantId);

  // An empty code is no code: two rewards without one do not clash.
  const couponCode = normaliseCouponCode(parsed.data.couponCode);
  const validFrom = parsed.data.validFrom ? new Date(parsed.data.validFrom) : null;
  const validUntil = parsed.data.validUntil ? new Date(parsed.data.validUntil) : null;
  const refused = rewardRuleResponse({
    kind: parsed.data.kind,
    couponCode,
    couponType: parsed.data.couponType ?? null,
    couponValue: parsed.data.couponValue,
    validFrom,
    validUntil,
  });
  if (refused) return refused;
  if (await couponCodeTaken(program.id, couponCode)) return duplicateCouponResponse();

  let row: typeof loyaltyRewards.$inferSelect;
  try {
    [row] = await db
      .insert(loyaltyRewards)
      .values({
        programId: program.id,
        title: parsed.data.title,
        description: parsed.data.description ?? null,
        kind: parsed.data.kind,
        cost: parsed.data.cost,
        couponCode,
        couponType: parsed.data.couponType ?? null,
        couponValue: parsed.data.couponValue,
        maxRedemptions: parsed.data.maxRedemptions ?? null,
        maxPerCard: parsed.data.maxPerCard,
        validFrom,
        validUntil,
        active: parsed.data.active,
        sortOrder: parsed.data.sortOrder,
        imageUrl: parsed.data.imageUrl ?? null,
      })
      .returning();
  } catch (err) {
    // Two requests with the same code at the same moment: the index decides.
    if (isUniqueViolation(err)) return duplicateCouponResponse();
    throw err;
  }

  await recordEvent(ctx, {
    action: "loyalty.reward.created",
    entity: { type: "loyalty_reward", id: row.id, label: row.title },
    changes: initial(row, ["kind", "cost"]),
  });

  return Response.json(row, { status: 201 });
}
