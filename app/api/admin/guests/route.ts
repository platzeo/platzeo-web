import { db } from "@/lib/db";
import {
  guests,
  reservations,
  loyaltyCards,
  loyaltyPrograms,
} from "@/lib/db/schema";
import { and, eq, ne, notLike, sql } from "drizzle-orm";
import { type NextRequest } from "next/server";
import { authorize } from "@/lib/permissions/authorize";
import { searchGuests } from "@/lib/guests/search";
import { DELETED_GUEST_EMAIL, WALKIN_GUEST_EMAIL, isPlaceholderEmail } from "@/lib/guest-placeholder";

export async function GET(request: NextRequest) {
  const ctx = await authorize("guests.read");
  if (ctx instanceof Response) return ctx;

  // `?q=`: the few guests that match what is being typed, for the reservation form.
  const q = request.nextUrl.searchParams.get("q");
  if (q !== null) return Response.json(await searchGuests(ctx.restaurantId, q));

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
        // Written out with table names: inside a subquery drizzle renders
        // the columns unqualified, and "id" would then be the reservation's.
        reservationCount: sql<number>`(select count(*)::int from reservations r where r.guest_id = guests.id)`,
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
      vip: guests.vip,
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
    .where(
      and(
        eq(guests.restaurantId, ctx.restaurantId),
        // Not people: the row all walk-ins share, the row deleted guests
        // leave their reservations to, and the one-per-visit walk-in rows
        // of older versions. Told by the address, so the shared rows stay
        // out of the list whatever reservations they hold.
        ne(guests.email, WALKIN_GUEST_EMAIL),
        ne(guests.email, DELETED_GUEST_EMAIL),
        notLike(guests.email, "%@walkin.platzeo.de"),
      ),
    )
    .groupBy(guests.id)
    .orderBy(guests.lastName, guests.firstName);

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
