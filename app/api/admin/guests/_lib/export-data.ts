/**
 * Collects everything a restaurant stores about one guest, for the export
 * (export-format.ts words it).
 *
 * How the records hang together (lib/db/schema.ts):
 *  - reservations, loyalty cards and activity bookings name the guest row;
 *  - event signups carry their own name and address and at most a guest
 *    account, so they belong to the guest when the address is the same or
 *    the account is;
 *  - places on the waitlist and vouchers carry an address only;
 *  - a payment names the guest or what it was for.
 * Every query is limited to the restaurant. A new table with guests in it
 * comes in here, or tests/unit/guest-export.test.ts says why not.
 */
import { and, asc, desc, eq, inArray, or } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  eventSignups,
  events,
  guestPayments,
  guests,
  loyaltyCards,
  loyaltyPrograms,
  loyaltyTransactions,
  paymentTerms,
  reservationChangeRequests,
  reservationSeries,
  reservations,
  resourceBookings,
  resources,
  restaurants,
  tables,
  waitlistEntries,
} from "@/lib/db/schema";
import { vouchersOfGuest, withdrawalsOfGuest } from "@/lib/vouchers/people";
import { zonedDateTime } from "@/lib/dates";
import { isPlaceholderEmail, isSharedGuestEmail } from "@/lib/guest-placeholder";
import { newsletterAskedAt, newsletterAskedKind } from "@/lib/integrations/newsletter";
import { SERVICE_LABELS, isServiceKind } from "@/lib/integrations/services";
import { signupsOfGuest } from "@/lib/guests/signups";
import type { GuestExport, GuestRecords } from "./export-format";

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

  return {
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
    ...(await loadGuestRecords(restaurantId, guest)),
  };
}

const NOBODY = "00000000-0000-0000-0000-000000000000";

/**
 * Everything but the guest record. `id` null: the restaurant has none, it
 * knows the person by address or account only, from an event sign-up or the
 * waitlist.
 */
export async function loadGuestRecords(
  restaurantId: string,
  person: { id: string | null; email: string; accountId: string | null },
): Promise<GuestRecords> {
  const guest = { ...person, id: person.id ?? NOBODY };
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
  const withdrawalRows = await withdrawalsOfGuest(restaurantId, guest.email);

  const reservationOf = new Map(reservationRows.map((r) => [r.id, r]));
  const changeRows = reservationRows.length
    ? await db
        .select()
        .from(reservationChangeRequests)
        .where(inArray(reservationChangeRequests.reservationId, [...reservationOf.keys()]))
        .orderBy(desc(reservationChangeRequests.createdAt))
    : [];

  const waitlistRows = isPlaceholderEmail(guest.email)
    ? []
    : await db
        .select()
        .from(waitlistEntries)
        .where(and(eq(waitlistEntries.restaurantId, restaurantId), eq(waitlistEntries.email, guest.email.trim().toLowerCase())))
        .orderBy(desc(waitlistEntries.date));

  const seriesRows = await db
    .select()
    .from(reservationSeries)
    .where(and(eq(reservationSeries.guestId, guest.id), eq(reservationSeries.restaurantId, restaurantId)))
    .orderBy(desc(reservationSeries.createdAt));

  // By what they were for as well: a ticket for an event names no guest.
  const paidFor = new Map<string, { title: string | null; visit: Date | null }>([
    ...reservationRows.map((r) => [r.id, { title: null, visit: zonedDateTime(r.date, r.time.slice(0, 5)) }] as const),
    ...signupRows.map((s) => [s.signup.id, { title: s.eventTitle, visit: s.startsAt }] as const),
    ...bookingRows.map((b) => [b.booking.id, { title: b.resourceName, visit: b.booking.startsAt }] as const),
    ...voucherRows.map((v) => [v.id, { title: null, visit: null }] as const),
  ]);
  const paymentRows = await db
    .select()
    .from(guestPayments)
    .where(
      and(
        eq(guestPayments.restaurantId, restaurantId),
        or(eq(guestPayments.guestId, guest.id), inArray(guestPayments.subjectId, [NOBODY, ...paidFor.keys()])),
      ),
    )
    .orderBy(desc(guestPayments.createdAt));
  const termRows = paymentRows.length
    ? await db
        .select()
        .from(paymentTerms)
        .where(inArray(paymentTerms.paymentId, paymentRows.map((p) => p.id)))
        .orderBy(asc(paymentTerms.version))
    : [];
  // The newest ones hold.
  const termsOf = new Map(termRows.map((t) => [t.paymentId, t]));

  const namesOf = (r: { tableId: string | null; combinedTableIds: string[] | null }) => {
    const ids = r.combinedTableIds && r.combinedTableIds.length > 1 ? r.combinedTableIds : r.tableId ? [r.tableId] : [];
    return ids.map((id) => tableName.get(id)).filter((n): n is string => Boolean(n));
  };

  return {
    exportedAt: new Date(),
    restaurantName: restaurant?.name ?? "",
    reservations: reservationRows.map((r) => ({
      date: r.date,
      time: r.time,
      partySize: r.partySize,
      durationMinutes: r.durationMinutes,
      status: r.status,
      tables: namesOf(r),
      occasion: r.occasion,
      notes: r.notes,
      customFields: (r.customFields ?? []).map((f) => ({ label: f.label, value: f.value })),
      source: r.source,
      phone: r.phone,
      createdAt: r.createdAt,
    })),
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
    withdrawals: withdrawalRows.map((w) => ({ name: w.name, contract: w.contract, email: w.email, receivedAt: w.receivedAt })),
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
    changeRequests: changeRows.map((c) => ({
      reservationDate: reservationOf.get(c.reservationId)!.date,
      reservationTime: reservationOf.get(c.reservationId)!.time,
      date: c.date,
      time: c.time,
      partySize: c.partySize,
      status: c.status,
      createdAt: c.createdAt,
      answeredAt: c.answeredAt,
    })),
    waitlist: waitlistRows.map((w) => ({
      date: w.date,
      timeFrom: w.timeFrom,
      timeTo: w.timeTo,
      partySize: w.partySize,
      firstName: w.firstName,
      lastName: w.lastName,
      email: w.email,
      phone: w.phone,
      status: w.status,
      createdAt: w.createdAt,
    })),
    series: seriesRows.map((s) => ({
      intervalWeeks: s.intervalWeeks,
      startDate: s.startDate,
      until: s.until,
      time: s.time,
      partySize: s.partySize,
      tables: namesOf(s),
      occasion: s.occasion,
      notes: s.notes,
      phone: s.phone,
      createdAt: s.createdAt,
    })),
    payments: paymentRows.map((p) => ({
      kind: p.kind,
      subject: p.subjectType,
      title: paidFor.get(p.subjectId)?.title ?? null,
      visit: paidFor.get(p.subjectId)?.visit ?? null,
      status: p.status,
      amount: p.amount,
      paid: p.paid,
      refunded: p.refunded,
      termsAcceptedAt: termsOf.get(p.id)?.acceptedAt ?? null,
      termsText: termsOf.get(p.id)?.terms.text ?? null,
      createdAt: p.createdAt,
    })),
  };
}
