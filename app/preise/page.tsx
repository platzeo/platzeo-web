import Link from "next/link";
import { Check, ArrowRight, Gift, Plus } from "lucide-react";
import { PricingButton } from "@/components/pricing-button";
import {
  MarketingPageShell,
  PageHeader,
} from "@/components/marketing/page-shell";

export const metadata = {
  title: "Preise - platzeo.de",
  description:
    "Transparente Preise für jede Restaurantgröße. 14 Tage kostenlos testen.",
};

const sharedFeatures = [
  "Eigene Buchungsseite mit visuellem Editor",
  "E-Mail Bestätigungen",
  "WordPress Plugin",
  "Reserve with Google (Coming Soon)",
  "SMS Benachrichtigungen",
  "Grundriss-Editor",
  "Webhook API",
  "iFrame Embed",
];

const plans: {
  id: string;
  name: string;
  price: string;
  restaurants: string;
  reservations: string;
  description: string;
  prioritySupport: boolean;
  cta: string;
  highlighted: boolean;
}[] = [
  {
    id: "starter",
    name: "Starter",
    price: "8",
    restaurants: "1 Restaurant",
    reservations: "Bis zu 50 Reservierungen / Monat",
    description: "Für kleine Restaurants mit überschaubarem Aufkommen.",
    prioritySupport: false,
    cta: "Kostenlos testen",
    highlighted: false,
  },
  {
    id: "pro",
    name: "Pro",
    price: "28",
    restaurants: "2 Restaurants",
    reservations: "Bis zu 200 Reservierungen / Monat",
    description: "Für wachsende Gastronomen.",
    prioritySupport: false,
    cta: "Kostenlos testen",
    highlighted: true,
  },
  {
    id: "kette",
    name: "Max",
    price: "58",
    restaurants: "3 Restaurants",
    reservations: "Unbegrenzte Reservierungen",
    description: "Für stark frequentierte Betriebe.",
    prioritySupport: true,
    cta: "Kostenlos testen",
    highlighted: false,
  },
];

const faqs = [
  {
    q: "Was sind die Unterschiede zwischen den Paketen?",
    a: "Alle Pakete enthalten jede Funktion. Sie unterscheiden sich in der Anzahl der Restaurants (1 / 2 / 3) und im monatlichen Reservierungskontingent - der Max-Tarif enthält zusätzlich priorisierten Support.",
  },
  {
    q: "Wie finde ich den passenden Tarif?",
    a: "In der 14-tägigen Testphase gibt es keine Reservierungsgrenze - Sie können die Plattform uneingeschränkt ausprobieren und sehen am Ende, welches Kontingent zu Ihrem tatsächlichen Aufkommen passt.",
  },
  {
    q: "Was passiert, wenn mein monatliches Kontingent erschöpft ist?",
    a: "Sie können jederzeit zusätzliche Reservierungen nachkaufen: 10€ für 50 Reservierungen, ohne Ablauf. Das monatliche Kontingent wird dabei immer zuerst verbraucht - nachgekaufte Reservierungen bleiben erhalten, bis Sie sie nutzen.",
  },
  {
    q: "Wie funktioniert das Treueprogramm-Add-on?",
    a: "Für 5€ pro Monat zusätzlich zu Ihrem Tarif aktivieren Sie Stempelkarten oder Punktesysteme inkl. Apple & Google Wallet. Verfügbar für alle Tarife.",
  },
  {
    q: "Kann ich jederzeit kündigen?",
    a: "Ja. Alle Pakete sind monatlich kündbar, keine Mindestlaufzeit.",
  },
  {
    q: "Gibt es eine Einrichtungsgebühr?",
    a: "Nein. Sie zahlen ausschließlich die monatliche Gebühr nach der 14-tägigen Testphase.",
  },
  {
    q: "Was passiert nach der Testphase?",
    a: "Ohne aktives Abonnement wird Ihre Buchungsseite pausiert. Ihre Daten bleiben erhalten und Sie können jederzeit aktivieren.",
  },
  {
    q: "Kann ich zwischen Paketen wechseln?",
    a: "Ja, jederzeit. Upgrades werden anteilig abgerechnet, Downgrades greifen zum nächsten Abrechnungszeitraum.",
  },
];

