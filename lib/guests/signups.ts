/**
 * Which event signups belong to a guest. Signups carry their own name and
 * address and at most a guest account (lib/db/schema.ts), so they belong to
 * the guest when the address is the same or the account is.
 */
import { eq, or, sql } from "drizzle-orm";
import { eventSignups } from "@/lib/db/schema";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";

/**
 * The signups of a person in a restaurant's events: same address, or made
 * from the same guest account. A placeholder address matches nothing. The
 * caller limits the query to the restaurant's events.
 */
export function signupsOfGuest(guest: { email: string; accountId: string | null }) {
  const byEmail = isPlaceholderEmail(guest.email)
    ? undefined
    : sql`lower(${eventSignups.email}) = ${guest.email.trim().toLowerCase()}`;
  const byAccount = guest.accountId ? eq(eventSignups.guestAccountId, guest.accountId) : undefined;
  if (!byEmail && !byAccount) return null;
  return byEmail && byAccount ? or(byEmail, byAccount)! : (byEmail ?? byAccount)!;
}
