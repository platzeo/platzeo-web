import { db } from "@/lib/db";
import { loyaltyRewards } from "@/lib/db/schema";
import { asc, eq } from "drizzle-orm";
import { requireRestaurantAuth, requireRole, STAFF_ADMIN_ROLES } from "@/lib/api-auth";
import { ensureLoyaltyProgram } from "@/lib/loyalty/issuance";
import { z } from "zod";

const createSchema = z.object({
  title: z.string().min(1).max(200),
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
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const program = await ensureLoyaltyProgram(restaurantId);
  const rows = await db
    .select()
    .from(loyaltyRewards)
    .where(eq(loyaltyRewards.programId, program.id))
    .orderBy(asc(loyaltyRewards.sortOrder), asc(loyaltyRewards.createdAt));
  return Response.json(rows);
}

export async function POST(req: Request) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_ADMIN_ROLES);
  if (forbidden) return forbidden;

  const body = await req.json();
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Invalid payload", issues: parsed.error.issues }, { status: 400 });
  }

  const program = await ensureLoyaltyProgram(restaurantId);

  const [row] = await db
    .insert(loyaltyRewards)
    .values({
      programId: program.id,
      title: parsed.data.title,
      description: parsed.data.description ?? null,
      kind: parsed.data.kind,
      cost: parsed.data.cost,
      couponCode: parsed.data.couponCode ?? null,
      couponType: parsed.data.couponType ?? null,
      couponValue: parsed.data.couponValue,
      maxRedemptions: parsed.data.maxRedemptions ?? null,
      maxPerCard: parsed.data.maxPerCard,
      validFrom: parsed.data.validFrom ? new Date(parsed.data.validFrom) : null,
      validUntil: parsed.data.validUntil ? new Date(parsed.data.validUntil) : null,
      active: parsed.data.active,
      sortOrder: parsed.data.sortOrder,
      imageUrl: parsed.data.imageUrl ?? null,
    })
    .returning();

  return Response.json(row, { status: 201 });
}
