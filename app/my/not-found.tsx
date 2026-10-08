import Link from "next/link";
import { getGuestSession } from "@/lib/guest-auth";
import { getLoyaltyStrings } from "@/lib/loyalty/guest-i18n";
import { myLang } from "./_lib/lang";

/**
 * "Not found" inside the guest account: a card that is gone, or an address
 * that never was a page. Shown within the account's frame and in the
 * account's language; it used to be the German page of the marketing site,
 * without the way back to the cards.
 */
export default async function MyNotFound() {
  const session = await getGuestSession();
  const t = getLoyaltyStrings(await myLang(session?.id)).my;
  return (
    <div className="max-w-lg mx-auto px-4 sm:px-6 py-12" data-testid="my-not-found">
      <h1 className="text-2xl font-display font-semibold">{t.pageNotFoundTitle}</h1>
      <p className="text-sm text-[var(--color-on-surface-variant)] mt-2 leading-relaxed">{t.pageNotFoundBody}</p>
      <p className="text-sm mt-6">
        <Link
          href={session ? "/my" : "/my/login"}
          className="inline-flex min-h-11 items-center text-[var(--color-primary)] underline"
        >
          {session ? t.allCards : t.login}
        </Link>
      </p>
    </div>
  );
}
