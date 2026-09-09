import { db } from "@/lib/db";
import { loyaltyRewards } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { requireRestaurantAuth, requireRole, STAFF_ADMIN_ROLES } from "@/lib/api-auth";
import { ensureLoyaltyProgram } from "@/lib/loyalty/issuance";
import { z } from "zod";

interface Ctx { params: Promise<{ id: string }>; }

const updateSchema = z.object({
  title: z.string().min(1).max(200).optional(),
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

export async function PATCH(req: Request, ctx: Ctx) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_ADMIN_ROLES);
  if (forbidden) return forbidden;

  const { id } = await ctx.params;
  const body = await req.json();
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Invalid payload", issues: parsed.error.issues }, { status: 400 });
  }

  const programId = await loadProgramScope(restaurantId);

  const patch: Record<string, unknown> = { updatedAt: new Date() };
  for (const [k, v] of Object.entries(parsed.data)) {
    if (v === undefined) continue;
    if (k === "validFrom" || k === "validUntil") {
      patch[k] = v ? new Date(v as string) : null;
    } else {
      patch[k] = v;
    }
  }

  const [row] = await db
    .update(loyaltyRewards)
    .set(patch)
    .where(and(eq(loyaltyRewards.id, id), eq(loyaltyRewards.programId, programId)))
    .returning();

  if (!row) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json(row);
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_ADMIN_ROLES);
  if (forbidden) return forbidden;

  const { id } = await ctx.params;
  const programId = await loadProgramScope(restaurantId);

  await db
    .delete(loyaltyRewards)
    .where(and(eq(loyaltyRewards.id, id), eq(loyaltyRewards.programId, programId)));

  return new Response(null, { status: 204 });
}
