/**
 * Two records of one person become one.
 *
 * `suggestDuplicates` finds who a guest may be a second time: the same phone
 * number, or the same name with another address. People decide.
 *
 * `mergeGuests` keeps one record and moves everything of the other to it, in
 * one transaction: reservations with the changes asked for, activity
 * bookings, event sign-ups, places on the waitlist, vouchers, the loyalty card
 * with its history, notes and the no-show count. What the kept
 * record has stays; gaps are filled, and an address or a number that is left
 * over goes into the notes. The consent to the newsletter and the guest
 * account belong to an address: they come along only when the address does.
 * It cannot be undone.
 */
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { auditLog, eventSignups, events, guestMailOutbox, guestPayments, guests, loyaltyCards, loyaltyTransactions, newsletterContacts, reservationSeries, resourceBookings } from "@/lib/db/schema";
import { recordEvent, shortGuestName } from "@/lib/events";
import { displayEmail, isPlaceholderEmail, isSharedGuestEmail } from "@/lib/guest-placeholder";
import { foldName, phoneKey } from "@/lib/import/values";
import { markCardUpdatedAndNotify } from "@/lib/loyalty/apns";
import { retireWalletPassesOfGuest } from "@/lib/loyalty/wallet-retire";
import type { RestaurantContext } from "@/lib/permissions/authorize";
import { handOverReservations } from "@/lib/reservation-change";
import { moveVouchers } from "@/lib/vouchers/people";
import { announceClosed, moveEntries, type WaitlistEntry } from "@/lib/waitlist";
import { dispatchWebhook } from "@/lib/webhooks";
import { deletedOf } from "./deleted-bookings";

type Guest = typeof guests.$inferSelect;

export type DuplicateGuest = {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  notes: string;
  noShowCount: number;
  reservationCount: number;
  hasCard: boolean;
};

const reservationCount = sql<number>`(select count(*)::int from reservations r where r.guest_id = guests.id)`;
const hasCard = sql<boolean>`exists (select 1 from loyalty_cards c where c.guest_id = guests.id)`;

/** Who may be the same person as this guest. null: no such guest. */
export async function suggestDuplicates(restaurantId: string, guestId: string): Promise<DuplicateGuest[] | null> {
  const everybody = await db
    .select({
      id: guests.id,
      firstName: guests.firstName,
      lastName: guests.lastName,
      email: guests.email,
      phone: guests.phone,
    })
    .from(guests)
    .where(eq(guests.restaurantId, restaurantId));
  const guest = everybody.find((g) => g.id === guestId);
  if (!guest || isSharedGuestEmail(guest.email)) return null;
  const phone = phoneKey(guest.phone);
  const name = (g: { firstName: string; lastName: string }) => foldName(`${g.firstName}${g.lastName}`);
  // One word alone ("Anna") says nothing.
  const own = guest.firstName.trim() && guest.lastName.trim() ? name(guest) : "";
  const ids = everybody
    .filter(
      (g) =>
        g.id !== guest.id &&
        !isSharedGuestEmail(g.email) &&
        ((phone && phoneKey(g.phone) === phone) || (own && name(g) === own)),
    )
    .slice(0, 5)
    .map((g) => g.id);
  if (ids.length === 0) return [];
  const rows = await db
    .select({
      id: guests.id,
      firstName: guests.firstName,
      lastName: guests.lastName,
      email: guests.email,
      phone: guests.phone,
      notes: guests.notes,
      noShowCount: guests.noShowCount,
      reservationCount,
      hasCard,
    })
    .from(guests)
    .where(and(eq(guests.restaurantId, restaurantId), inArray(guests.id, ids)))
    .orderBy(guests.lastName, guests.firstName, guests.id);
  return rows.map((g) => ({ ...g, email: displayEmail(g.email), phone: g.phone ?? "", notes: g.notes ?? "" }));
}

/** How the notes name an address or a number that is left over. */
export const LEFT_OVER = /^Weitere (?:E-Mail|Telefonnummer): /;

