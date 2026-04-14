import { db } from "@/lib/db";
import { loyaltyPrograms } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";
import { ensureLoyaltyProgram } from "@/lib/loyalty/issuance";
import { z } from "zod";

export async function GET() {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const program = await ensureLoyaltyProgram(restaurantId);
  return Response.json(program);
}

const updateSchema = z.object({
  active: z.boolean().optional(),
  mode: z.enum(["stamp", "points"]).optional(),
  stampsRequired: z.number().int().min(1).max(100).optional(),
  pointsPerVisit: z.number().int().min(0).max(10000).optional(),
  rewardTitle: z.string().max(200).optional(),
  rewardDescription: z.string().nullable().optional(),
  terms: z.string().nullable().optional(),
  expiryMonths: z.number().int().min(0).max(240).nullable().optional(),
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
  logoUrl: z.string().nullable().optional(),
  heroUrl: z.string().nullable().optional(),
});

export async function PUT(req: Request) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const body = await req.json();
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Invalid payload", issues: parsed.error.issues }, { status: 400 });
  }

  const program = await ensureLoyaltyProgram(restaurantId);

  const [updated] = await db
    .update(loyaltyPrograms)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(loyaltyPrograms.id, program.id))
    .returning();

  return Response.json(updated);
}
