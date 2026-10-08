/**
 * Collects everything a restaurant stores about one guest, for the export
 * (export-format.ts words it).
 *
 * How the records hang together (lib/db/schema.ts):
 *  - reservations, loyalty cards and activity bookings name the guest row;
 *  - event signups carry their own name and address and at most a guest
 *    account, so they belong to the guest when the address is the same or
 *    the account is.
 * Every query is limited to the restaurant.
 */
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  eventSignups,
  events,
  guests,
  loyaltyCards,
  loyaltyPrograms,
  loyaltyTransactions,
  reservations,
  resourceBookings,
  resources,
  restaurants,
  tables,
} from "@/lib/db/schema";
import { isPlaceholderEmail, isSharedGuestEmail } from "@/lib/guest-placeholder";
import type { GuestExport } from "./export-format";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An id that is not a UUID can not be a row; asking Postgres would be an error. */
export function isUuid(value: string): boolean {
  return UUID.test(value);
}

/**
 * The signups of a person in this restaurant's events: same address, or made
 * from the same guest account. A placeholder address matches nothing.
 */
export function signupsOfGuest(guest: { email: string; accountId: string | null }) {
  const byEmail = isPlaceholderEmail(guest.email)
    ? undefined
    : sql`lower(${eventSignups.email}) = ${guest.email.trim().toLowerCase()}`;
  const byAccount = guest.accountId ? eq(eventSignups.guestAccountId, guest.accountId) : undefined;
  if (!byEmail && !byAccount) return null;
  return byEmail && byAccount ? or(byEmail, byAccount)! : (byEmail ?? byAccount)!;
}

/** null: no such guest in this restaurant (or the row is not a person). */
export async function loadGuestExport(restaurantId: string, guestId: string): Promise<GuestExport | null> {
  if (!isUuid(guestId)) return null;

  const [guest] = await db
    .select()
    .from(guests)
    .where(and(eq(guests.id, guestId), eq(guests.restaurantId, restaurantId)))
    .limit(1);
  if (!guest || isSharedGuestEmail(guest.email)) return null;

  const [restaurant] = await db
    .select({ name: restaurants.name })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);

  const tableRows = await db
    .select({ id: tables.id, name: tables.name })
    .from(tables)
    .where(eq(tables.restaurantId, restaurantId));
  const tableName = new Map(tableRows.map((t) => [t.id, t.name]));

  const reservationRows = await db
    .select()
    .from(reservations)
    .where(and(eq(reservations.guestId, guest.id), eq(reservations.restaurantId, restaurantId)))
    .orderBy(desc(reservations.date), desc(reservations.time));

  const cardRows = await db
    .select({ card: loyaltyCards, mode: loyaltyPrograms.mode, rewardTitle: loyaltyPrograms.rewardTitle })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .where(and(eq(loyaltyCards.guestId, guest.id), eq(loyaltyPrograms.restaurantId, restaurantId)))
    .orderBy(asc(loyaltyCards.issuedAt));
  const cardIds = cardRows.map((c) => c.card.id);
  const transactionRows = cardIds.length
    ? await db
        .select()
        .from(loyaltyTransactions)
        .where(inArray(loyaltyTransactions.cardId, cardIds))
        .orderBy(desc(loyaltyTransactions.createdAt))
    : [];

  const signupFilter = signupsOfGuest(guest);
  const signupRows = signupFilter
    ? await db
        .select({ signup: eventSignups, eventTitle: events.title, startsAt: events.startsAt })
        .from(eventSignups)
        .innerJoin(events, eq(eventSignups.eventId, events.id))
        .where(and(eq(events.restaurantId, restaurantId), signupFilter))
        .orderBy(desc(events.startsAt))
    : [];

  const bookingRows = await db
    .select({ booking: resourceBookings, resourceName: resources.name })
    .from(resourceBookings)
    .innerJoin(resources, eq(resourceBookings.resourceId, resources.id))
    .where(and(eq(resourceBookings.guestId, guest.id), eq(resourceBookings.restaurantId, restaurantId)))
    .orderBy(desc(resourceBookings.startsAt));

  return {
    exportedAt: new Date(),
    restaurantName: restaurant?.name ?? "",
    guest: {
      firstName: guest.firstName,
      lastName: guest.lastName,
      email: guest.email,
      phone: guest.phone,
      notes: guest.notes,
      marketingConsent: guest.marketingConsent,
      noShowCount: guest.noShowCount,
      hasAccount: guest.accountId !== null,
      createdAt: guest.createdAt,
      updatedAt: guest.updatedAt,
    },
    reservations: reservationRows.map((r) => {
      const ids = r.combinedTableIds && r.combinedTableIds.length > 1 ? r.combinedTableIds : r.tableId ? [r.tableId] : [];
      return {
        date: r.date,
        time: r.time,
        partySize: r.partySize,
        durationMinutes: r.durationMinutes,
        status: r.status,
        tables: ids.map((id) => tableName.get(id)).filter((n): n is string => Boolean(n)),
        occasion: r.occasion,
        notes: r.notes,
        customFields: (r.customFields ?? []).map((f) => ({ label: f.label, value: f.value })),
        source: r.source,
        createdAt: r.createdAt,
      };
    }),
    loyaltyCards: cardRows.map(({ card, mode, rewardTitle }) => ({
      cardNumber: card.cardNumber,
      status: card.status,
      mode,
      rewardTitle,
      stampCount: card.stampCount,
      pointsBalance: card.pointsBalance,
      redeemedCount: card.redeemedCount,
      issuedAt: card.issuedAt,
      lastUsedAt: card.lastUsedAt,
      expiresAt: card.expiresAt,
      adminNotes: card.adminNotes,
      transactions: transactionRows
        .filter((t) => t.cardId === card.id)
        .map((t) => ({ createdAt: t.createdAt, type: t.type, delta: t.delta, note: t.note })),
    })),
    eventSignups: signupRows.map(({ signup, eventTitle, startsAt }) => ({
      eventTitle,
      startsAt,
      firstName: signup.firstName,
      lastName: signup.lastName,
      email: signup.email,
      phone: signup.phone,
      partySize: signup.partySize,
      status: signup.status,
      notes: signup.notes,
      createdAt: signup.createdAt,
    })),
    resourceBookings: bookingRows.map(({ booking, resourceName }) => ({
      resourceName,
      startsAt: booking.startsAt,
      endsAt: booking.endsAt,
      partySize: booking.partySize,
      status: booking.status,
      priceCents: booking.priceCents,
      notes: booking.notes,
      source: booking.source,
      createdAt: booking.createdAt,
    })),
  };
}