/** The kept record with what the other one adds. */
export function mergedProfile(kept: Guest, other: Guest): Partial<typeof guests.$inferInsert> {
  const takesAddress = isPlaceholderEmail(kept.email) && !isPlaceholderEmail(other.email);
  const phone = kept.phone?.trim() ? kept.phone : (other.phone ?? "");
  const left = [
    kept.notes?.trim(),
    other.notes?.trim() && !(kept.notes ?? "").includes(other.notes.trim()) ? other.notes.trim() : "",
    !takesAddress && !isPlaceholderEmail(other.email) ? `Weitere E-Mail: ${other.email}` : "",
    other.phone?.trim() && phoneKey(other.phone) !== phoneKey(phone) ? `Weitere Telefonnummer: ${other.phone.trim()}` : "",
  ].filter(Boolean);
  return {
    firstName: kept.firstName.trim() || other.firstName,
    lastName: kept.lastName.trim() || other.lastName,
    phone,
    notes: left.join("\n") || null,
    noShowCount: kept.noShowCount + other.noShowCount,
    vip: kept.vip || other.vip,
    allergies: [...new Set([kept.allergies?.trim(), other.allergies?.trim()].filter(Boolean))].join(", ") || null,
    createdAt: kept.createdAt < other.createdAt ? kept.createdAt : other.createdAt,
    // Asked a while ago under either record, or asked not to be: that holds for the person.
    reviewAskedAt: [kept.reviewAskedAt, other.reviewAskedAt].reduce((a, b) => (a && b ? (a > b ? a : b) : (a ?? b))),
    reviewEndedAt: kept.reviewEndedAt ?? other.reviewEndedAt,
    mergedIds: [...kept.mergedIds, other.id, ...other.mergedIds],
    ...(takesAddress
      ? {
          email: other.email,
          accountId: other.accountId,
          marketingConsent: other.marketingConsent,
          marketingConsentAt: other.marketingConsentAt,
          marketingConsentText: other.marketingConsentText,
        }
      : {}),
  };
}

