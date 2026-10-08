// Public sign-up page of a restaurant's loyalty programme
// (https://<slug>.platzeo.de/loyalty). It follows the restaurant's design
// settings and booking language like the booking, manage and verify pages.

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LoyaltyFrame, loyaltyPanelClass, loyaltyPanelStyle } from "@/components/loyalty/loyalty-frame";
import { LoyaltySignupForm } from "@/components/loyalty/loyalty-signup-form";
import { mainRewardCost } from "@/lib/loyalty/card-state";
import { getLoyaltyStrings, guestUnitNames, resolveGuestLang } from "@/lib/loyalty/guest-i18n";
import { getGuestProgram } from "@/lib/loyalty/public";
import { walletAvailability } from "@/lib/loyalty/wallet-config";
import { getPublicRestaurant } from "@/lib/public-restaurant";
import { redirectOldSlugOrNotFound } from "@/lib/slug-redirects";
// 16 px text in the sign-up fields on touch screens (no zoom on iOS).
import "@/components/booking/guest-inputs.css";

interface Props {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const r = await getPublicRestaurant(slug);
  if (!r) return {};
  const t = getLoyaltyStrings(resolveGuestLang(r.bookingLanguage));
  // The restaurant's name. `pageTitle` is the headline of the booking page
  // ("Tisch reservieren"), which names nobody.
  return { title: t.signupPageTitle(r.name) };
}

export default async function LoyaltyLandingPage({ params }: Props) {
  const { slug } = await params;
  const r = await getPublicRestaurant(slug);
  // An old address of the restaurant redirects; anything else is a 404.
  if (!r) return redirectOldSlugOrNotFound(slug, "/loyalty");

  const loaded = await getGuestProgram(r.id);
  // No programme, or one that is switched off: there is nothing to show.
  if (!loaded || !loaded.program.active) notFound();
  const { program, rewards, running } = loaded;

  const lang = resolveGuestLang(r.bookingLanguage);
  const t = getLoyaltyStrings(lang);
  const units = guestUnitNames(program, lang);
  const cost = mainRewardCost(program);
  // The main reward stands on top of the page. Where the restaurant also
  // keeps it as a row of the reward list, "Weitere Belohnungen" would name it
  // a second time.
  const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const moreRewards = program.rewardTitle
    ? rewards.filter((reward) => !(reward.kind !== "coupon" && reward.cost === cost && sameText(reward.title, program.rewardTitle)))
    : rewards;
  const wallet = walletAvailability();
  const hasWallet = wallet.apple || wallet.google;
  const privacyUrl = typeof r.privacyUrl === "string" && /^https?:\/\//i.test(r.privacyUrl.trim()) ? r.privacyUrl.trim() : null;

  return (
    <LoyaltyFrame restaurant={r} slug={slug} primaryColor={program.primaryColor} logoUrl={program.logoUrl} t={t} label={t.programme}>
      <div className={loyaltyPanelClass} style={loyaltyPanelStyle}>
        {program.rewardTitle && (
          <div className="mb-6">
            <p className="font-display text-xl font-semibold break-words">{program.rewardTitle}</p>
            {cost > 0 && (
              <p className="text-sm text-[var(--color-on-surface-variant)] mt-1">
                {program.mode === "stamp"
                  ? t.collectStamps(cost, units.plural, program.rewardTitle)
                  : t.collectPoints(cost, units.plural, program.rewardTitle)}
              </p>
            )}
            {program.rewardDescription && (
              <p className="text-sm text-[var(--color-on-surface-variant)] mt-2 whitespace-pre-line break-words">
                {program.rewardDescription}
              </p>
            )}
          </div>
        )}

        {moreRewards.length > 0 && (
          <div className="mb-6">
            <h2 className="text-sm font-semibold mb-1">{t.moreRewards}</h2>
            <ul className="text-sm">
              {moreRewards.map((reward) => (
                <li key={reward.id} className="flex justify-between gap-4 py-1.5">
                  <span className="break-words min-w-0">{reward.title}</span>
                  {reward.cost > 0 && (
                    <span className="text-[var(--color-on-surface-variant)] whitespace-nowrap">
                      {t.rewardCost(reward.cost, reward.cost === 1 ? units.singular : units.plural)}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        <h2 className="font-display text-lg font-semibold mb-1">{t.signupHeading}</h2>
        {!running ? (
          <p className="text-sm text-[var(--color-on-surface-variant)]">{t.signupPaused}</p>
        ) : !program.signupPublic ? (
          <p className="text-sm text-[var(--color-on-surface-variant)]">{t.signupStaffOnly}</p>
        ) : (
          <>
            <p className="text-sm text-[var(--color-on-surface-variant)] mb-5">
              {t.signupIntro}
              {hasWallet ? ` ${t.signupIntroWallet}` : ""}
            </p>
            <LoyaltySignupForm
              slug={slug}
              lang={lang}
              requirePhone={program.signupRequirePhone}
              consentText={program.signupConsentText}
              privacyUrl={privacyUrl}
              restaurantName={r.name}
              hasWallet={hasWallet}
            />
          </>
        )}

        {program.terms && (
          <div className="mt-6 text-xs text-[var(--color-on-surface-variant)]">
            <p className="font-semibold">{t.terms}</p>
            <p className="whitespace-pre-line break-words">{program.terms}</p>
          </div>
        )}
      </div>
    </LoyaltyFrame>
  );
}
