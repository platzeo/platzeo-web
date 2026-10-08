import { headers } from "next/headers";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { guestAccounts } from "@/lib/db/schema";
import { guestLangFromHeader, resolveGuestLang, type GuestLang } from "@/lib/loyalty/guest-i18n";

/**
 * The language of the guest account pages. A signed-in guest gets the
 * language stored with the account (chosen in the settings, or taken from
 * the browser at sign-up); everybody else the browser's first language that
 * we have texts for.
 */
export async function myLang(accountId?: string | null): Promise<GuestLang> {
  if (accountId) {
    const [account] = await db
      .select({ locale: guestAccounts.locale })
      .from(guestAccounts)
      .where(eq(guestAccounts.id, accountId))
      .limit(1);
    if (account?.locale) return resolveGuestLang(account.locale);
  }
  return guestLangFromHeader((await headers()).get("accept-language"));
}
