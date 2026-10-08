import { and, eq, inArray } from "drizzle-orm";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { guestAccounts, guestSessions, guests, loyaltyCards, loyaltyPrograms } from "@/lib/db/schema";
import { GUEST_SESSION_COOKIE } from "@/lib/guest-auth";
import { isSharedGuestEmail } from "@/lib/guest-placeholder";
import { retireWalletPassesOfGuest } from "@/lib/loyalty/wallet-retire";
import { recordEvent, shortGuestName } from "@/lib/events";
import { hashToken } from "@/lib/security";
import { loadGuestExport } from "@/app/api/admin/guests/_lib/export-data";
import { exportAsObject } from "@/app/api/admin/guests/_lib/export-format";

/**
 * A guest's own data: the export of everything that hangs on their account
 * and deleting the account (GDPR articles 15, 17 and 20 for the part
 * Platzeo holds for the guest).
 *
 * What "belongs to the account": the account row itself and every guest row
 * a restaurant has that is linked to it (`guests.account_id`). The link is
 * only made once the account's address is proven, so nobody gets another
 * person's data by registering their address.
 */

/** How long after signing in a session counts as a fresh proof of identity. */
export const FRESH_SESSION_MS = 15 * 60 * 1000;

/**
 * Everything stored for the account, worded like the file a restaurant hands
 * out (app/api/admin/guests/_lib/export-format.ts, German keys), one block
 * per restaurant.
 *
 * Not included: what the restaurant wrote about the guest for its own use
 * (the staff note on the guest, the internal note on a loyalty card, the
 * no-show counter). That is the restaurant's record; it hands it out on
 * request through its own export. The file says so.
 */
export async function exportAccount(accountId: string) {
  const [account] = await db.select().from(guestAccounts).where(eq(guestAccounts.id, accountId)).limit(1);
  if (!account) return null;

  const rows = await db
    .select({ id: guests.id, restaurantId: guests.restaurantId, email: guests.email })
    .from(guests)
    .where(eq(guests.accountId, accountId));

  const restaurants = [];
  for (const row of rows) {
    if (isSharedGuestEmail(row.email)) continue;
    const data = await loadGuestExport(row.restaurantId, row.id);
    if (!data) continue;
    const worded = exportAsObject(data);
    const { notizen: _notes, noShows: _noShows, ...gast } = worded.gast;
    void _notes;
    void _noShows;
    restaurants.push({
      ...worded,
      gast,
      treuekarten: worded.treuekarten.map(({ interneNotiz: _internal, ...card }) => {
        void _internal;
        return card;
      }),
    });
  }
  restaurants.sort((a, b) => a.restaurant.localeCompare(b.restaurant, "de"));

  const iso = (d: Date | null) => (d ? d.toISOString() : null);
  return {
    exportiertAm: new Date().toISOString(),
    hinweis:
      "Diese Datei enthält, was zu Ihrem Gastkonto bei platzeo gespeichert ist. Interne Notizen der Restaurants sind nicht enthalten; jedes Restaurant gibt Ihnen auf Anfrage Auskunft. / This file holds what is stored for your platzeo guest account. Internal notes of the restaurants are not included; each restaurant informs you on request.",
    konto: {
      email: account.email,
      vorname: account.firstName,
      nachname: account.lastName,
      telefon: account.phone ?? "",
      sprache: account.locale ?? "de",
      passwortGesetzt: account.passwordHash !== null,
      emailBestaetigtAm: iso(account.emailVerifiedAt),
      letzteAnmeldungAm: iso(account.lastLoginAt),
      angelegtAm: iso(account.createdAt),
    },
    restaurants,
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
    const deleted = await tx.delete(guestAccounts).where(eq(guestAccounts.id, accountId)).returning({ id: guestAccounts.id });
    return { deleted: deleted.length === 1, cardsDeleted: cards.length };
  });
}
