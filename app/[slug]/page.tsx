import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { MapPin, UtensilsCrossed } from "lucide-react";
import { BookingForm } from "@/components/booking/booking-form";

interface Props {
  params: Promise<{ slug: string }>;
}

export default async function LandingPage({ params }: Props) {
  const { slug } = await params;

  const headersList = await headers();
  const host = headersList.get("host") || "localhost:3000";
  const protocol = headersList.get("x-forwarded-proto") || "http";
  const baseUrl = `${protocol}://${host}`;

  const res = await fetch(`${baseUrl}/api/booking/${slug}`, {
    cache: "no-store",
  });

  if (!res.ok) {
    notFound();
  }

  const r = await res.json();

  return (
    <div className="min-h-screen bg-[var(--color-surface)]">
      {/* Hero */}
      <div className="gradient-primary relative overflow-hidden">
        {r.heroImageUrl ? (
          <div
            className="absolute inset-0 bg-cover bg-center"
            style={{ backgroundImage: `url(${r.heroImageUrl})` }}
          >
            <div className="absolute inset-0 bg-black/50" />
          </div>
        ) : (
          <div
            className="absolute inset-0 opacity-10"
            style={{
              backgroundImage:
                "radial-gradient(circle at 20% 50%, white 1px, transparent 1px), radial-gradient(circle at 80% 20%, white 1px, transparent 1px)",
              backgroundSize: "60px 60px",
            }}
          />
        )}
        <div className="relative max-w-xl mx-auto px-6 py-10 text-center">
          <div className="flex items-center justify-center gap-3 mb-3">
            <div className="w-9 h-9 rounded-lg bg-white/15 flex items-center justify-center overflow-hidden flex-shrink-0">
              {r.logoUrl ? (
                <img src={r.logoUrl} alt={r.name} className="w-full h-full object-cover" />
              ) : (
                <UtensilsCrossed className="w-5 h-5 text-white" />
              )}
            </div>
            <h1 className="font-display text-2xl md:text-3xl font-bold text-white leading-tight">
              {r.name}
            </h1>
          </div>
          {r.description && (
            <p className="text-white/75 text-sm max-w-sm mx-auto leading-relaxed mb-2">
              {r.description}
            </p>
          )}
          {r.address && (
            <div className="flex items-center justify-center gap-1.5 text-white/60 text-xs">
              <MapPin className="w-3 h-3 flex-shrink-0" />
              {r.address}
            </div>
          )}
        </div>
      </div>

      {/* Booking form */}
      <div className="max-w-xl mx-auto px-6 py-10">
        <div
          className="bg-[var(--color-surface-container-lowest)] rounded-xl p-8"
          style={{ boxShadow: "var(--shadow-ambient)" }}
        >
          <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)] mb-6">
            Tisch reservieren
          </h2>
          <BookingForm
            slug={slug}
            maxPartySize={r.maxPartySize ?? 8}
          />
        </div>
      </div>
    </div>
  );
}
