import { redirect } from "next/navigation";
import Link from "next/link";
import { Gift } from "lucide-react";
import { getGuestSession } from "@/lib/guest-auth";
import { db } from "@/lib/db";
import { loyaltyCards, loyaltyPrograms, restaurants } from "@/lib/db/schema";
import { eq, desc } from "drizzle-orm";

function StampDots({
  count,
  required,
}: {
  count: number;
  required: number;
}) {
  // Cap visual dots at 20; above that render a progress bar instead
  if (required > 20) {
    const pct = Math.min(100, Math.round((count / required) * 100));
    return (
      <div className="mt-3">
        <div className="h-1.5 rounded-full bg-white/20 overflow-hidden">
          <div
            className="h-full rounded-full bg-white transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>
        <p className="text-[11px] opacity-75 mt-1">
          {count} / {required} Stempel
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap gap-1.5 mt-3">
      {Array.from({ length: required }).map((_, i) => (
        <div
          key={i}
          className={`w-3.5 h-3.5 rounded-full border border-white/40 transition-colors ${
            i < count ? "bg-white" : "bg-white/15"
          }`}
        />
      ))}
    </div>
  );
}

export default async function MyDashboard() {
  const user = await getGuestSession();
  if (!user) redirect("/my/login?next=/my");

  const rows = await db
    .select({
      cardId: loyaltyCards.id,
      cardNumber: loyaltyCards.cardNumber,
      stampCount: loyaltyCards.stampCount,
      pointsBalance: loyaltyCards.pointsBalance,
      issuedAt: loyaltyCards.issuedAt,
      mode: loyaltyPrograms.mode,
      stampsRequired: loyaltyPrograms.stampsRequired,
      rewardTitle: loyaltyPrograms.rewardTitle,
      primaryColor: loyaltyPrograms.primaryColor,
      restaurantName: restaurants.name,
      restaurantSlug: restaurants.slug,
      restaurantLogo: restaurants.logoUrl,
      restaurantPrimary: restaurants.primaryColor,
    })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .innerJoin(restaurants, eq(loyaltyPrograms.restaurantId, restaurants.id))
    .where(eq(loyaltyCards.accountId, user.id))
    .orderBy(desc(loyaltyCards.issuedAt));

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8">
      <h1 className="text-2xl font-display font-semibold mb-1">
        Hallo, {user.firstName}
      </h1>
      <p className="text-sm text-[var(--color-outline)] mb-6">
        {rows.length === 0
          ? "Noch keine Treuekarten."
          : `${rows.length} ${rows.length === 1 ? "Treuekarte" : "Treuekarten"}`}
      </p>

      {rows.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[var(--color-surface-container)] p-10 text-center">
          <div className="w-12 h-12 rounded-full bg-[var(--color-surface-container-low)] flex items-center justify-center mx-auto mb-4">
            <Gift className="w-6 h-6 text-[var(--color-outline)]" />
          </div>
          <p className="text-sm font-medium text-[var(--color-on-surface)] mb-1">
            Noch keine Karten
          </p>
          <p className="text-sm text-[var(--color-outline)] max-w-xs mx-auto">
            Wenn du auf der Buchungsseite eines Restaurants eine Treuekarte
            anforderst, erscheint sie hier.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {rows.map((r) => {
            const color = r.primaryColor || r.restaurantPrimary || "#14422b";
            return (
              <Link
                key={r.cardId}
                href={`/my/cards/${r.cardId}`}
                className="block rounded-2xl p-5 text-white shadow-md hover:shadow-lg hover:-translate-y-0.5 transition-all duration-150"
                style={{
                  background: `linear-gradient(135deg, ${color}, ${color}cc)`,
                }}
              >
                {/* Restaurant */}
                <div className="flex items-center gap-2 mb-4 text-sm font-medium opacity-90">
                  {r.restaurantLogo && (
                    <img
                      src={r.restaurantLogo}
                      alt=""
                      className="w-5 h-5 rounded object-cover"
                    />
                  )}
                  <span className="truncate">{r.restaurantName}</span>
                </div>

                {/* Progress */}
                {r.mode === "stamp" ? (
                  <>
                    <StampDots
                      count={r.stampCount}
                      required={r.stampsRequired ?? 10}
                    />
                    <div className="mt-3 text-xs opacity-75 font-medium uppercase tracking-wide">
                      {r.rewardTitle}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="text-3xl font-bold tabular-nums">
                      {r.pointsBalance}
                    </div>
                    <div className="text-xs opacity-75 mt-0.5">Punkte</div>
                    <div className="mt-2 text-xs opacity-75 font-medium uppercase tracking-wide">
                      {r.rewardTitle}
                    </div>
                  </>
                )}

                <div className="mt-3 text-[10px] font-mono opacity-50">
                  {r.cardNumber}
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
