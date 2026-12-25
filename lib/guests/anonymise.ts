/**
 * Taking a person out of a restaurant's data. One function for both ways
 * this happens:
 *
 *  - an owner deletes a guest on request (DELETE /api/admin/guests/[id],
 *    app/api/admin/guests/_lib/erase.ts);
 *  - the nightly job anonymises guests whose last visit is 36 months back
 *    (lib/guests/retention.ts, decision B20).
 *
 * The reservations have to stay, the statistics count them, and
 * `reservations.guest_id` cascades. So the person is taken out of them
 * instead:
 *  - the guest's reservations and activity bookings point at the shared row
 *    "Gelöschter Gast" of the restaurant, and what staff or the guest wrote
 *    into them (notes, occasion, answers to custom fields) is cleared,
 *  - the links that let the guest manage them are deleted,
 *  - the loyalty cards are deleted with their history, and their passes in the
 *    wallets lose the name afterwards (lib/loyalty/wallet-retire.ts),
 *  - name, address, phone and notes on event signups are blanked (the head
 *    count of the event stays),
 *  - what names the guest in the audit log and the push outbox is deleted,
 *    and webhook deliveries that carried the guest are emptied,
 *  - the connected newsletter service is told to delete the address
 *    (lib/integrations/newsletter.ts),
 *  - the guest row is deleted.
 *
 * A guest account (/my) is the guest's own and may be used at other
 * restaurants: it is never deleted here, only no longer linked.
 *
 * What this function does NOT do, because the two callers differ in it:
 * deciding whether the guest may go (open bookings, an active loyalty card,
 * a linked account), locking the guest row, and writing the audit entry.
 */
import { and, eq, inArray, or, sql, type AnyColumn } from "drizzle-orm";
import type { Database } from "@/lib/db";
import {
  auditLog,
  bookingVerifications,
  eventSignups,
  events,
  guestMailOutbox,
  guestPayments,
  guests,
  loyaltyCards,
  loyaltyPrograms,
  pushOutbox,
  reservationManageTokens,
  resourceBookingManageTokens,
  resourceBookings,
  waitlistEntries,
  webhookDeliveries,
  webhookOutbox,
  webhooks,
} from "@/lib/db/schema";
import {
  DELETED_GUEST_EMAIL,
  DELETED_GUEST_FIRST_NAME,
  DELETED_GUEST_LAST_NAME,
  isPlaceholderEmail,
} from "@/lib/guest-placeholder";
import { askedInLog, leaveNewsletter } from "@/lib/integrations/newsletter";
import { leaveWallets } from "@/lib/loyalty/wallet-retire";
import { detachGuestReservations } from "@/lib/reservation-change";
import { settleText } from "@/lib/sms/credits";
import { entriesOfDeletedBookings } from "./deleted-bookings";
import { deleteSeriesOf } from "@/lib/series";
import { forgetGuest } from "@/lib/vouchers/people";
import { mergedInto } from "./merge";
import { signupsOfGuest } from "./signups";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** What went with the guest. Numbers only: no name ever leaves this function. */
export type AnonymisedCounts = {
  reservations: number;
  loyaltyCards: number;
  resourceBookings: number;
  eventSignups: number;
  auditEntries: number;
};

export const NO_COUNTS: AnonymisedCounts = {
  reservations: 0,
  loyaltyCards: 0,
  resourceBookings: 0,
  eventSignups: 0,
  auditEntries: 0,
};

/** The part of a guest row the anonymisation needs. */
export type GuestToAnonymise = {
  id: string;
  restaurantId: string;
  firstName: string;
  lastName: string;
  email: string;
  accountId: string | null;
  marketingConsent: boolean;
};

/** Does the text of a delivery hold one of these ids? */
const mentionsAny = (body: AnyColumn, ids: string[]) =>
  sql`EXISTS (SELECT 1 FROM unnest(${sql.param(ids)}::text[]) AS trace(id) WHERE strpos(${body}, trace.id) > 0)`;

/**
 * Anonymise one guest inside the caller's transaction. The caller has locked
 * the guest row (`FOR UPDATE`) and decided that the guest may go. The shared
 * rows (walk-ins, "Gelöschter Gast") must never be passed in.
 *
 * `keepSubscription`: the guest gets the newsletter. Everything goes as for
 * anybody else, the visits too, but the row stays with name, address and
 * consent, and the newsletter service hears nothing.
 */
