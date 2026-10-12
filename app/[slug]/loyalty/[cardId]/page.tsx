// A guest's loyalty card (https://<slug>.platzeo.de/loyalty/<card id>), the
// page the card mail links to. It follows the restaurant's design settings
// and booking language like the booking, manage and verify pages.

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import QRCode from "qrcode";
import { LoyaltyFrame, loyaltyPanelClass, loyaltyPanelStyle } from "@/components/loyalty/loyalty-frame";
import { db } from "@/lib/db";
import { guests, loyaltyCards } from "@/lib/db/schema";
import { DEFAULT_TIMEZONE } from "@/lib/dates";
import { cardBalance, cardProgress, effectiveCardStatus, isUuid } from "@/lib/loyalty/card-state";
import { formatGuestDay, getLoyaltyStrings, guestUnitNames, resolveGuestLang } from "@/lib/loyalty/guest-i18n";
import { googleSaveButtonUrl } from "@/lib/loyalty/google-save-token";
import { getGuestProgram } from "@/lib/loyalty/public";
import { walletAvailability } from "@/lib/loyalty/wallet-config";
import { getPublicRestaurant } from "@/lib/public-restaurant";
import { rootOrigin } from "@/lib/restaurant-url";
import { redirectOldSlugOrNotFound } from "@/lib/slug-redirects";

