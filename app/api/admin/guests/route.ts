import { db } from "@/lib/db";
import {
  guests,
  reservations,
  loyaltyCards,
  loyaltyPrograms,
} from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";

export async function GET() {
  const ctx = await authorize("guests.read");
  if (ctx instanceof Response) return ctx;

  const result = await db
    .select({
      id: guests.id,
      restaurantId: guests.restaurantId,
      firstName: guests.firstName,
      lastName: guests.lastName,
      email: guests.email,
      phone: guests.phone,
      notes: guests.notes,
      noShowCount: guests.noShowCount,
      createdAt: guests.createdAt,
      updatedAt: guests.updatedAt,
      reservationCount: sql<number>`count(${reservations.id})::int`,
      completedCount: sql<number>`coalesce(sum(case when ${reservations.status} in ('completed','seated') then 1 else 0 end), 0)::int`,
      totalGuests: sql<number>`coalesce(sum(${reservations.partySize}), 0)::int`,
      lastVisitAt: sql<
        string | null
      >`max(case when ${reservations.status} in ('completed','seated') then ${reservations.date} else null end)`,
    })
    .from(guests)
    .leftJoin(
      reservations,
      and(
        eq(guests.id, reservations.guestId),
        eq(reservations.restaurantId, ctx.restaurantId),
      ),
    )
    .where(eq(guests.restaurantId, ctx.restaurantId))
    .groupBy(guests.id)
    .having(
      sql`bool_or(${reservations.source} IS NULL OR ${reservations.source} <> 'walkin')`,
    )
    .orderBy(guests.lastName);

  const cards = await db
    .select({
      guestId: loyaltyCards.guestId,
      status: loyaltyCards.status,
      stampCount: loyaltyCards.stampCount,
      pointsBalance: loyaltyCards.pointsBalance,
      redeemedCount: loyaltyCards.redeemedCount,
      mode: loyaltyPrograms.mode,
      stampsRequired: loyaltyPrograms.stampsRequired,
      rewardPointsCost: loyaltyPrograms.rewardPointsCost,
    })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .where(eq(loyaltyPrograms.restaurantId, ctx.restaurantId));

  const cardByGuest = new Map(cards.map((c) => [c.guestId, c]));

  return Response.json(
    result.map((r) => {
      const c = cardByGuest.get(r.id);
      return {
        ...r,
        loyaltyCard: c
          ? {
              status: c.status,
              mode: c.mode,
              stampCount: c.stampCount,
              pointsBalance: c.pointsBalance,
              redeemedCount: c.redeemedCount,
              stampsRequired: c.stampsRequired,
              rewardPointsCost: c.rewardPointsCost,
            }
          : null,
      };
    }),
  );
}
