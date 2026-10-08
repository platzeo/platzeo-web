import { db } from "@/lib/db";
import { loyaltyPrograms } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { ensureLoyaltyProgram } from "@/lib/loyalty/issuance";
import { recordEvent, diff, touched } from "@/lib/events";
import { z } from "zod";

// Texts, colours and images: the audit entry says that they changed, not how.
const TOUCHED_FIELDS = new Set([
  "rewardDescription",
  "terms",
  "primaryColor",
  "logoUrl",
  "heroUrl",
  "signupConsentText",
  "signupWelcomeMessage",
  "cardHeroMessage",
  "passTextColor",
  "passExtraInfo",
]);

export async function GET() {
  const ctx = await authorize("loyalty.read");
  if (ctx instanceof Response) return ctx;

  const program = await ensureLoyaltyProgram(ctx.restaurantId);
  return Response.json(program);
}

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

const updateSchema = z.object({
  active: z.boolean().optional(),
  mode: z.enum(["stamp", "points"]).optional(),
  stampsRequired: z.number().int().min(1).max(100).optional(),
  pointsPerVisit: z.number().int().min(0).max(10000).optional(),
  rewardTitle: z.string().max(200).optional(),
  rewardDescription: z.string().nullable().optional(),
  terms: z.string().nullable().optional(),
  expiryMonths: z.number().int().min(0).max(240).nullable().optional(),
  primaryColor: hexColor.nullable().optional(),
  logoUrl: z.string().nullable().optional(),
  heroUrl: z.string().nullable().optional(),

  // Earning
  earnMode: z.enum(["manual", "auto_on_reservation", "auto_on_completed"]).optional(),
  earnCooldownMinutes: z.number().int().min(0).max(24 * 60).optional(),
  minSpendCents: z.number().int().min(0).max(1_000_000).optional(),
  pointsPerEuro: z.string().regex(/^\d{1,3}(\.\d{1,2})?$/).nullable().optional(),
  maxEarnPerDay: z.number().int().min(1).max(50).optional(),
  welcomeBonus: z.number().int().min(0).max(1000).optional(),
  birthdayBonus: z.number().int().min(0).max(1000).optional(),

  // Redemption
  rewardAutoRedeem: z.boolean().optional(),
  rewardResetsProgress: z.boolean().optional(),
  rewardPointsCost: z.number().int().min(0).max(1_000_000).optional(),

  // Signup
  signupPublic: z.boolean().optional(),
  signupRequirePhone: z.boolean().optional(),
  signupRequireBirthday: z.boolean().optional(),
  signupConsentText: z.string().max(2000).nullable().optional(),
  signupWelcomeMessage: z.string().max(2000).nullable().optional(),

  // Lifecycle & notifications
  inactivityMonths: z.number().int().min(0).max(240).nullable().optional(),
  remindBeforeExpiryDays: z.number().int().min(0).max(365).optional(),
  notifyOnReward: z.boolean().optional(),
  notifyOnEarn: z.boolean().optional(),

  // Card/Wallet presentation
  cardHeroMessage: z.string().max(120).nullable().optional(),
  passTextColor: hexColor.nullable().optional(),
  passBackPhone: z.boolean().optional(),
  passBackWebsite: z.boolean().optional(),
  passBackInstagram: z.boolean().optional(),
  passExtraInfo: z.string().max(2000).nullable().optional(),

  // Custom unit naming
  unitNameSingular: z.string().max(40).nullable().optional(),
  unitNamePlural: z.string().max(40).nullable().optional(),
});

export async function PUT(req: Request) {
  const ctx = await authorize("loyalty.manage");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const body: unknown = await req.json().catch(() => null);
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Invalid payload", issues: parsed.error.issues }, { status: 400 });
  }

  const program = await ensureLoyaltyProgram(restaurantId);

  const [updated] = await db
    .update(loyaltyPrograms)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(and(eq(loyaltyPrograms.id, program.id), eq(loyaltyPrograms.restaurantId, restaurantId)))
    .returning();

  if (updated) {
    const fields = Object.keys(parsed.data);
    await recordEvent(ctx, {
      action: "loyalty.program.updated",
      entity: { type: "loyalty_program", id: updated.id },
      changes: [
        ...diff(program, updated, fields.filter((f) => !TOUCHED_FIELDS.has(f))),
        ...touched(program, updated, fields.filter((f) => TOUCHED_FIELDS.has(f))),
      ],
    });
  }

  return Response.json(updated);
}
