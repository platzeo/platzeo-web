import { and, asc, eq, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { guests, restaurants } from "@/lib/db/schema";
import { recordEvent, shortGuestName, touched } from "@/lib/events";
import { leaveNewsletter, newsletterAskedAt, scheduleNewsletterDrain } from "@/lib/integrations/newsletter";
import { dispatchWebhook } from "@/lib/webhooks";

/**
 * The newsletter consents of a guest account (S3DB-02): one per restaurant
 * whose guest row is linked to the account and carries the consent the guest
 * gave with a booking, or that was sent to the restaurant's newsletter service
 * after a tick. The guest withdraws each of them here, in /my, as
 * easily as it was given (DSGVO Art. 7(3)).
 */
export type NewsletterConsent = {
  restaurantId: string;
  restaurantName: string;
  /** When the box was ticked; null for consents older than migration 0069. */
  since: Date | null;
};

/** A consent on the guest row, or a sign-up at the connected service. */
const subscribed = or(eq(guests.marketingConsent, true), sql`${newsletterAskedAt} IS NOT NULL`);

export async function newsletterConsents(accountId: string): Promise<NewsletterConsent[]> {
  const rows = await db
    .select({
      restaurantId: guests.restaurantId,
      restaurantName: restaurants.name,
      since: guests.marketingConsentAt,
      askedAt: newsletterAskedAt,
    })
    .from(guests)
    .innerJoin(restaurants, eq(guests.restaurantId, restaurants.id))
    .where(and(eq(guests.accountId, accountId), subscribed))
    .orderBy(asc(restaurants.name));
  return rows.map(({ askedAt, ...row }) => ({ ...row, since: row.since ?? askedAt }));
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
    const found = await tx
      .select()
      .from(guests)
      .where(and(eq(guests.accountId, accountId), eq(guests.restaurantId, restaurantId), subscribed))
      .for("update");
    const changed: (typeof guests.$inferSelect)[] = [];
    for (const row of found) {
      await leaveNewsletter(tx, { ...row, consented: row.marketingConsent });
      const [after] = await tx
        .update(guests)
        .set({ marketingConsent: false, marketingConsentAt: null, marketingConsentText: null, updatedAt: new Date() })
        .where(eq(guests.id, row.id))
        .returning();
      changed.push(after);
    }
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
