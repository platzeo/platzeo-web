import { and, eq, inArray, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import {
  eventSignups,
  events,
  guestAccounts,
  guestSessions,
  guests,
  loyaltyCards,
  loyaltyPrograms,
  vouchers,
  waitlistEntries,
} from "@/lib/db/schema";
import { GUEST_SESSION_COOKIE, guestAccountIsVerified } from "@/lib/guest-auth";
import { isSharedGuestEmail } from "@/lib/guest-placeholder";
import { retireWalletPassesOfGuest } from "@/lib/loyalty/wallet-retire";
import { recordEvent, shortGuestName } from "@/lib/events";
import { queueAccountMail } from "@/lib/events/mail/guest-queue";
import { hashToken } from "@/lib/security";
import { todayStr } from "@/lib/dates";
import { guestAccountLang } from "@/lib/guest-account-texts";
import { loadGuestExport, loadGuestRecords } from "@/app/api/admin/guests/_lib/export-data";
import { accountExportFileName, accountExportObject, type RestaurantForAccount } from "./account-export";

/**
 * A guest's own data: the export of everything that hangs on their account
 * and deleting the account (GDPR articles 15, 17 and 20 for the part
 * Platzeo holds for the guest).
 *
 * What "belongs to the account": the account row itself and every guest row
 * a restaurant has that is linked to it (`guests.account_id`). The link is
 * only made once the account's address is proven, so nobody gets another
 * person's data by registering their address. The routes and pages call
 * `claimGuestRecords` (link-records.ts) first, so rows that a restaurant
 * created under the address since the last sign-in are part of it.
 */

/** How long after signing in a session counts as a fresh proof of identity. */
export const FRESH_SESSION_MS = 15 * 60 * 1000;

/**
 * Everything stored for the account as the object of the download and the
 * name of the file, in the account's language (see account-export.ts for the
 * wording and for what is left out), one block per restaurant.
 */
export async function exportAccount(accountId: string) {
  const [account] = await db.select().from(guestAccounts).where(eq(guestAccounts.id, accountId)).limit(1);
  if (!account) return null;

  const rows = await db
    .select({ id: guests.id, restaurantId: guests.restaurantId, email: guests.email })
    .from(guests)
    .where(eq(guests.accountId, accountId));

  const restaurants: RestaurantForAccount[] = [];
  for (const row of rows) {
    if (isSharedGuestEmail(row.email)) continue;
    const data = await loadGuestExport(row.restaurantId, row.id);
    if (data) restaurants.push(data);
  }

  // Whoever only signed up for an event, waits for a table or bought a
  // voucher has no guest record there. Found by the address, so only once it is proven.
  if (guestAccountIsVerified(account)) {
    const email = account.email.trim().toLowerCase();
    const waits = await db
      .selectDistinct({ id: waitlistEntries.restaurantId })
      .from(waitlistEntries)
      .where(eq(waitlistEntries.email, email));
    const signups = await db
      .selectDistinct({ id: events.restaurantId })
      .from(eventSignups)
      .innerJoin(events, eq(events.id, eventSignups.eventId))
      .where(sql`lower(${eventSignups.email}) = ${email} OR ${eventSignups.guestAccountId} = ${accountId}`);
    const bought = await db
      .selectDistinct({ id: vouchers.restaurantId })
      .from(vouchers)
      .where(sql`lower(${vouchers.buyerEmail}) = ${email}`);
    const known = new Set(rows.map((row) => row.restaurantId));
    for (const id of new Set([...waits, ...signups, ...bought].map((r) => r.id))) {
      if (!id || known.has(id)) continue;
      restaurants.push({ ...(await loadGuestRecords(id, { id: null, email, accountId })), guest: null });
    }
  }

  const lang = guestAccountLang(account.locale);
  return {
    fileName: accountExportFileName(lang, todayStr()),
    data: accountExportObject(
      lang,
      {
        email: account.email,
        firstName: account.firstName,
        lastName: account.lastName,
        phone: account.phone,
        locale: account.locale,
        hasPassword: account.passwordHash !== null,
        emailVerifiedAt: account.emailVerifiedAt,
        lastLoginAt: account.lastLoginAt,
        createdAt: account.createdAt,
      },
      restaurants,
      new Date(),
    ),
  };
}

/** When the session of the current request was created, or null. */
export async function currentSessionCreatedAt(accountId: string): Promise<Date | null> {
  const token = (await cookies()).get(GUEST_SESSION_COOKIE)?.value;
  if (!token) return null;
  const [row] = await db
    .select({ createdAt: guestSessions.createdAt })
    .from(guestSessions)
    .where(and(eq(guestSessions.token, hashToken(token)), eq(guestSessions.accountId, accountId)))
    .limit(1);
  return row?.createdAt ?? null;
}

/**
 * Delete the account. Sessions and open sign-in links go with it (foreign
 * keys), and every guest row, loyalty card and event sign-up that pointed at
 * it is unlinked, so the restaurants' 36-month retention covers those guest
 * rows again.
 *
 * Loyalty cards stay, with their balance: a card belongs to the guest at
 * that restaurant, works through its own link and QR code, and deleting the
 * sign-in must not cost anybody their stamps. With `deleteCards` the cards
 * the account held are deleted with their history, and each restaurant gets
 * an audit entry for it.
 */
export async function deleteAccount(accountId: string, opts: { deleteCards: boolean }) {
  const cards = opts.deleteCards
    ? await db
        .select({
          id: loyaltyCards.id,
          guestId: loyaltyCards.guestId,
          restaurantId: loyaltyPrograms.restaurantId,
          firstName: guests.firstName,
          lastName: guests.lastName,
        })
        .from(loyaltyCards)
        .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
        .innerJoin(guests, eq(loyaltyCards.guestId, guests.id))
        .where(eq(loyaltyCards.accountId, accountId))
    : [];

  // Before the rows are gone: a pass in Google Wallet has to be told.
  for (const guestId of new Set(cards.map((c) => c.guestId))) {
    await retireWalletPassesOfGuest(guestId);
  }

  return db.transaction(async (tx) => {
    if (cards.length > 0) {
      await tx.delete(loyaltyCards).where(
        and(
          eq(loyaltyCards.accountId, accountId),
          inArray(
            loyaltyCards.id,
            cards.map((c) => c.id),
          ),
        ),
      );
      for (const card of cards) {
        await recordEvent(
          { guest: { id: card.guestId, firstName: card.firstName, lastName: card.lastName } },
          {
            action: "loyalty.card.deleted",
            restaurantId: card.restaurantId,
            entity: { type: "loyalty_card", id: card.id, label: shortGuestName(card) },
          },
          tx,
        );
      }
    }
    const [deleted] = await tx
      .delete(guestAccounts)
      .where(eq(guestAccounts.id, accountId))
      .returning({ email: guestAccounts.email, firstName: guestAccounts.firstName, lang: guestAccounts.locale });
    // The notice to the owner of the address. The account is gone when it is
    // sent, so it brings what it says.
    if (deleted) await queueAccountMail(tx, "account.deleted", null, { ...deleted, cardsDeleted: cards.length });
    return { deleted: !!deleted, cardsDeleted: cards.length };
  });
}
