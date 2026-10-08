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
import { authorize, notFound } from "@/lib/permissions/authorize";
import { z } from "zod";
import { dispatchWebhook } from "@/lib/webhooks";
import { recordEvent, touched, shortGuestName } from "@/lib/events";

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
  const ctx = await authorize("guests.read");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;

  const [guest] = await db
    .select()
    .from(guests)
    .where(and(eq(guests.id, id), eq(guests.restaurantId, ctx.restaurantId)))
    .limit(1);

  if (!guest) {
    return notFound("Guest not found");
  }

  const guestReservations = await db
    .select({
      reservation: reservations,
      table: tablesSchema,
    })
    .from(reservations)
    .leftJoin(
      tablesSchema,
      and(
        eq(reservations.tableId, tablesSchema.id),
        eq(tablesSchema.restaurantId, ctx.restaurantId),
      ),
    )
    .where(
      and(
        eq(reservations.guestId, guest.id),
        eq(reservations.restaurantId, ctx.restaurantId),
      ),
    )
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
        eq(loyaltyPrograms.restaurantId, ctx.restaurantId),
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
  const ctx = await authorize("guests.update");
  if (ctx instanceof Response) return ctx;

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
    .select({
      id: guests.id,
      // For the audit entry: which of these changed.
      firstName: guests.firstName,
      lastName: guests.lastName,
      phone: guests.phone,
      notes: guests.notes,
    })
    .from(guests)
    .where(and(eq(guests.id, id), eq(guests.restaurantId, ctx.restaurantId)))
    .limit(1);

  if (!existing) {
    return notFound("Guest not found");
  }

  const [updated] = await db
    .update(guests)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(and(eq(guests.id, id), eq(guests.restaurantId, ctx.restaurantId)))
    .returning();

  // Personal data: the entry says which fields changed, never their content.
  if (updated) {
    await recordEvent(ctx, {
      action: "guest.updated",
      entity: { type: "guest", id: updated.id, label: shortGuestName(updated) },
      changes: touched(existing, updated, ["firstName", "lastName", "phone", "notes"]),
    });
  }

  dispatchWebhook({
    restaurantId: ctx.restaurantId,
    event: "guest.updated",
    data: { guest: updated },
  });

  return Response.json(updated);
}
