import { db } from "@/lib/db";
import {
  guests,
  reservations,
  loyaltyCards,
  loyaltyPrograms,
} from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { type NextRequest } from "next/server";
import { authorize } from "@/lib/permissions/authorize";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";

export async function GET(request: NextRequest) {
  const ctx = await authorize("guests.read");
  if (ctx instanceof Response) return ctx;

  // `?email=`: the guest with exactly this address, for the reservation
  // form ("this address belongs to …"). An empty list when there is none.
  const lookup = request.nextUrl.searchParams.get("email");
  if (lookup !== null) {
    const email = lookup.trim().toLowerCase();
    if (!email || isPlaceholderEmail(email)) return Response.json([]);
    const found = await db
      .select({
        id: guests.id,
        firstName: guests.firstName,
        lastName: guests.lastName,
        email: guests.email,
        phone: guests.phone,
        noShowCount: guests.noShowCount,
        reservationCount: sql<number>`(select count(*)::int from ${reservations} where ${reservations.guestId} = ${guests.id})`,
      })
      .from(guests)
      .where(and(eq(guests.restaurantId, ctx.restaurantId), eq(guests.email, email)))
      .limit(1);
    return Response.json(found);
  }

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
