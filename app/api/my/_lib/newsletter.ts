import { and, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { guests, restaurants } from "@/lib/db/schema";
import { recordEvent, shortGuestName, touched } from "@/lib/events";
import { leaveNewsletter, scheduleNewsletterDrain } from "@/lib/integrations/newsletter";
import { dispatchWebhook } from "@/lib/webhooks";

/**
 * The newsletter consents of a guest account (S3DB-02): one per restaurant
 * whose guest row is linked to the account and carries the consent the guest
 * gave with a booking. The guest withdraws each of them here, in /my, as
 * easily as it was given (DSGVO Art. 7(3)).
 */
export type NewsletterConsent = {
  restaurantId: string;
  restaurantName: string;
  /** When the box was ticked; null for consents older than migration 0069. */
  since: Date | null;
};

export async function newsletterConsents(accountId: string): Promise<NewsletterConsent[]> {
  return db
    .select({
      restaurantId: guests.restaurantId,
      restaurantName: restaurants.name,
      since: guests.marketingConsentAt,
    })
    .from(guests)
    .innerJoin(restaurants, eq(guests.restaurantId, restaurants.id))
    .where(and(eq(guests.accountId, accountId), eq(guests.marketingConsent, true)))
    .orderBy(asc(restaurants.name));
}

/**
 * Withdraws the consent at one restaurant: the same change as the staff's
 * "Abbestellen" in the guest record (PUT /api/admin/guests/[id]): consent,
 * time and sentence are cleared, the restaurant's activity log names the
 * field, the connected newsletter service takes the address off its list, and
 * the restaurant's `guest.updated` webhook fires.
 *
 * Returns false when the account holds no consent there (nothing to do).
 */
export async function withdrawNewsletter(accountId: string, restaurantId: string): Promise<boolean> {
  const rows = await db.transaction(async (tx) => {
    const changed = await tx
      .update(guests)
      .set({ marketingConsent: false, marketingConsentAt: null, marketingConsentText: null, updatedAt: new Date() })
      .where(
        and(eq(guests.accountId, accountId), eq(guests.restaurantId, restaurantId), eq(guests.marketingConsent, true)),
      )
      .returning();
    for (const row of changed) await leaveNewsletter(tx, { ...row, consented: true });
    return changed;
  });
  if (rows.length > 0) scheduleNewsletterDrain();

  for (const row of rows) {
    await recordEvent(
      { guest: { id: row.id, firstName: row.firstName, lastName: row.lastName } },
      {
        action: "guest.updated",
        restaurantId: row.restaurantId,
        entity: { type: "guest", id: row.id, label: shortGuestName(row) },
        // As the staff route writes it: which field, never its content.
        changes: touched({ marketingConsent: true }, { marketingConsent: false }, ["marketingConsent"]),
        meta: { source: "guest_account" },
      },
    );
    dispatchWebhook({ restaurantId: row.restaurantId, event: "guest.updated", data: { guest: row } });
  }
  return rows.length > 0;
}