export async function anonymiseGuest(
  tx: Tx,
  guest: GuestToAnonymise,
  now: Date = new Date(),
  keepSubscription = false,
): Promise<AnonymisedCounts> {
  const restaurantId = guest.restaurantId;
  // Records that were merged into this one are the same person.
  const guestIds = [guest.id, ...(await mergedInto(tx, guest.id))];

  // ── The stand-in row ───────────────────────────────────────────
  await tx
    .insert(guests)
    .values({
      restaurantId,
      firstName: DELETED_GUEST_FIRST_NAME,
      lastName: DELETED_GUEST_LAST_NAME,
      email: DELETED_GUEST_EMAIL,
      phone: "",
    })
    .onConflictDoNothing({ target: [guests.restaurantId, guests.email] });
  const [standIn] = await tx
    .select({ id: guests.id })
    .from(guests)
    .where(and(eq(guests.restaurantId, restaurantId), eq(guests.email, DELETED_GUEST_EMAIL)))
    .limit(1);

  // ── Reservations ───────────────────────────────────────────────
  const reservationIds = await detachGuestReservations(tx, {
    restaurantId,
    guestId: guest.id,
    standInId: standIn.id,
    now,
  });
  if (reservationIds.length > 0) {
    await tx.delete(reservationManageTokens).where(inArray(reservationManageTokens.reservationId, reservationIds));
    await tx.delete(bookingVerifications).where(inArray(bookingVerifications.reservationId, reservationIds));
    // Queued and sent notifications carry the guest's name.
    await tx
      .delete(pushOutbox)
      .where(and(eq(pushOutbox.restaurantId, restaurantId), inArray(pushOutbox.reservationId, reservationIds)));
  }

  // A series would go on for somebody who is gone, and carries a note.
  await deleteSeriesOf(tx, guest.id);

  // ── Loyalty cards (history, wallet registrations and idempotency
  //    keys go with them) ─────────────────────────────────────────
  const cards = await tx
    .select({ id: loyaltyCards.id })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .where(and(eq(loyaltyCards.guestId, guest.id), eq(loyaltyPrograms.restaurantId, restaurantId)));
  const cardIds = cards.map((c) => c.id);
  if (cardIds.length > 0) {
    await leaveWallets(tx, inArray(loyaltyCards.id, cardIds));
    await tx.delete(loyaltyCards).where(inArray(loyaltyCards.id, cardIds));
  }

  // ── Activity bookings ──────────────────────────────────────────
  const movedBookings = await tx
    .update(resourceBookings)
    .set({ guestId: standIn.id, notes: null, updatedAt: now })
    .where(and(eq(resourceBookings.guestId, guest.id), eq(resourceBookings.restaurantId, restaurantId)))
    .returning({ id: resourceBookings.id });
  const bookingIds = movedBookings.map((b) => b.id);
  if (bookingIds.length > 0) {
    await tx.delete(resourceBookingManageTokens).where(inArray(resourceBookingManageTokens.bookingId, bookingIds));
  }

  // ── Event signups ──────────────────────────────────────────────
  const signupFilter = signupsOfGuest(guest);
  const restaurantEvents = tx.select({ id: events.id }).from(events).where(eq(events.restaurantId, restaurantId));
  const blanked = signupFilter
    ? await tx
        .update(eventSignups)
        .set({
          firstName: DELETED_GUEST_FIRST_NAME,
          lastName: DELETED_GUEST_LAST_NAME,
          email: DELETED_GUEST_EMAIL,
          phone: "",
          notes: null,
          guestAccountId: null,
          updatedAt: now,
        })
        .where(and(inArray(eventSignups.eventId, restaurantEvents), signupFilter))
        .returning({ id: eventSignups.id })
    : [];
  const signupIds = blanked.map((s) => s.id);

  // ── The waitlist ───────────────────────────────────────────────
  const waited = isPlaceholderEmail(guest.email)
    ? []
    : await tx
        .delete(waitlistEntries)
        .where(and(eq(waitlistEntries.restaurantId, restaurantId), eq(waitlistEntries.email, guest.email.toLowerCase())))
        .returning({ id: waitlistEntries.id });
  const waitlistIds = waited.map((w) => w.id);

  // ── Mails that wait to be sent ─────────────────────────────────
  // Before the log below: a mail that is given up at this moment writes an
  // entry with the guest's name, and this waits for it. The mail about a
  // booking that is deleted has the name and the address in itself.
  const mailed = [...reservationIds, ...cardIds, ...bookingIds, ...signupIds, ...waitlistIds];
  const unsent = await tx
    .delete(guestMailOutbox)
    .where(
      and(
        eq(guestMailOutbox.restaurantId, restaurantId),
        eq(guestMailOutbox.status, "pending"),
        or(
          mailed.length > 0 ? inArray(guestMailOutbox.entityId, mailed) : undefined,
          inArray(sql`${guestMailOutbox.payload} #>> '{snapshot,guestId}'`, guestIds),
          isPlaceholderEmail(guest.email)
            ? undefined
            : sql`lower(${guestMailOutbox.payload} #>> '{snapshot,email}') = ${guest.email.toLowerCase()}`,
        ),
      ),
    )
    .returning({ id: guestMailOutbox.id, channel: guestMailOutbox.channel });
  // A text between two attempts holds a credit.
  for (const row of unsent) if (row.channel === "sms") await settleText(tx, row.id, "unsent");

  // ── Vouchers they bought or were given ─────────────────────────
  await forgetGuest(tx, restaurantId, guest.email);

  // ── The newsletter service ─────────────────────────────────────
  // Before the log below, which can be all that knows of the sign-up.
  if (!keepSubscription) {
    const consented = guest.marketingConsent || (await askedInLog(tx, restaurantId, guestIds));
    await leaveNewsletter(tx, { ...guest, consented }, true);
  }

  // ── Audit log ──────────────────────────────────────────────────
  // Entries about this guest name them ("A. Müller, 12.10. 19:00 Uhr").
  // The log is append-only, the database refuses to rewrite an entry, so
  // they are deleted, as the nightly job would do after twelve months. The
  // entry the caller writes says how many went.
  const named = (type: string, ids: string[]) =>
    ids.length > 0 ? and(eq(auditLog.entityType, type), inArray(auditLog.entityId, ids)) : undefined;
  const removedEntries = await tx
    .delete(auditLog)
    .where(
      and(
        eq(auditLog.restaurantId, restaurantId),
        or(
          named("guest", guestIds),
          named("reservation", reservationIds),
          named("loyalty_card", cardIds),
          named("resource_booking", bookingIds),
          named("event_signup", signupIds),
          named("waitlist_entry", waitlistIds),
          and(eq(auditLog.actorKind, "guest"), inArray(auditLog.actorId, guestIds)),
          // Bookings that staff deleted before: nothing links them to the
          // guest any more but the log itself.
          inArray(auditLog.id, await entriesOfDeletedBookings(tx, guest, guestIds)),
        ),
      ),
    )
    .returning({ id: auditLog.id });

  // ── Webhook delivery log: payloads that name the guest ─────────
  // Found by the guest's id, also of records that were merged into this one.
  // A team message carries the id of the reservation only, and a sign-up its own.
  const traces = [...guestIds, ...reservationIds, ...signupIds];
  const mentions = [mentionsAny(webhookDeliveries.requestBody, traces)];
  if (!isPlaceholderEmail(guest.email)) {
    mentions.push(sql`strpos(lower(${webhookDeliveries.requestBody}), ${guest.email.toLowerCase()}) > 0`);
  }
  await tx
    .update(webhookDeliveries)
    .set({ requestBody: null, responseBody: null })
    .where(
      and(
        inArray(
          webhookDeliveries.webhookId,
          tx.select({ id: webhooks.id }).from(webhooks).where(eq(webhooks.restaurantId, restaurantId)),
        ),
        or(...mentions),
      ),
    );

  // Deliveries that still wait for a retry hold the same payload and would
  // send it after the guest is gone: they are removed, unsent.
  const waiting = [mentionsAny(webhookOutbox.body, traces)];
  if (!isPlaceholderEmail(guest.email)) {
    waiting.push(sql`strpos(lower(${webhookOutbox.body}), ${guest.email.toLowerCase()}) > 0`);
  }
  await tx
    .delete(webhookOutbox)
    .where(
      and(
        inArray(
          webhookOutbox.webhookId,
          tx.select({ id: webhooks.id }).from(webhooks).where(eq(webhooks.restaurantId, restaurantId)),
        ),
        or(...waiting),
      ),
    );

  // ── The guest ──────────────────────────────────────────────────
  const row = and(eq(guests.id, guest.id), eq(guests.restaurantId, restaurantId));
  if (keepSubscription) {
    // A payment stays with its visit. Deleting the row takes the link away by itself.
    await tx.update(guestPayments).set({ guestId: null }).where(eq(guestPayments.guestId, guest.id));
    // Not review_ended_at: that the guest wants no review mails still counts.
    await tx
      .update(guests)
      .set({ phone: "", notes: null, vip: false, allergies: null, noShowCount: 0, reviewAskedAt: null, updatedAt: now })
      .where(row);
  } else {
    await tx.delete(guests).where(row);
  }

  return {
    reservations: reservationIds.length,
    loyaltyCards: cardIds.length,
    resourceBookings: bookingIds.length,
    eventSignups: signupIds.length,
    auditEntries: removedEntries.length,
  };
}
