import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { Gift, UtensilsCrossed } from "lucide-react";
import { LoyaltySignupForm } from "@/components/loyalty/loyalty-signup-form";
import { unitPlural } from "@/lib/loyalty/units";

interface Props {
  params: Promise<{ slug: string }>;
}

interface ProgramInfo {
  active: boolean;
  mode: "stamp" | "points";
  stampsRequired: number;
  rewardTitle: string;
  rewardDescription: string | null;
  terms: string | null;
  primaryColor: string | null;
  logoUrl: string | null;
  restaurantName: string;
  unitNameSingular: string | null;
  unitNamePlural: string | null;
  signupPublic: boolean;
  signupRequirePhone: boolean;
  signupRequireBirthday: boolean;
  signupConsentText: string | null;
}

export default async function LoyaltyLandingPage({ params }: Props) {
  const { slug } = await params;
  const headersList = await headers();
  const host = headersList.get("host") || "localhost:3000";
  const protocol = headersList.get("x-forwarded-proto") || "http";
  const base = `${protocol}://${host}`;

  const res = await fetch(`${base}/api/${slug}/loyalty/program`, { cache: "no-store" });
  if (!res.ok) notFound();
  const program = (await res.json()) as ProgramInfo;

  const color = program.primaryColor || "#14422b";

  return (
    <main className="min-h-screen bg-[var(--color-surface,#f6f6f4)]">
      <div
        className="relative overflow-hidden"
        style={{ background: `linear-gradient(135deg, ${color}, ${color}cc)` }}
      >
        <div className="relative max-w-xl mx-auto px-6 py-12 text-center text-white">
          <div className="flex items-center justify-center gap-3 mb-3">
            <div className="w-10 h-10 rounded-lg bg-white/15 flex items-center justify-center overflow-hidden">
              {program.logoUrl ? (
                <img src={program.logoUrl} alt="" className="w-full h-full object-cover" />
              ) : (
                <UtensilsCrossed className="w-5 h-5" />
              )}
            </div>
            <h1 className="font-display text-2xl md:text-3xl font-bold">{program.restaurantName}</h1>
          </div>
          <div className="inline-flex items-center gap-2 bg-white/15 px-3 py-1 rounded-full text-sm mb-4">
            <Gift className="w-4 h-4" /> Treueprogramm
          </div>
          <p className="text-lg md:text-xl font-semibold">{program.rewardTitle}</p>
          {program.rewardDescription && (
            <p className="text-sm opacity-90 mt-2 max-w-md mx-auto">{program.rewardDescription}</p>
          )}
          {program.mode === "stamp" && (
            <p className="text-xs opacity-75 mt-4">
              Sammle {program.stampsRequired} {unitPlural(program)} und löse deine Belohnung ein.
            </p>
          )}
        </div>
      </div>

      <div className="max-w-lg mx-auto px-4 sm:px-6 py-10 -mt-6">
        <div className="bg-white rounded-2xl shadow-xl p-6 sm:p-8">
          <h2 className="font-display text-xl font-semibold mb-1">Kundenkarte anfordern</h2>
          {program.signupPublic ? (
            <>
              <p className="text-sm text-slate-500 mb-5">
                Wir senden dir deine Karte per E-Mail. Du kannst sie zu Apple Wallet oder Google Wallet hinzufügen.
              </p>
              <LoyaltySignupForm
                slug={slug}
                primaryColor={color}
                requirePhone={program.signupRequirePhone}
                requireBirthday={program.signupRequireBirthday}
                consentText={program.signupConsentText}
              />
            </>
          ) : (
            <p className="text-sm text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-4">
              Karten werden direkt vom Team im Restaurant ausgegeben. Frag einfach beim nächsten Besuch nach deiner Treuekarte.
            </p>
          )}
          {program.terms && (
            <p className="text-xs text-slate-400 mt-5 whitespace-pre-line">{program.terms}</p>
          )}
        </div>
      </div>
    </main>
  );
}
