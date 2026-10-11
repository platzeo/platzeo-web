import { redirect } from "next/navigation";
import { getGuestSession } from "@/lib/guest-auth";
import { db } from "@/lib/db";
import { guestAccounts, loyaltyCards } from "@/lib/db/schema";
import { count, eq } from "drizzle-orm";
import { getLoyaltyStrings, resolveGuestLang } from "@/lib/loyalty/guest-i18n";
import { claimGuestRecords } from "@/app/api/my/_lib/link-records";
import { DataSection } from "./_data";
import { SettingsForm } from "./_form";
import { PasswordSection } from "./_password";
import { NewsletterSection } from "./_newsletter";
import { newsletterConsents } from "@/app/api/my/_lib/newsletter";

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
      passwordHash: guestAccounts.passwordHash,
    })
    .from(guestAccounts)
    .where(eq(guestAccounts.id, user.id))
    .limit(1);

  // What the download and "delete my cards too" cover is what is linked now.
  await claimGuestRecords(user.id);
  const [cards] = await db.select({ n: count() }).from(loyaltyCards).where(eq(loyaltyCards.accountId, user.id));
  // The hash stays on the server; the form only learns whether there is one.
  const { passwordHash, ...profile } = account;

  const lang = resolveGuestLang(account.locale);
  const t = getLoyaltyStrings(lang).my;
  const day = new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Europe/Berlin",
  });
  const consents = (await newsletterConsents(user.id)).map((c) => ({
    restaurantId: c.restaurantId,
    restaurantName: c.restaurantName,
    since: c.since ? day.format(c.since) : null,
  }));

  return (
    <div className="max-w-lg mx-auto px-4 sm:px-6 py-8">
      <h1 className="text-2xl font-display font-semibold mb-1">{t.settingsTitle}</h1>
      <p className="text-sm text-[var(--color-on-surface-variant)] mb-8">{t.settingsSubtitle}</p>
      {/* Keyed by language: after a change the form starts again in the new one. */}
      <SettingsForm key={lang} account={{ ...profile, locale: lang }} />
      <PasswordSection lang={lang} email={account.email} hasPassword={passwordHash !== null} />
      <NewsletterSection lang={lang} consents={consents} />
      <DataSection lang={lang} email={account.email} hasPassword={passwordHash !== null} hasCards={(cards?.n ?? 0) > 0} />
    </div>
  );
}
