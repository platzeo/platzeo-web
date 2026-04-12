import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { MapPin, Phone, Clock, UtensilsCrossed } from "lucide-react";
import { BookingForm } from "@/components/booking/booking-form";

interface Props {
  params: Promise<{ slug: string }>;
}

const DAY_NAMES = [
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
];

const DAY_LABELS: Record<string, string> = {
  monday: "Montag", tuesday: "Dienstag", wednesday: "Mittwoch",
  thursday: "Donnerstag", friday: "Freitag", saturday: "Samstag", sunday: "Sonntag",
};

function fmtTime(t: string) {
  return (t || "").slice(0, 5);
}

function buildHoursSummary(openingHours: any): { day: string; hours: string }[] {
  const result: { day: string; hours: string }[] = [];
  for (const day of DAY_NAMES) {
    const info = openingHours?.[day];
    if (!info || !info.open || !info.shifts?.length) {
      result.push({ day: DAY_LABELS[day], hours: "Geschlossen" });
    } else {
      const times = info.shifts
        .map((s: any) => `${fmtTime(s.startTime || s.start)} – ${fmtTime(s.endTime || s.end)}`)
        .join(", ");
      result.push({ day: DAY_LABELS[day], hours: times });
    }
  }
  return result;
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
  const hoursSummary = buildHoursSummary(r.openingHours);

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
        <div className="relative max-w-5xl mx-auto px-6 py-16 flex flex-col md:flex-row items-start md:items-end justify-between gap-8">
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-white/15 flex items-center justify-center overflow-hidden">
                {r.logoUrl ? (
                  <img src={r.logoUrl} alt={r.name} className="w-full h-full object-cover" />
                ) : (
                  <UtensilsCrossed className="w-5 h-5 text-white" />
                )}
              </div>
              <span className="text-white/70 text-sm font-medium uppercase tracking-[0.1em]">
                Tisch reservieren
              </span>
            </div>
            <h1 className="font-display text-4xl md:text-5xl font-bold text-white leading-tight">
              {r.name}
            </h1>
            <p className="text-white/75 text-base max-w-sm leading-relaxed">
              {r.description}
            </p>
            <div className="flex flex-col gap-2 pt-2">
              <div className="flex items-center gap-2 text-white/70 text-sm">
                <MapPin className="w-3.5 h-3.5 flex-shrink-0" />
                {r.address}
              </div>
              <div className="flex items-center gap-2 text-white/70 text-sm">
                <Phone className="w-3.5 h-3.5 flex-shrink-0" />
                {r.phone}
              </div>
              <div className="flex items-center gap-2 text-white/70 text-sm">
                <Clock className="w-3.5 h-3.5 flex-shrink-0" />
                {hoursSummary
                  .filter((h) => h.hours !== "Geschlossen")
                  .map((h) => `${h.day} ${h.hours}`)
                  .slice(0, 2)
                  .join(" · ")}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="max-w-5xl mx-auto px-6 py-12">
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-10">
          {/* Booking form */}
          <div className="lg:col-span-3">
            <div
              className="bg-[var(--color-surface-container-lowest)] rounded-xl p-8"
              style={{ boxShadow: "var(--shadow-ambient)" }}
            >
              <h2 className="font-display text-xl font-semibold text-[var(--color-on-surface)] mb-6">
                Tisch reservieren
              </h2>
              <BookingForm
                slug={slug}
                maxPartySize={r.maxPartySize ?? 8}
              />
            </div>
          </div>

          {/* Info sidebar */}
          <div className="lg:col-span-2 space-y-5">
            <div
              className="bg-[var(--color-surface-container-lowest)] rounded-xl p-6"
              style={{ boxShadow: "var(--shadow-ambient)" }}
            >
              <h3 className="font-display text-sm font-semibold text-[var(--color-on-surface)] mb-4">
                Ihre Reservierung
              </h3>
              <ul className="space-y-3">
                {[
                  "Sofortige Bestätigung per E-Mail",
                  "Kostenlose Stornierung bis 2 Stunden vorher",
                  "Kein Account erforderlich",
                  "Besondere Wünsche jederzeit möglich",
                ].map((item) => (
                  <li
                    key={item}
                    className="flex items-start gap-2.5 text-sm text-[var(--color-on-surface-variant)]"
                  >
                    <span className="w-4 h-4 rounded-full bg-[var(--color-primary)]/10 flex items-center justify-center flex-shrink-0 mt-0.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--color-primary)]" />
                    </span>
                    {item}
                  </li>
                ))}
              </ul>
            </div>

            <div
              className="bg-[var(--color-surface-container-lowest)] rounded-xl p-6"
              style={{ boxShadow: "var(--shadow-ambient)" }}
            >
              <h3 className="font-display text-sm font-semibold text-[var(--color-on-surface)] mb-4">
                Öffnungszeiten
              </h3>
              <div className="space-y-2">
                {hoursSummary.map(({ day, hours }) => (
                  <div key={day} className="flex justify-between text-sm">
                    <span className="text-[var(--color-on-surface-variant)]">{day}</span>
                    <span
                      className={
                        hours === "Geschlossen"
                          ? "text-[var(--color-outline)] italic"
                          : "text-[var(--color-on-surface)] font-medium"
                      }
                    >
                      {hours}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <a
              href="/admin"
              className="block text-center text-xs text-[var(--color-outline)] hover:text-[var(--color-on-surface-variant)] transition-colors"
            >
              Restaurant-Verwaltung →
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
