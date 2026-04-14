import { db } from "@/lib/db";
import { loyaltyCards, loyaltyPrograms, guests } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";
import { z } from "zod";

async function loadCard(id: string, restaurantId: string) {
  const [row] = await db
    .select({ card: loyaltyCards, program: loyaltyPrograms })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .where(and(eq(loyaltyCards.id, id), eq(loyaltyPrograms.restaurantId, restaurantId)))
    .limit(1);
  return row;
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const { id } = await params;

  const row = await loadCard(id, restaurantId);
  if (!row) return Response.json({ error: "Not found" }, { status: 404 });

  const [guest] = await db
    .select({ firstName: guests.firstName, lastName: guests.lastName, email: guests.email })
    .from(guests)
    .where(eq(guests.id, row.card.guestId))
    .limit(1);

  return Response.json({ ...row.card, guest });
}

const patchSchema = z.object({
  status: z.enum(["active", "blocked", "expired"]).optional(),
});

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const { id } = await params;

  const existing = await loadCard(id, restaurantId);
  if (!existing) return Response.json({ error: "Not found" }, { status: 404 });

  const body = await req.json();
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Invalid payload" }, { status: 400 });
  }

  const [updated] = await db
    .update(loyaltyCards)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(loyaltyCards.id, id))
    .returning();
  return Response.json(updated);
}
