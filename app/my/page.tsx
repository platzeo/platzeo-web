import { redirect } from "next/navigation";
import Link from "next/link";
import { Gift } from "lucide-react";
import { getGuestSession } from "@/lib/guest-auth";
import { db } from "@/lib/db";
import { loyaltyCards, loyaltyPrograms, restaurants } from "@/lib/db/schema";
import { eq, desc } from "drizzle-orm";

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
      <h1 className="text-2xl font-display font-semibold mb-1">Hallo, {user.firstName}</h1>
      <p className="text-sm text-slate-500 mb-6">Alle deine Treuekarten an einem Ort.</p>

      {rows.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-8 text-center">
          <Gift className="w-10 h-10 mx-auto text-slate-300 mb-3" />
          <p className="text-slate-500">
            Du hast noch keine Treuekarten. Wenn du auf der Buchungsseite eines Restaurants eine Karte anforderst, erscheint sie hier.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {rows.map((r) => {
            const color = r.primaryColor || r.restaurantPrimary || "#14422b";
            const progress =
              r.mode === "stamp"
                ? { label: "Stempel", value: `${r.stampCount} / ${r.stampsRequired}` }
                : { label: "Punkte", value: String(r.pointsBalance) };
            return (
              <Link
                key={r.cardId}
                href={`/my/cards/${r.cardId}`}
                className="block rounded-2xl p-5 text-white shadow hover:shadow-lg transition"
                style={{ background: `linear-gradient(135deg, ${color}, ${color}cc)` }}
              >
                <div className="flex items-center gap-2 mb-3 text-sm font-medium opacity-90">
                  {r.restaurantLogo && (
                    <img src={r.restaurantLogo} alt="" className="w-6 h-6 rounded object-cover" />
                  )}
                  {r.restaurantName}
                </div>
                <div className="text-xs uppercase tracking-wide opacity-75">{progress.label}</div>
                <div className="text-2xl font-bold">{progress.value}</div>
                <div className="mt-3 text-sm opacity-90">{r.rewardTitle}</div>
                <div className="mt-2 text-[11px] font-mono opacity-75">{r.cardNumber}</div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
