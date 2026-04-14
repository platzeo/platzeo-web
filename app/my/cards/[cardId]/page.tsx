import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import QRCode from "qrcode";
import { ChevronLeft } from "lucide-react";
import { getGuestSession } from "@/lib/guest-auth";
import { db } from "@/lib/db";
import { loyaltyCards, loyaltyPrograms, restaurants } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { isGoogleWalletConfigured } from "@/lib/loyalty/google-pass";

interface Props {
  params: Promise<{ cardId: string }>;
}

export default async function MyCardDetail({ params }: Props) {
  const user = await getGuestSession();
  const { cardId } = await params;
  if (!user) redirect(`/my/login?next=/my/cards/${cardId}`);

  const [row] = await db
    .select({
      card: loyaltyCards,
      program: loyaltyPrograms,
      restaurant: restaurants,
    })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .innerJoin(restaurants, eq(loyaltyPrograms.restaurantId, restaurants.id))
    .where(and(eq(loyaltyCards.id, cardId), eq(loyaltyCards.accountId, user.id)))
    .limit(1);

  if (!row) notFound();
  const { card, program, restaurant } = row;
  const color = program.primaryColor || restaurant.primaryColor || "#14422b";
  const qr = await QRCode.toDataURL(card.qrToken, { errorCorrectionLevel: "M", margin: 1, width: 320 });
  const progress =
    program.mode === "stamp"
      ? { label: "Stempel", value: `${card.stampCount} / ${program.stampsRequired}` }
      : { label: "Punkte", value: String(card.pointsBalance) };
  const googleAvailable = isGoogleWalletConfigured();

  return (
    <div className="max-w-lg mx-auto px-4 sm:px-6 py-6">
      <Link href="/my" className="inline-flex items-center gap-1 text-sm text-slate-500 mb-4 hover:text-slate-800">
        <ChevronLeft className="w-4 h-4" /> Alle Karten
      </Link>

      <div
        className="rounded-2xl p-6 text-white shadow-xl mb-4"
        style={{ background: `linear-gradient(135deg, ${color}, ${color}cc)` }}
      >
        <div className="text-sm opacity-90 mb-3">{restaurant.name}</div>
        <div className="text-xs uppercase tracking-wide opacity-75">{progress.label}</div>
        <div className="text-3xl font-bold">{progress.value}</div>
        <div className="mt-3 text-sm opacity-90">{program.rewardTitle}</div>
        <div className="mt-4 flex items-center justify-between">
          <div className="font-mono text-[11px] opacity-75">{card.cardNumber}</div>
          <img src={qr} alt="QR" className="w-28 h-28 rounded bg-white p-1.5" />
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 p-5">
        <div className="text-sm font-medium text-slate-700 mb-3">Karte speichern</div>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <a
            href={`/api/${restaurant.slug}/loyalty/cards/${cardId}/apple.pkpass`}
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
          {googleAvailable && (
            <a
              href={`/api/${restaurant.slug}/loyalty/cards/${cardId}/google-save`}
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
          )}
        </div>
      </div>
    </div>
  );
}
