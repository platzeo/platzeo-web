// Public sign-up page of a restaurant's loyalty programme
// (https://<slug>.platzeo.de/loyalty). It follows the restaurant's design
// settings and booking language like the booking, manage and verify pages.

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LoyaltyFrame, LoyaltySection, RewardList } from "@/components/loyalty/loyalty-frame";
import { LoyaltySignupForm } from "@/components/loyalty/loyalty-signup-form";
import { guestOrigin } from "@/lib/custom-domain/active";
import { mainRewardCost, mirrorsMainReward } from "@/lib/loyalty/card-state";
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
  const title = t.signupPageTitle(r.name);
  const description = t.signupIntro;
  const url = `${await guestOrigin(slug)}/loyalty`;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, locale: t.htmlLang === "en" ? "en_GB" : "de_DE", type: "website" },
  };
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
  const moreRewards = rewards.filter((reward) => !mirrorsMainReward(program, reward));
  const wallet = walletAvailability();
  const hasWallet = wallet.apple || wallet.google;
  const privacyUrl = typeof r.privacyUrl === "string" && /^https?:\/\//i.test(r.privacyUrl.trim()) ? r.privacyUrl.trim() : null;

  const rewardRows = moreRewards.map((reward) => ({
    id: reward.id,
    title: reward.title,
    cost: reward.cost > 0 ? t.rewardCost(reward.cost, reward.cost === 1 ? units.singular : units.plural) : null,
  }));

  return (
    <LoyaltyFrame restaurant={r} slug={slug} primaryColor={program.primaryColor} logoUrl={program.logoUrl} t={t} label={t.programme}>
      {program.rewardTitle ? (
        <LoyaltySection heading={program.rewardTitle}>
          {cost > 0 && (
            <p className="text-lg lg:text-xl leading-relaxed">
              {program.mode === "stamp"
                ? t.collectStamps(cost, units.plural)
                : t.collectPoints(cost, units.plural)}
            </p>
          )}
          {program.rewardDescription && (
            <p className="mt-3 text-[var(--color-on-surface-variant)] whitespace-pre-line break-words">
              {program.rewardDescription}
            </p>
          )}
          {rewardRows.length > 0 && (
            <div className="mt-8">
              <h3 className="font-display text-lg font-bold mb-1">{t.moreRewards}</h3>
              <RewardList rows={rewardRows} />
            </div>
          )}
        </LoyaltySection>
      ) : (
        rewardRows.length > 0 && (
          <LoyaltySection heading={t.moreRewards}>
            <RewardList rows={rewardRows} />
          </LoyaltySection>
        )
      )}

      <LoyaltySection heading={t.signupHeading}>
        {!running ? (
          <p className="text-[var(--color-on-surface-variant)]">{t.signupPaused}</p>
        ) : !program.signupPublic ? (
          <p className="text-[var(--color-on-surface-variant)]">{t.signupStaffOnly}</p>
        ) : (
          <>
            <p className="text-[var(--color-on-surface-variant)] mb-6">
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
      </LoyaltySection>

      {program.terms && (
        <LoyaltySection heading={t.terms}>
          <p className="text-sm text-[var(--color-on-surface-variant)] whitespace-pre-line break-words">{program.terms}</p>
        </LoyaltySection>
      )}
    </LoyaltyFrame>
  );
}