interface Props {
  params: Promise<{ slug: string; cardId: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const r = await getPublicRestaurant(slug);
  // The address is the key to the card: it must not end up in a search index.
  const robots = { index: false, follow: false };
  if (!r) return { robots };
  const t = getLoyaltyStrings(resolveGuestLang(r.bookingLanguage));
  return { title: t.cardPageTitle(r.name), robots };
}

export default async function LoyaltyCardPage({ params }: Props) {
  const { slug, cardId } = await params;
  const r = await getPublicRestaurant(slug);
  // Printed cards and wallet passes keep the address they were issued with.
  if (!r) return redirectOldSlugOrNotFound(slug, `/loyalty/${encodeURIComponent(cardId)}`);

  const loaded = await getGuestProgram(r.id);
  // Not a card id (a card number typed into the address, say): no such page.
  if (!loaded || !isUuid(cardId)) notFound();
  const { program, rewards, running } = loaded;

  const [row] = await db
    .select({ card: loyaltyCards, guest: guests })
    .from(loyaltyCards)
    .innerJoin(guests, eq(loyaltyCards.guestId, guests.id))
    .where(and(eq(loyaltyCards.id, cardId), eq(loyaltyCards.programId, program.id)))
    .limit(1);
  if (!row) notFound();
  const { card, guest } = row;

  const lang = resolveGuestLang(r.bookingLanguage);
  const t = getLoyaltyStrings(lang);
  const units = guestUnitNames(program, lang);

  // Blocked / expired cards show no QR code and no wallet buttons - the
  // staff scan endpoint and both wallet routes reject them anyway.
  const status = effectiveCardStatus(card);
  const usable = status === "active";
  const qrDataUrl = usable
    ? await QRCode.toDataURL(card.qrToken, { errorCorrectionLevel: "M", margin: 2, width: 480 })
    : null;

  const progress = cardProgress(card, program);
  const balance = cardBalance(card, program);
  const wallet = walletAvailability();
  const showWallet = usable && (wallet.apple || wallet.google);

  return (
    <LoyaltyFrame restaurant={r} slug={slug} primaryColor={program.primaryColor} logoUrl={program.logoUrl} t={t} label={t.card}>
      <div className={loyaltyPanelClass} style={loyaltyPanelStyle}>
        <p className="font-display text-lg font-semibold break-words [overflow-wrap:anywhere]">
          {guest.firstName} {guest.lastName}
        </p>
        <p className="text-sm text-[var(--color-on-surface-variant)]">
          {t.cardNumber}: <span className="font-mono">{card.cardNumber}</span>
        </p>
        {program.cardHeroMessage && (
          <p className="text-sm text-[var(--color-on-surface-variant)] mt-1 break-words">{program.cardHeroMessage}</p>
        )}

        <div className="mt-6" data-testid="loyalty-progress">
          <p className="font-display text-3xl font-bold leading-tight text-[var(--color-primary-text,var(--color-primary))]">
            {progress.target > 0 ? t.ofTarget(progress.current, progress.target, units) : t.balance(balance, units)}
          </p>
          {progress.target > 0 && (
            <div
              className="h-2 rounded-full overflow-hidden mt-3 bg-[var(--color-surface-container)]"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={progress.target}
              aria-valuenow={Math.min(progress.current, progress.target)}
            >
              <div className="h-full rounded-full gradient-primary" style={{ width: `${progress.percent}%` }} />
            </div>
          )}
          {program.rewardTitle && progress.target > 0 && (
            <p className="text-sm mt-3 break-words">
              {progress.rewardReady ? (
                <>
                  <span className="font-semibold">{t.rewardReady}:</span> {program.rewardTitle}.{" "}
                  <span className="text-[var(--color-on-surface-variant)]">{t.rewardReadyHint}</span>
                </>
              ) : (
                <span className="text-[var(--color-on-surface-variant)]">
                  {t.missing(progress.missing, units, program.rewardTitle)}
                </span>
              )}
            </p>
          )}
          {program.rewardTitle && progress.target === 0 && (
            <p className="text-sm text-[var(--color-on-surface-variant)] mt-3 break-words">{program.rewardTitle}</p>
          )}
          <p className="text-sm text-[var(--color-on-surface-variant)] mt-2">
            {card.redeemedCount > 0 && t.redeemedTimes(card.redeemedCount)}
            {card.redeemedCount > 0 && card.expiresAt && usable && " · "}
            {card.expiresAt && usable && t.validUntil(formatGuestDay(card.expiresAt, lang, DEFAULT_TIMEZONE))}
          </p>
        </div>

        {!running && usable && <p className="text-sm mt-4">{t.pausedBody}</p>}

        {usable && qrDataUrl ? (
          <div className="mt-6 flex flex-col items-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qrDataUrl} alt={t.qrAlt} width={208} height={208} className="w-52 h-52 rounded-lg bg-white" />
            <p className="text-sm text-[var(--color-on-surface-variant)] mt-2 text-center">{t.qrHint}</p>
          </div>
        ) : (
          <div className="mt-6" role="status" data-testid="loyalty-card-unusable">
            <p className="font-semibold text-[var(--color-error)]">
              {status === "expired" ? t.expiredTitle : t.blockedTitle}
            </p>
            <p className="text-sm text-[var(--color-on-surface-variant)] mt-1">
              {status === "expired" ? t.expiredBody : t.blockedBody}
            </p>
          </div>
        )}

        {rewards.length > 0 && (
          <div className="mt-8">
            <h2 className="text-sm font-semibold mb-1">{t.yourRewards}</h2>
            <ul className="text-sm">
              {rewards.map((reward) => (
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

        {showWallet && (
          <div className="mt-8">
            <h2 className="text-sm font-semibold mb-3">{t.saveToWallet}</h2>
            <div className="flex flex-wrap items-center gap-3">
              {wallet.apple && (
                <a href={`/api/${slug}/loyalty/cards/${card.id}/apple.pkpass`} className="inline-block">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/logos/wallet-badges/add-to-apple-wallet.svg"
                    alt={t.appleAlt}
                    width={173}
                    height={54}
                    className="block h-[54px] w-auto"
                  />
                </a>
              )}
              {wallet.google && (
                <a href={googleSaveButtonUrl(slug, card.id, { relative: true })} className="inline-block">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/logos/wallet-badges/add-to-google-wallet.svg"
                    alt={t.googleAlt}
                    width={195}
                    height={54}
                    className="block h-[54px] w-auto"
                  />
                </a>
              )}
            </div>
          </div>
        )}

        <p className="mt-8 text-sm text-[var(--color-on-surface-variant)]">
          {t.accountPrompt}{" "}
          <a
            href={`${rootOrigin()}/my/signup`}
            className="underline text-[var(--color-primary-text,var(--color-primary))]"
          >
            {t.accountLink}
          </a>{" "}
          {t.accountPromptRest}
        </p>
      </div>
    </LoyaltyFrame>
  );
}
