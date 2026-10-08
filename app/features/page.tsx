import Link from "next/link";
import {
  CalendarDays,
  Armchair,
  Palette,
  Gift,
  Globe,
  Code2,
  Users,
  Wallet,
  ShieldCheck,
  Zap,
  ArrowRight,
} from "lucide-react";
import {
  MarketingPageShell,
  PageHeader,
} from "@/components/marketing/page-shell";
import { TRIAL_DAYS } from "@/lib/billing/plans";
import { LOYALTY_PRICE, MAX_RESTAURANTS } from "@/lib/billing/plan-texts";

export const metadata = {
  title: "Features - platzeo.de",
  description:
    "Alle Funktionen der Reservierungsplattform platzeo.de im Überblick.",
};

const groups = [
  {
    title: "Reservierungen",
    items: [
      {
        icon: CalendarDays,
        title: "Intelligente Zeitslot-Logik",
        description:
          "Schichten, Kapazitäten und Turnover-Zeiten nach Personenanzahl - konfigurierbar pro Restaurant und pro Wochentag.",
      },
      {
        icon: Armchair,
        title: "Tischmanagement & Grundriss",
        description:
          "Tische nach Bereichen organisieren, kombinieren und im interaktiven Grundriss-Editor positionieren.",
      },
      {
        icon: Users,
        title: "Gästeprofile",
        description:
          "Notizen, Präferenzen und Besuchshistorie pro Gast. Stammgäste auf einen Blick erkennen.",
      },
    ],
  },
  {
    title: "Buchungsseite",
    items: [
      {
        icon: Palette,
        title: "Visueller Editor",
        description:
          "Logo, Farben, Hero-Bild und Texte per Klick anpassen - ganz ohne Code.",
      },
      {
        icon: Globe,
        title: "Eigene Subdomain oder Domain",
        description:
          "Jedes Restaurant erhält eine eigene Subdomain. Auf Wunsch eine Custom Domain mit SSL.",
      },
      {
        icon: Code2,
        title: "Embed & WordPress",
        description:
          "iFrame, JavaScript-Widget, WordPress-Plugin oder Buchungs-Button.",
      },
    ],
  },
  {
    title: "Treueprogramm",
    items: [
      {
        icon: Gift,
        title: "Stempelkarten oder Punkte",
        description:
          `Pro Restaurant konfigurierbar. Belohnungen beim Erreichen von Meilensteinen. In der Testphase enthalten, danach als Add-on für ${LOYALTY_PRICE} im Monat.`,
      },
      {
        icon: Wallet,
        title: "Apple & Google Wallet",
        description:
          "Signierte Pässe direkt aufs iPhone oder Android-Gerät der Gäste.",
      },
    ],
  },
  {
    title: "Plattform",
    items: [
      {
        icon: Users,
        title: "Rollen & Organisationen",
        description:
          `Vom Einzelrestaurant bis zu ${MAX_RESTAURANTS} Standorten, je nach Tarif. Mehrere Standorte mit Rollen verwalten.`,
      },
      {
        icon: Zap,
        title: "Webhooks & REST API",
        description:
          "Echtzeit-Events per Webhook und eine REST API, über die eigene Integrationen Restaurantdaten und freie Zeiten abrufen.",
      },
      {
        icon: ShieldCheck,
        title: "DSGVO & Hosting in Deutschland",
        description:
          "Server in Frankfurt am Main, DSGVO-konforme Datenverarbeitung.",
      },
    ],
  },
];

export default function FeaturesPage() {
  return (
    <MarketingPageShell>
      <PageHeader
        eyebrow="Features"
        title="Alles, was Sie brauchen"
        subtitle="Eine Plattform, die den gesamten Reservierungsworkflow abdeckt - von der Buchung bis zum Tisch."
      />

      <section className="bg-[var(--color-surface-container-lowest)] py-20">
        <div className="marketing-gutter space-y-20">
          {groups.map(({ title, items }) => (
            <div key={title}>
              <h2 className="font-display text-2xl font-bold text-[var(--color-on-surface)] mb-8 pb-4 border-b border-[var(--color-outline-variant)]/20">
                {title}
              </h2>
              <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-8">
                {items.map(({ icon: Icon, title, description }) => (
                  <div key={title} className="space-y-3">
                    <Icon className="w-5 h-5 text-[var(--color-primary)]" />
                    <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)]">
                      {title}
                    </h3>
                    <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed">
                      {description}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="bg-[var(--color-surface-container-low)] py-20">
        <div className="max-w-3xl mx-auto px-6 text-center space-y-6">
          <h2 className="font-display text-3xl font-bold text-[var(--color-on-surface)]">
            Jetzt {TRIAL_DAYS} Tage kostenlos testen
          </h2>
          <Link
            href="/signup"
            className="inline-flex items-center gap-2 gradient-primary text-white font-medium px-7 h-12 rounded-md hover:opacity-90 transition-opacity"
          >
            Kostenlos starten
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </section>
    </MarketingPageShell>
  );
}
