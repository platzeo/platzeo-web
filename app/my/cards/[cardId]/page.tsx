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

function StampGrid({
  count,
  required,
  color,
}: {
  count: number;
  required: number;
  color: string;
}) {
  if (required > 20) {
    const pct = Math.min(100, Math.round((count / required) * 100));
    return (
      <div className="mt-4">
        <div className="flex justify-between text-xs text-white/70 mb-1.5">
          <span>{count} Stempel gesammelt</span>
          <span>{required} benötigt</span>
        </div>
        <div className="h-2 rounded-full bg-white/20 overflow-hidden">
          <div
            className="h-full rounded-full bg-white"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
    );
  }

  const cols = required <= 5 ? required : Math.ceil(required / 2);
  return (
    <div
      className="mt-4 grid gap-2"
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
    >
      {Array.from({ length: required }).map((_, i) => (
        <div
          key={i}
          className={`aspect-square rounded-lg border-2 flex items-center justify-center transition-colors ${
            i < count
              ? "bg-white/90 border-white"
              : "bg-white/10 border-white/30"
          }`}
        >
          {i < count && (
            <svg
              className="w-3/5 h-3/5"
              viewBox="0 0 24 24"
              fill="none"
              stroke={color}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="20 6 9 17 4 12" />
            </svg>
          )}
        </div>
      ))}
    </div>
  );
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
  const qr = await QRCode.toDataURL(card.qrToken, {
    errorCorrectionLevel: "M",
    margin: 1,
    width: 320,
  });
  const googleAvailable = isGoogleWalletConfigured();

  return (
    <div className="max-w-lg mx-auto px-4 sm:px-6 py-6">
      <Link
        href="/my"
        className="inline-flex items-center gap-1 text-sm text-[var(--color-outline)] hover:text-[var(--color-on-surface)] mb-5 transition-colors"
      >
        <ChevronLeft className="w-4 h-4" />
        Alle Karten
      </Link>

      {/* Main card */}
      <div
        className="rounded-2xl p-6 text-white shadow-xl mb-4"
        style={{ background: `linear-gradient(135deg, ${color}, ${color}cc)` }}
      >
        {/* Header */}
        <div className="flex items-center gap-2 mb-1">
          {restaurant.logoUrl && (
            <img
              src={restaurant.logoUrl}
              alt=""
              className="w-6 h-6 rounded object-cover"
            />
          )}
          <span className="text-sm font-medium opacity-90">
            {restaurant.name}
          </span>
        </div>

        <div className="text-xs uppercase tracking-wide opacity-60 mt-3">
          {program.rewardTitle}
        </div>

        {/* Stamp grid or points */}
        {program.mode === "stamp" ? (
          <StampGrid
            count={card.stampCount}
            required={program.stampsRequired ?? 10}
            color={color}
          />
        ) : (
          <div className="mt-3">
            <div className="text-4xl font-bold tabular-nums">
              {card.pointsBalance}
            </div>
            <div className="text-sm opacity-70 mt-0.5">Punkte</div>
          </div>
        )}

        {/* QR code + card number */}
        <div className="mt-5 flex items-end justify-between gap-4">
          <div className="font-mono text-[11px] opacity-60">{card.cardNumber}</div>
          <img
            src={qr}
            alt="QR-Code"
            className="w-24 h-24 rounded-lg bg-white p-1.5 shrink-0"
          />
        </div>
      </div>

      {/* Wallet save */}
      <div className="bg-white rounded-2xl border border-[var(--color-surface-container)] p-5">
        <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-4">
          Karte speichern
        </p>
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