export async function mergeGuests(ctx: RestaurantContext, keptId: string, otherId: string): Promise<Guest | null> {
  const restaurantId = ctx.restaurantId;
  if (keptId === otherId) return null;
  const cardsToRefresh: string[] = [];
  let waited: WaitlistEntry[] = [];

  const merged = await db.transaction(async (tx) => {
    // Locked in one order, so two merges at once do not wait for each other.
    const both = await tx
      .select()
      .from(guests)
      .where(and(eq(guests.restaurantId, restaurantId), inArray(guests.id, [keptId, otherId])))
      .orderBy(guests.id)
      .for("update");
    const kept = both.find((g) => g.id === keptId);
    const other = both.find((g) => g.id === otherId);
    if (!kept || !other || isSharedGuestEmail(kept.email) || isSharedGuestEmail(other.email)) return null;

    const now = new Date();
    const profile = mergedProfile(kept, other);
    const accountId = profile.accountId !== undefined ? profile.accountId : kept.accountId;

    const moved = await handOverReservations(tx, { restaurantId, fromGuestId: other.id, toGuestId: kept.id, now });
    await tx
      .update(resourceBookings)
      .set({ guestId: kept.id, updatedAt: now })
      .where(and(eq(resourceBookings.guestId, other.id), eq(resourceBookings.restaurantId, restaurantId)));

    await tx.update(reservationSeries).set({ guestId: kept.id, updatedAt: now }).where(eq(reservationSeries.guestId, other.id));
    // What the guest has paid stays with their reservations.
    await tx.update(guestPayments).set({ guestId: kept.id }).where(eq(guestPayments.guestId, other.id));

    // One card per programme: a second one hands its balance over.
    const cards = await tx
      .select()
      .from(loyaltyCards)
      .where(inArray(loyaltyCards.guestId, [kept.id, other.id]))
      .orderBy(loyaltyCards.id)
      .for("update");
    const goneCards: string[] = [];
    for (const card of cards.filter((c) => c.guestId === other.id)) {
      const own = cards.find((c) => c.guestId === kept.id && c.programId === card.programId);
      if (!own) {
        await tx.update(loyaltyCards).set({ guestId: kept.id, accountId, updatedAt: now }).where(eq(loyaltyCards.id, card.id));
        cardsToRefresh.push(card.id);
        continue;
      }
      // The pass in Google Wallet is told while its row is still there.
      await retireWalletPassesOfGuest(other.id);
      await tx.update(loyaltyTransactions).set({ cardId: own.id }).where(eq(loyaltyTransactions.cardId, card.id));
      await tx
        .update(loyaltyCards)
        .set({
          stampCount: own.stampCount + card.stampCount,
          pointsBalance: own.pointsBalance + card.pointsBalance,
          redeemedCount: own.redeemedCount + card.redeemedCount,
          adminNotes: [own.adminNotes, card.adminNotes, `Mit Karte ${card.cardNumber} zusammengeführt`].filter(Boolean).join("\n"),
          lastUsedAt: [own.lastUsedAt, card.lastUsedAt].filter((d) => d !== null).sort((a, b) => b.getTime() - a.getTime())[0] ?? null,
          updatedAt: now,
        })
        .where(eq(loyaltyCards.id, own.id));
      await tx.delete(loyaltyCards).where(eq(loyaltyCards.id, card.id));
      goneCards.push(card.id);
      cardsToRefresh.push(own.id);
    }

    // Sign-ups belong to a guest by address (lib/guests/signups.ts).
    const address = profile.email ?? kept.email;
    if (!isPlaceholderEmail(other.email) && address !== other.email) {
      await tx
        .update(eventSignups)
        .set({ email: address, updatedAt: now })
        .where(
          and(
            sql`lower(${eventSignups.email}) = ${other.email.toLowerCase()}`,
            inArray(eventSignups.eventId, tx.select({ id: events.id }).from(events).where(eq(events.restaurantId, restaurantId))),
          ),
        );
      // So do vouchers and places on the waitlist.
      await moveVouchers(tx, restaurantId, other.email, address);
      waited = await moveEntries(tx, restaurantId, other.email.toLowerCase(), address.toLowerCase(), ctx, now);
    }

    // A mail that waits and has its facts in itself (the booking is deleted
    // already) goes to the kept address, and erasing the guest finds it.
    const waiting = (field: "guestId" | "email", from: string, to: string) =>
      tx
        .update(guestMailOutbox)
        .set({ payload: sql`jsonb_set(${guestMailOutbox.payload}, ${`{snapshot,${field}}`}::text[], to_jsonb(${to}::text))` })
        .where(
          and(
            eq(guestMailOutbox.restaurantId, restaurantId),
            eq(guestMailOutbox.status, "pending"),
            sql`lower(${guestMailOutbox.payload} #>> ${`{snapshot,${field}}`}::text[]) = ${from.toLowerCase()}`,
          ),
        );
    await waiting("guestId", other.id, kept.id);
    if (!isPlaceholderEmail(other.email) && address !== other.email) await waiting("email", other.email, address);

    await tx.update(newsletterContacts).set({ guestId: kept.id }).where(eq(newsletterContacts.guestId, other.id));
    await tx.delete(guests).where(eq(guests.id, other.id));
    const [row] = await tx
      .update(guests)
      .set({ ...profile, updatedAt: now })
      .where(and(eq(guests.id, kept.id), ne(guests.id, other.id)))
      .returning();

    await recordEvent(
      ctx,
      {
        action: "guest.merged",
        entity: { type: "guest", id: kept.id, label: shortGuestName(row) },
        meta: {
          mergedGuestIds: [other.id, ...(await mergedInto(tx, other.id))],
          reservations: moved.length,
          // The log still has entries about a card that went into another.
          ...deletedOf(goneCards.map((id) => ({ id, guestId: kept.id }))),
        },
      },
      tx,
    );
    if (moved.length > 0) {
      await recordEvent(ctx, { action: "reservation.updated", audit: false, realtime: { date: null } }, tx);
    }
    return row;
  });

  if (!merged) return null;
  for (const id of cardsToRefresh) void markCardUpdatedAndNotify(id);
  announceClosed(waited);
  dispatchWebhook({ restaurantId, event: "guest.updated", data: { guest: merged } });
  return merged;
}

type Conn = Pick<typeof db, "select">;

/**
 * The records that went into this one. Entries of the activity log still
 * name them, so whoever deletes the guest deletes those too.
 */
export async function mergedInto(conn: Conn, guestId: string): Promise<string[]> {
  const rows = await conn
    .select({ meta: auditLog.meta })
    .from(auditLog)
    .where(and(eq(auditLog.action, "guest.merged"), eq(auditLog.entityType, "guest"), eq(auditLog.entityId, guestId)));
  return rows.flatMap((r) => (r.meta?.mergedGuestIds as string[] | undefined) ?? []);
}
