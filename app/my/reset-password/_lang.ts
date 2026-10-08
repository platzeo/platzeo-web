import { headers } from "next/headers";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { guestAccounts } from "@/lib/db/schema";
import { getGuestSession } from "@/lib/guest-auth";
import {
  guestAccountLang,
  guestAccountLangFromHeader,
  type GuestAccountLang,
} from "@/lib/guest-account-texts";

/**
 * The language of the two password-reset pages, by the rule of the other
 * guest account pages: a signed-in guest gets the language stored with the
 * account (so the page matches the header around it), everybody else the
 * browser's first language that we have texts for.
 */
export async function resetPageLang(): Promise<GuestAccountLang> {
  const session = await getGuestSession();
  if (session) {
    const [account] = await db
      .select({ locale: guestAccounts.locale })
      .from(guestAccounts)
      .where(eq(guestAccounts.id, session.id))
      .limit(1);
    if (account?.locale) return guestAccountLang(account.locale);
  }
  return guestAccountLangFromHeader((await headers()).get("accept-language"));
}
