import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import QRCode from "qrcode";
import { ChevronLeft } from "lucide-react";
import { and, eq } from "drizzle-orm";
import { getGuestSession } from "@/lib/guest-auth";
import { db } from "@/lib/db";
import { loyaltyCards, loyaltyPrograms, restaurants } from "@/lib/db/schema";
import { DEFAULT_PRIMARY_COLOR, isValidHex, primaryFillColors } from "@/lib/booking-styling";
import { DEFAULT_TIMEZONE } from "@/lib/dates";
import { loyaltyAccessFor } from "@/lib/loyalty/access";
import { cardProgress, effectiveCardStatus, isUuid } from "@/lib/loyalty/card-state";
import { formatGuestDay, getLoyaltyStrings, guestUnitNames } from "@/lib/loyalty/guest-i18n";
import { walletAvailability } from "@/lib/loyalty/wallet-config";
import { googleSaveEndpoint, issueGoogleSaveToken } from "@/lib/loyalty/google-save-token";
import { GoogleWalletButton } from "@/components/loyalty/google-wallet-button";
import { guestOrigin } from "@/lib/custom-domain/active";
import { appleWalletUrl } from "@/lib/restaurant-url";
import { claimGuestRecords } from "@/app/api/my/_lib/link-records";
import { ownImagePath } from "@/lib/own-image";
import { myLang } from "../../_lib/lang";

interface Props {
  params: Promise<{ cardId: string }>;
}

export default async function MyCardDetail({ params }: Props) {
  const user = await getGuestSession();
  const { cardId } = await params;
  // Not a card id: there is no such card, and nothing to come back to after a login.
  if (!isUuid(cardId)) notFound();
  if (!user) redirect(`/my/login?next=/my/cards/${cardId}`);
  const lang = await myLang(user.id);
  const strings = getLoyaltyStrings(lang);
  const t = strings.my;

  // The card may be newer than the last look at the list.
  await claimGuestRecords(user.id);

  const [row] = await db
    .select({ card: loyaltyCards, program: loyaltyPrograms, restaurant: restaurants })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .innerJoin(restaurants, eq(loyaltyPrograms.restaurantId, restaurants.id))
    .where(and(eq(loyaltyCards.id, cardId), eq(loyaltyCards.accountId, user.id)))
    .limit(1);

  if (!row) notFound();
  const { card, program, restaurant } = row;
  const raw = program.primaryColor || restaurant.primaryColor;
  const color = primaryFillColors(isValidHex(raw) ? raw : DEFAULT_PRIMARY_COLOR);
  const units = guestUnitNames(program, lang);
  const progress = cardProgress(card, program);
  const status = effectiveCardStatus(card);
  const usable = status === "active";
  // A blocked or expired card shows no QR code: staff could not use it anyway.
  const qr = usable ? await QRCode.toDataURL(card.qrToken, { errorCorrectionLevel: "M", margin: 2, width: 480 }) : null;
  const wallet = walletAvailability();
  const running = program.active && (await loyaltyAccessFor(restaurant.id)) === "full";
  const logo = ownImagePath(program.logoUrl) ?? ownImagePath(restaurant.logoUrl);

  return (
    <div className="max-w-lg mx-auto px-4 sm:px-6 py-6">
      <Link
        href="/my"
        className="inline-flex items-center gap-1 min-h-11 text-sm text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] mb-3 transition-colors"
      >
        <ChevronLeft className="w-4 h-4" />
        {t.allCards}
      </Link>

      <div
        className="rounded-2xl p-6 mb-6"
        style={{ background: `linear-gradient(135deg, ${color.fill}, ${color.container})`, color: color.on }}
      >
        <div className="flex items-center gap-2">
          {logo && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt="" className="w-6 h-6 rounded object-cover" />
          )}
          <span className="text-sm font-medium break-words min-w-0">{restaurant.name}</span>
        </div>

        <p className="text-3xl font-bold tabular-nums mt-4">
          {progress.target > 0
            ? strings.ofTarget(progress.current, progress.target, units)
            : strings.balance(progress.current, units)}
        </p>
        {progress.target > 0 && (
          <div
            className="h-2 rounded-full overflow-hidden mt-3"
            style={{ backgroundColor: "rgba(127,127,127,0.35)" }}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={progress.target}
            aria-valuenow={Math.min(progress.current, progress.target)}
          >
            <div className="h-full rounded-full" style={{ width: `${progress.percent}%`, backgroundColor: color.on }} />
          </div>
        )}
        {program.rewardTitle && (
          <p className="text-sm mt-3 break-words">
            {progress.target > 0
              ? progress.rewardReady
                ? `${strings.rewardReady}: ${program.rewardTitle}`
                : strings.missing(progress.missing, units, program.rewardTitle)
              : program.rewardTitle}
          </p>
        )}
        <p className="font-mono text-xs mt-4">{card.cardNumber}</p>
      </div>

      {usable && qr ? (
        <div className="flex flex-col items-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr} alt={strings.qrAlt} width={208} height={208} className="w-52 h-52 rounded-lg bg-white" />
          <p className="text-sm text-[var(--color-on-surface-variant)] mt-2 text-center">{strings.qrHint}</p>
          {progress.rewardReady && (
            <p className="text-sm text-[var(--color-on-surface-variant)] mt-1 text-center">{strings.rewardReadyHint}</p>
          )}
        </div>
      ) : (
        <div role="status">
          <p className="font-semibold text-[var(--color-error)]">
            {status === "expired" ? strings.expiredTitle : strings.blockedTitle}
          </p>
          <p className="text-sm text-[var(--color-on-surface-variant)] mt-1">
            {status === "expired" ? strings.expiredBody : strings.blockedBody}
          </p>
        </div>
      )}

      <p className="text-sm text-[var(--color-on-surface-variant)] mt-6">
        {card.redeemedCount > 0 && strings.redeemedTimes(card.redeemedCount)}
        {card.redeemedCount > 0 && card.expiresAt && usable && " · "}
        {card.expiresAt && usable && strings.validUntil(formatGuestDay(card.expiresAt, lang, DEFAULT_TIMEZONE))}
      </p>
      {!running && usable && <p className="text-sm mt-2">{strings.pausedBody}</p>}

      {usable && (wallet.apple || wallet.google) && (
        <div className="mt-8">
          <h2 className="text-sm font-semibold mb-3">{strings.saveToWallet}</h2>
          <div className="flex flex-wrap items-center gap-3">
            {wallet.apple && (
              <a href={appleWalletUrl(await guestOrigin(restaurant.slug), restaurant.slug, card.id)} className="inline-block">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/logos/wallet-badges/add-to-apple-wallet.svg"
                  alt={strings.appleAlt}
                  width={173}
                  height={54}
                  className="block h-[54px] w-auto"
                />
              </a>
            )}
            {wallet.google && (
              <GoogleWalletButton
                endpoint={googleSaveEndpoint(restaurant.slug, card.id)}
                token={issueGoogleSaveToken(card.id) ?? ""}
                alt={strings.googleAlt}
                tapAgain={strings.walletGoogleTapAgain}
                offline={strings.walletGoogleOffline}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
