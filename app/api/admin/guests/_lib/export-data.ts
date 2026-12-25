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
import { and, asc, desc, eq, inArray } from "drizzle-orm";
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
import { isSharedGuestEmail } from "@/lib/guest-placeholder";
import { vouchersOfGuest } from "@/lib/vouchers/people";
import { newsletterAskedAt, newsletterAskedKind } from "@/lib/integrations/newsletter";
import { SERVICE_LABELS, isServiceKind } from "@/lib/integrations/services";
import { signupsOfGuest } from "@/lib/guests/signups";
import type { GuestExport } from "./export-format";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An id that is not a UUID can not be a row; asking Postgres would be an error. */
export function isUuid(value: string): boolean {
  return UUID.test(value);
}

// Which signups belong to a guest is shared with the anonymisation
// (lib/guests/anonymise.ts).
export { signupsOfGuest };

/** null: no such guest in this restaurant (or the row is not a person). */
export async function loadGuestExport(restaurantId: string, guestId: string): Promise<GuestExport | null> {
  if (!isUuid(guestId)) return null;

  const [guest] = await db
    .select()
    .from(guests)
    .where(and(eq(guests.id, guestId), eq(guests.restaurantId, restaurantId)))
    .limit(1);
  if (!guest || isSharedGuestEmail(guest.email)) return null;

  const [asked] = await db
    .select({ at: newsletterAskedAt, kind: newsletterAskedKind })
    .from(guests)
    .where(eq(guests.id, guest.id));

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
  const voucherRows = await vouchersOfGuest(restaurantId, guest.email);

  return {
    exportedAt: new Date(),
    restaurantName: restaurant?.name ?? "",
    guest: {
      firstName: guest.firstName,
      lastName: guest.lastName,
      email: guest.email,
      phone: guest.phone,
      notes: guest.notes,
      vip: guest.vip,
      allergies: guest.allergies,
      marketingConsent: guest.marketingConsent,
      marketingConsentAt: guest.marketingConsentAt,
      marketingConsentText: guest.marketingConsentText,
      newsletterAsked: asked?.at && isServiceKind(asked.kind) ? { at: asked.at, service: SERVICE_LABELS[asked.kind] } : null,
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
        phone: r.phone,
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
      consentAt: card.consentAt,
      consentText: card.consentText,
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
    vouchers: voucherRows.map((v) => ({
      value: v.value,
      soldAt: v.issuedAt!,
      validUntil: v.validUntil!,
      recipientName: v.recipientName,
      message: v.message,
      deliverTo: v.deliverTo,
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