export default function PreisePage() {
  return (
    <MarketingPageShell>
      <PageHeader
        eyebrow="Preise"
        title="Einfache, faire Preisgestaltung"
        subtitle="Alle Funktionen in jedem Tarif. Sie wählen nur, wie viele Reservierungen Sie pro Monat benötigen."
      />

      <section className="bg-[var(--color-surface-container-lowest)] py-16">
        <div className="max-w-6xl mx-auto px-6">
          <div className="mb-10 rounded-md border border-[var(--color-primary)]/20 bg-[var(--color-primary)]/5 px-5 py-4 text-center">
            <p className="text-sm text-[var(--color-on-surface)]">
              <span className="font-semibold">
                14 Tage kostenlos testen - ohne Reservierungslimit.
              </span>{" "}
              <span className="text-[var(--color-on-surface-variant)]">
                Probieren Sie die Plattform uneingeschränkt aus und finden Sie
                heraus, welcher Tarif am besten zu Ihnen passt.
              </span>
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-start">
            {plans.map(
              ({
                id,
                name,
                price,
                restaurants,
                reservations,
                description,
                prioritySupport,
                cta,
                highlighted,
              }) => (
                <div
                  key={name}
                  className={`rounded-md p-8 space-y-6 relative ${
                    highlighted
                      ? "gradient-primary text-white"
                      : "bg-[var(--color-surface-container-low)]"
                  }`}
                >
                  {highlighted && (
                    <div className="absolute -top-3 left-1/2 -translate-x-1/2 bg-[var(--color-tertiary)] text-white text-[10px] font-bold uppercase tracking-[0.08em] px-3 py-1 rounded-full">
                      Beliebteste Wahl
                    </div>
                  )}
                  <div>
                    <p
                      className={`text-xs font-bold uppercase tracking-[0.08em] ${
                        highlighted
                          ? "text-white/70"
                          : "text-[var(--color-on-surface-variant)]"
                      }`}
                    >
                      {name}
                    </p>
                    <div className="flex items-baseline gap-1 mt-2">
                      <span
                        className={`font-display text-4xl font-bold ${
                          highlighted
                            ? "text-white"
                            : "text-[var(--color-on-surface)]"
                        }`}
                      >
                        €{price}
                      </span>
                      <span
                        className={`text-sm ${
                          highlighted
                            ? "text-white/70"
                            : "text-[var(--color-on-surface-variant)]"
                        }`}
                      >
                        / Monat
                      </span>
                    </div>
                    <p
                      className={`text-sm mt-1 ${
                        highlighted
                          ? "text-white/70"
                          : "text-[var(--color-on-surface-variant)]"
                      }`}
                    >
                      {description}
                    </p>
                  </div>

                  <div
                    className={`rounded-md px-3 py-2 space-y-1 text-sm font-semibold ${
                      highlighted
                        ? "bg-white/15 text-white"
                        : "bg-[var(--color-surface-container)] text-[var(--color-on-surface)]"
                    }`}
                  >
                    <div>{restaurants}</div>
                    <div
                      className={
                        highlighted
                          ? "text-white/80 font-medium"
                          : "text-[var(--color-on-surface-variant)] font-medium"
                      }
                    >
                      {reservations}
                    </div>
                  </div>

                  <ul className="space-y-2.5">
                    {sharedFeatures.map((f) => (
                      <li key={f} className="flex items-start gap-2.5 text-sm">
                        <Check
                          className={`w-4 h-4 flex-shrink-0 mt-0.5 ${
                            highlighted
                              ? "text-white/80"
                              : "text-[var(--color-primary)]"
                          }`}
                        />
                        <span
                          className={
                            highlighted
                              ? "text-white/90"
                              : "text-[var(--color-on-surface-variant)]"
                          }
                        >
                          {f}
                        </span>
                      </li>
                    ))}
                    {prioritySupport && (
                      <li className="flex items-start gap-2.5 text-sm">
                        <Check
                          className={`w-4 h-4 flex-shrink-0 mt-0.5 ${
                            highlighted
                              ? "text-white/80"
                              : "text-[var(--color-primary)]"
                          }`}
                        />
                        <span
                          className={`font-semibold ${
                            highlighted
                              ? "text-white"
                              : "text-[var(--color-on-surface)]"
                          }`}
                        >
                          Priorisierter Support
                        </span>
                      </li>
                    )}
                  </ul>

                  <PricingButton plan={id} highlighted={highlighted}>
                    {cta}
                  </PricingButton>
                </div>
              ),
            )}
          </div>
        </div>
      </section>

      {/* ── Add-ons ─────────────────────────────────────────────── */}
      <section className="bg-[var(--color-surface-container-lowest)] pb-20">
        <div className="max-w-6xl mx-auto px-6">
          <div className="text-center mb-10 space-y-2">
            <p className="text-xs font-bold uppercase tracking-[0.08em] text-[var(--color-primary)]">
              Add-ons
            </p>
            <h2 className="font-display text-3xl font-bold text-[var(--color-on-surface)]">
              Erweitern Sie Ihren Tarif
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="bg-[var(--color-surface-container-low)] rounded-md p-8 space-y-4">
              <div className="flex items-start gap-3">
                <Gift className="w-5 h-5 text-[var(--color-primary)] mt-1" />
                <div>
                  <h3 className="font-display text-lg font-semibold text-[var(--color-on-surface)]">
                    Treueprogramm
                  </h3>
                  <p className="text-sm text-[var(--color-on-surface-variant)] mt-1">
                    Stempelkarten oder Punktesystem mit Apple & Google Wallet.
                    Verfügbar für alle Tarife.
                  </p>
                </div>
              </div>
              <div className="flex items-baseline gap-1 pl-8">
                <span className="font-display text-3xl font-bold text-[var(--color-on-surface)]">
                  +€5
                </span>
                <span className="text-sm text-[var(--color-on-surface-variant)]">
                  / Monat
                </span>
              </div>
            </div>

            <div className="bg-[var(--color-surface-container-low)] rounded-md p-8 space-y-4">
              <div className="flex items-start gap-3">
                <Plus className="w-5 h-5 text-[var(--color-primary)] mt-1" />
                <div>
                  <h3 className="font-display text-lg font-semibold text-[var(--color-on-surface)]">
                    Zusätzliche Reservierungen
                  </h3>
                  <p className="text-sm text-[var(--color-on-surface-variant)] mt-1">
                    Einmalkauf, ohne Ablauf. Ihr monatliches Kontingent wird
                    immer zuerst verbraucht - nachgekaufte Reservierungen
                    bleiben erhalten.
                  </p>
                </div>
              </div>
              <div className="flex items-baseline gap-1 pl-8">
                <span className="font-display text-3xl font-bold text-[var(--color-on-surface)]">
                  €10
                </span>
                <span className="text-sm text-[var(--color-on-surface-variant)]">
                  / 50 Reservierungen
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="bg-[var(--color-surface-container-low)] py-20">
        <div className="max-w-3xl mx-auto px-6">
          <h2 className="font-display text-3xl font-bold text-[var(--color-on-surface)] mb-10 text-center">
            Häufige Fragen
          </h2>
          <div className="space-y-6">
            {faqs.map(({ q, a }) => (
              <div
                key={q}
                className="pb-6 border-b border-[var(--color-outline-variant)]/20"
              >
                <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-2">
                  {q}
                </h3>
                <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed">
                  {a}
                </p>
              </div>
            ))}
          </div>
          <div className="text-center mt-10">
            <Link
              href="/support"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--color-primary)] hover:opacity-80 transition-opacity"
            >
              Weitere Frage stellen
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </section>
    </MarketingPageShell>
  );
}
