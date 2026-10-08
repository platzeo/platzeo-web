import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { guestAccounts } from "@/lib/db/schema";
import { guestAccountIsVerified, linkGuestRecordsToAccount } from "@/lib/guest-auth";

/**
 * Attach to the account what restaurants hold under its address: the guest
 * rows and their loyalty cards.
 *
 * The rule: once an address is proven, every guest row with that address at
 * any restaurant belongs to the account. A row can appear at any time (a
 * reservation or a card issued after the sign-up, a restaurant that corrects
 * a guest's address), so the link is not only made when a mailed link is
 * opened but wherever the account's data is read: after a password login, on
 * the card list, on a card's page, in the settings and for the download.
 *
 * "Same address" is what `linkGuestRecordsToAccount` compares: the account's
 * address trimmed and in lower case against `guests.email`, which every
 * writer stores trimmed and in lower case. Rows that already belong to an
 * account are left alone, and an account whose address nobody has proven
 * links nothing: anyone can register an address that is not theirs.
 *
 * The other direction is handled where it happens: a restaurant that changes
 * a guest row's address takes the row and its cards away from the account
 * (PUT /api/admin/guests/[id]).
 */
export async function claimGuestRecords(accountId: string): Promise<void> {
  const [account] = await db
    .select({ email: guestAccounts.email, emailVerifiedAt: guestAccounts.emailVerifiedAt })
    .from(guestAccounts)
    .where(eq(guestAccounts.id, accountId))
    .limit(1);
  if (!account || !guestAccountIsVerified(account)) return;
  await linkGuestRecordsToAccount(accountId, account.email);
}
