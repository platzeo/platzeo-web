import { redirectOldSlugOrNotFound } from "@/lib/slug-redirects";
import Link from "next/link";
import { db } from "@/lib/db";
import { loyaltyCards, loyaltyPrograms, restaurants, guests } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import QRCode from "qrcode";
import { Gift, ShieldOff, UtensilsCrossed } from "lucide-react";
import { isGoogleWalletConfigured } from "@/lib/loyalty/google-pass";
import { unitPlural } from "@/lib/loyalty/units";

interface Props {
  params: Promise<{ slug: string; cardId: string }>;
}

/** True when the card's validity date has passed (evaluated per request). */
function isPastExpiry(expiresAt: Date | null): boolean {
  return !!expiresAt && new Date(expiresAt).getTime() < Date.now();
}

export default async function LoyaltyCardPage({ params }: Props) {
  const { slug, cardId } = await params;

  const [row] = await db
    .select({
      card: loyaltyCards,
      program: loyaltyPrograms,
      restaurant: restaurants,
      guest: guests,
    })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .innerJoin(restaurants, eq(loyaltyPrograms.restaurantId, restaurants.id))
    .innerJoin(guests, eq(loyaltyCards.guestId, guests.id))
    .where(and(eq(loyaltyCards.id, cardId), eq(restaurants.slug, slug)))
    .limit(1);

  // Printed cards and wallet passes keep the address they were issued with.
  if (!row) return redirectOldSlugOrNotFound(slug, `/loyalty/${encodeURIComponent(cardId)}`);
  const { card, program, restaurant, guest } = row;

  const color = program.primaryColor || restaurant.primaryColor || "#14422b";

  // Blocked / expired cards show no QR code and no wallet buttons - the
  // staff scan endpoint and both wallet routes reject them anyway.
  const dateExpired = isPastExpiry(card.expiresAt);
  const usable = card.status === "active" && !dateExpired;
  const blockedLabel =
    card.status === "expired" || dateExpired ? "Karte abgelaufen" : "Karte gesperrt";
  const blockedHint =
    card.status === "expired" || dateExpired
      ? "Diese Treuekarte ist abgelaufen und kann nicht mehr verwendet werden. Bitte wende dich an das Restaurant."
      : "Diese Treuekarte wurde gesperrt und kann derzeit nicht verwendet werden. Bitte wende dich an das Restaurant.";

  const qrDataUrl = usable
    ? await QRCode.toDataURL(card.qrToken, {
        errorCorrectionLevel: "M",
        margin: 1,
        width: 320,
      })
    : null;

  const unit = unitPlural(program);
  const progress =
    program.mode === "stamp"
      ? { label: unit, value: `${card.stampCount} / ${program.stampsRequired}` }
      : { label: unit, value: String(card.pointsBalance) };

  const googleAvailable = isGoogleWalletConfigured();

  return (
    <main className="min-h-screen bg-slate-50 pb-12">
      <div
        className="text-white"
        style={{ background: `linear-gradient(135deg, ${color}, ${color}cc)` }}
      >
        <div className="max-w-lg mx-auto px-6 pt-8 pb-6 text-center">
          <div className="flex items-center justify-center gap-3 mb-3">
            <div className="w-10 h-10 rounded-lg bg-white/15 flex items-center justify-center overflow-hidden">
              {restaurant.logoUrl ? (
                <img src={restaurant.logoUrl} alt="" className="w-full h-full object-cover" />
              ) : (
                <UtensilsCrossed className="w-5 h-5" />
              )}
            </div>
            <h1 className="font-display text-xl font-bold">{restaurant.name}</h1>
          </div>
          <div className="inline-flex items-center gap-2 bg-white/15 px-3 py-1 rounded-full text-sm">
            <Gift className="w-4 h-4" /> Treuekarte
          </div>
        </div>
      </div>

      <div className="max-w-lg mx-auto px-4 sm:px-6 pt-6 space-y-4">
        <div className="bg-white rounded-2xl shadow-lg border border-slate-100 overflow-hidden">
          <div
            className="px-6 py-4 text-white"
            style={{ background: `linear-gradient(135deg, ${color}, ${color}cc)` }}
          >
            <div className="text-xs uppercase tracking-wide text-white/75">Belohnung</div>
            <div className="text-lg font-semibold">{program.rewardTitle}</div>
          </div>

          <div className="p-6">
            <div className="text-xs uppercase tracking-wide text-slate-400">Karte</div>
            <div className="font-mono text-sm text-slate-700">{card.cardNumber}</div>
            <div className="text-sm text-slate-500 mt-1">
              {guest.firstName} {guest.lastName}
            </div>

            <div className="mt-5 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-xs uppercase tracking-wide text-slate-400">{progress.label}</div>
                <div className="text-3xl font-bold leading-tight" style={{ color }}>{progress.value}</div>
              </div>
              {qrDataUrl ? (
                <img src={qrDataUrl} alt="QR" className="w-28 h-28 sm:w-32 sm:h-32 shrink-0" />
              ) : (
                <div className="w-28 h-28 sm:w-32 sm:h-32 shrink-0 rounded-lg bg-slate-100 border border-slate-200 flex flex-col items-center justify-center text-slate-400 text-xs text-center px-2">
                  <ShieldOff className="w-6 h-6 mb-1" />
                  {blockedLabel}
                </div>
              )}
            </div>
            {!usable && (
              <div className="mt-4 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                <span className="font-medium">{blockedLabel}.</span> {blockedHint}
              </div>
            )}
          </div>
        </div>

        {usable && (
        <div className="bg-white rounded-2xl shadow-lg border border-slate-100 p-6">
          <div className="text-sm font-medium text-slate-700 mb-3">Karte speichern</div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <a
              href={`/api/${slug}/loyalty/cards/${cardId}/apple.pkpass`}
              aria-label="Zu Apple Wallet hinzufügen"
              className="inline-block"
            >
              <img
                src="/logos/wallet-badges/add-to-apple-wallet.svg"
                alt="Zu Apple Wallet hinzufügen"
                width={173}
                height={54}
                className="block h-[54px] w-auto"
              />
            </a>
            {googleAvailable ? (
              <a
                href={`/api/${slug}/loyalty/cards/${cardId}/google-save`}
                aria-label="Zu Google Wallet hinzufügen"
                className="inline-block"
              >
                <img
                  src="/logos/wallet-badges/add-to-google-wallet.svg"
                  alt="Zu Google Wallet hinzufügen"
                  width={195}
                  height={54}
                  className="block h-[54px] w-auto"
                />
              </a>
            ) : (
              <div className="text-xs text-slate-400 text-center w-full">
                Google Wallet ist für diese Installation noch nicht konfiguriert.
              </div>
            )}
          </div>
        </div>
        )}

        <div className="bg-white rounded-2xl shadow-lg border border-slate-100 p-6 text-sm text-slate-600">
          <p className="font-medium text-slate-800 mb-1">Willst du alle deine Karten sehen?</p>
          <p>
            <Link href="/my/signup" className="underline" style={{ color }}>
              Erstelle ein Konto
            </Link>{" "}
            - dann findest du alle deine Treuekarten an einem Ort.
          </p>
        </div>
      </div>
    </main>
  );
}
