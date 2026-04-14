import { notFound } from "next/navigation";
import Link from "next/link";
import { db } from "@/lib/db";
import { loyaltyCards, loyaltyPrograms, restaurants, guests } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import QRCode from "qrcode";
import { Gift, UtensilsCrossed } from "lucide-react";
import { isGoogleWalletConfigured } from "@/lib/loyalty/google-pass";

interface Props {
  params: Promise<{ slug: string; cardId: string }>;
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

  if (!row) notFound();
  const { card, program, restaurant, guest } = row;

  const color = program.primaryColor || restaurant.primaryColor || "#14422b";
  const qrDataUrl = await QRCode.toDataURL(card.qrToken, {
    errorCorrectionLevel: "M",
    margin: 1,
    width: 320,
  });

  const progress =
    program.mode === "stamp"
      ? { label: "Stempel", value: `${card.stampCount} / ${program.stampsRequired}` }
      : { label: "Punkte", value: String(card.pointsBalance) };

  const googleAvailable = isGoogleWalletConfigured();

  return (
    <main className="min-h-screen bg-slate-50 pb-16">
      <div
        className="relative overflow-hidden text-white"
        style={{ background: `linear-gradient(135deg, ${color}, ${color}cc)` }}
      >
        <div className="max-w-lg mx-auto px-6 py-10 text-center">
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
          <div className="inline-flex items-center gap-2 bg-white/15 px-3 py-1 rounded-full text-sm mb-2">
            <Gift className="w-4 h-4" /> Treuekarte
          </div>
          <p className="text-lg font-semibold mt-2">{program.rewardTitle}</p>
        </div>
      </div>

      <div className="max-w-lg mx-auto px-4 sm:px-6 -mt-6 space-y-4">
        <div className="bg-white rounded-2xl shadow-xl p-6">
          <div className="text-xs uppercase tracking-wide text-slate-400">Karte</div>
          <div className="font-mono text-sm text-slate-700">{card.cardNumber}</div>
          <div className="text-sm text-slate-500 mt-1">
            {guest.firstName} {guest.lastName}
          </div>

          <div className="mt-5 flex items-center justify-between">
            <div>
              <div className="text-xs uppercase tracking-wide text-slate-400">{progress.label}</div>
              <div className="text-2xl font-bold" style={{ color }}>{progress.value}</div>
            </div>
            <img src={qrDataUrl} alt="QR" className="w-32 h-32" />
          </div>
        </div>

        <div className="bg-white rounded-2xl shadow-xl p-6 space-y-3">
          <div className="text-sm font-medium text-slate-700">Karte speichern</div>
          <a
            href={`/api/${slug}/loyalty/cards/${cardId}/apple.pkpass`}
            className="block w-full py-3 rounded-lg text-center font-semibold bg-black text-white"
          >
            Zu Apple Wallet hinzufügen
          </a>
          {googleAvailable ? (
            <a
              href={`/api/${slug}/loyalty/cards/${cardId}/google-save`}
              className="block w-full py-3 rounded-lg text-center font-semibold border border-slate-200 text-slate-800 bg-white"
            >
              Zu Google Wallet hinzufügen
            </a>
          ) : (
            <div className="text-xs text-slate-400 text-center">
              Google Wallet ist für diese Installation noch nicht konfiguriert.
            </div>
          )}
        </div>

        <div className="bg-white rounded-2xl shadow-xl p-6 text-sm text-slate-600">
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
