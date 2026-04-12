import { MapPin, Phone, Clock, UtensilsCrossed } from "lucide-react";
import { BookingForm } from "@/components/booking/booking-form";
import { mockRestaurant } from "@/lib/mock-data";

interface Props {
  params: Promise<{ slug: string }>;
}

export default async function platzeo.deingPage({ params }: Props) {
  // In production: fetch restaurant by slug from DB
  await params; // consume the param (slug lookup would go here)
  const r = mockRestaurant;

  return (
    <div className="min-h-screen bg-[var(--color-surface)]">
      {/* Hero */}
      <div className="gradient-primary relative overflow-hidden">
        <div
          className="absolute inset-0 opacity-10"
          style={{
            backgroundImage:
              "radial-gradient(circle at 20% 50%, white 1px, transparent 1px), radial-gradient(circle at 80% 20%, white 1px, transparent 1px)",
            backgroundSize: "60px 60px",
          }}
        />
        <div className="relative max-w-5xl mx-auto px-6 py-16 flex flex-col md:flex-row items-start md:items-end justify-between gap-8">
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-white/15 flex items-center justify-center">
                <UtensilsCrossed className="w-5 h-5 text-white" />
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
                Di–Fr 18–22:30 · Sa–So 12–23 Uhr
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
              <BookingForm />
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
                {[
                  { day: "Montag",   hours: "Geschlossen" },
                  { day: "Di – Mi",  hours: "18:00 – 22:30" },
                  { day: "Do – Fr",  hours: "12:00 – 22:30" },
                  { day: "Samstag",  hours: "12:00 – 23:00" },
                  { day: "Sonntag",  hours: "11:30 – 15:00" },
                ].map(({ day, hours }) => (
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
