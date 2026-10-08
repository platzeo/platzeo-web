import { redirect } from "next/navigation";
import { getGuestSession } from "@/lib/guest-auth";
import { db } from "@/lib/db";
import { guestAccounts } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { getLoyaltyStrings, resolveGuestLang } from "@/lib/loyalty/guest-i18n";
import { SettingsForm } from "./_form";

export default async function SettingsPage() {
  const user = await getGuestSession();
  if (!user) redirect("/my/login?next=/my/settings");

  const [account] = await db
    .select({
      firstName: guestAccounts.firstName,
      lastName: guestAccounts.lastName,
      email: guestAccounts.email,
      phone: guestAccounts.phone,
      locale: guestAccounts.locale,
    })
    .from(guestAccounts)
    .where(eq(guestAccounts.id, user.id))
    .limit(1);

  const lang = resolveGuestLang(account.locale);
  const t = getLoyaltyStrings(lang).my;

  return (
    <div className="max-w-lg mx-auto px-4 sm:px-6 py-8">
      <h1 className="text-2xl font-display font-semibold mb-1">{t.settingsTitle}</h1>
      <p className="text-sm text-[var(--color-on-surface-variant)] mb-8">{t.settingsSubtitle}</p>
      {/* Keyed by language: after a change the form starts again in the new one. */}
      <SettingsForm key={lang} account={{ ...account, locale: lang }} />
    </div>
  );
}
