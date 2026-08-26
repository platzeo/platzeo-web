import { db } from "@/lib/db";
import {
  loyaltyCards,
  loyaltyPrograms,
  loyaltyTransactions,
} from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { requireRestaurantAuth, requireRole, STAFF_OPS_ROLES } from "@/lib/api-auth";
import { notifyApplePassUpdate } from "@/lib/loyalty/apns";
import { dispatchWebhook } from "@/lib/webhooks";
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
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_OPS_ROLES);
  if (forbidden) return forbidden;
  const { id } = await params;

  const body = await req.json();
  const parsed = adjustSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Invalid payload", issues: parsed.error.issues }, { status: 400 });
  }

  const [row] = await db
    .select({ card: loyaltyCards, program: loyaltyPrograms })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .where(and(eq(loyaltyCards.id, id), eq(loyaltyPrograms.restaurantId, restaurantId)))
    .limit(1);
  if (!row) return Response.json({ error: "Not found" }, { status: 404 });

  const { card, program } = row;
  const type = parsed.data.type ?? (parsed.data.delta > 0 ? "earn" : "redeem");

  const patch: Record<string, unknown> = { updatedAt: new Date(), lastUsedAt: new Date() };
  if (program.mode === "stamp") {
    const next = Math.max(0, (card.stampCount ?? 0) + parsed.data.delta);
    patch.stampCount = next;
  } else {
    const next = Math.max(0, (card.pointsBalance ?? 0) + parsed.data.delta);
    patch.pointsBalance = next;
  }
  if (type === "redeem" && parsed.data.delta < 0) {
    patch.redeemedCount = (card.redeemedCount ?? 0) + 1;
  }

  const [updated] = await db
    .update(loyaltyCards)
    .set(patch)
    .where(eq(loyaltyCards.id, id))
    .returning();

  await db.insert(loyaltyTransactions).values({
    cardId: id,
    userId: user.id,
    type,
    delta: parsed.data.delta,
    note: parsed.data.note ?? null,
  });

  // The loyaltyCards update above already bumped updatedAt, so the web
  // service will see a new tag on next poll - just ping APNs so Wallet polls.
  void notifyApplePassUpdate(id);

  if (type === "earn") {
    dispatchWebhook({
      restaurantId,
      event: "loyalty.stamp.added",
      data: { card: updated, delta: parsed.data.delta },
    });
  } else if (type === "redeem") {
    dispatchWebhook({
      restaurantId,
      event: "loyalty.reward.redeemed",
      data: { card: updated, delta: parsed.data.delta },
    });
  }

  return Response.json(updated);
}
