import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  guests,
  reservations,
  tables as tablesSchema,
  loyaltyCards,
  loyaltyPrograms,
} from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { requireRestaurantAuth, requireRole, STAFF_OPS_ROLES } from "@/lib/api-auth";
import { z } from "zod";
import { dispatchWebhook } from "@/lib/webhooks";

const guestUpdateSchema = z.object({
  firstName: z.string().min(1).optional(),
  lastName: z.string().min(1).optional(),
  phone: z.string().optional(),
  notes: z.string().nullable().optional(),
});

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const { id } = await params;

  const [guest] = await db
    .select()
    .from(guests)
    .where(and(eq(guests.id, id), eq(guests.restaurantId, restaurantId)))
    .limit(1);

  if (!guest) {
    return Response.json({ error: "Guest not found" }, { status: 404 });
  }

  const guestReservations = await db
    .select({
      reservation: reservations,
      table: tablesSchema,
    })
    .from(reservations)
    .leftJoin(tablesSchema, eq(reservations.tableId, tablesSchema.id))
    .where(eq(reservations.guestId, id))
    .orderBy(reservations.date);

  const [card] = await db
    .select({
      id: loyaltyCards.id,
      cardNumber: loyaltyCards.cardNumber,
      status: loyaltyCards.status,
      stampCount: loyaltyCards.stampCount,
      pointsBalance: loyaltyCards.pointsBalance,
      redeemedCount: loyaltyCards.redeemedCount,
      issuedAt: loyaltyCards.issuedAt,
      lastUsedAt: loyaltyCards.lastUsedAt,
      expiresAt: loyaltyCards.expiresAt,
      programId: loyaltyPrograms.id,
      programMode: loyaltyPrograms.mode,
      programStampsRequired: loyaltyPrograms.stampsRequired,
      programRewardPointsCost: loyaltyPrograms.rewardPointsCost,
      programRewardTitle: loyaltyPrograms.rewardTitle,
      programUnitNameSingular: loyaltyPrograms.unitNameSingular,
      programUnitNamePlural: loyaltyPrograms.unitNamePlural,
    })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .where(
      and(
        eq(loyaltyCards.guestId, id),
        eq(loyaltyPrograms.restaurantId, restaurantId),
      ),
    )
    .limit(1);

  const loyaltyCard = card
    ? {
        id: card.id,
        cardNumber: card.cardNumber,
        status: card.status,
        stampCount: card.stampCount,
        pointsBalance: card.pointsBalance,
        redeemedCount: card.redeemedCount,
        issuedAt: card.issuedAt,
        lastUsedAt: card.lastUsedAt,
        expiresAt: card.expiresAt,
        program: {
          id: card.programId,
          mode: card.programMode,
          stampsRequired: card.programStampsRequired,
          rewardPointsCost: card.programRewardPointsCost,
          rewardTitle: card.programRewardTitle,
          unitNameSingular: card.programUnitNameSingular,
          unitNamePlural: card.programUnitNamePlural,
        },
      }
    : null;

  return Response.json({
    ...guest,
    reservations: guestReservations.map((r) => ({
      ...r.reservation,
      table: r.table,
    })),
    loyaltyCard,
  });
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_OPS_ROLES);
  if (forbidden) return forbidden;

  const { id } = await params;
  const body = await request.json();

  const parsed = guestUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Ungültige Daten", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const [existing] = await db
    .select({ id: guests.id })
    .from(guests)
    .where(and(eq(guests.id, id), eq(guests.restaurantId, restaurantId)))
    .limit(1);

  if (!existing) {
    return Response.json({ error: "Guest not found" }, { status: 404 });
  }

  const [updated] = await db
    .update(guests)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(guests.id, id))
    .returning();

  dispatchWebhook({
    restaurantId,
    event: "guest.updated",
    data: { guest: updated },
  });

  return Response.json(updated);
}
