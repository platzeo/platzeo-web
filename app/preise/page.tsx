import Link from "next/link";
import { Check, ArrowRight } from "lucide-react";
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

const plans: {
  id: string;
  name: string;
  price: string | null;
  description: string;
  features: string[];
  cta: string;
  highlighted: boolean;
}[] = [
  {
    id: "starter",
    name: "Starter",
    price: "29",
    description: "Für das einzelne Restaurant.",
    features: [
      "1 Restaurant",
      "Unbegrenzte Reservierungen",
      "Eigene Buchungsseite mit visuellem Editor",
      "E-Mail Bestätigungen",
      "Basis Tischverwaltung",
      "iFrame Embed",
    ],
    cta: "Kostenlos testen",
    highlighted: false,
  },
  {
    id: "pro",
    name: "Pro",
    price: "79",
    description: "Für wachsende Gastronomen.",
    features: [
      "Bis zu 3 Restaurants",
      "Treueprogramm mit Apple & Google Wallet",
      "WordPress Plugin",
      "Reserve with Google (Coming Soon)",
      "SMS Benachrichtigungen",
      "Grundriss-Editor",
      "Webhook API",
      "Priorisierter Support",
    ],
    cta: "Kostenlos testen",
    highlighted: true,
  },
  {
    id: "kette",
    name: "Kette",
    price: null,
    description: "Für Restaurantketten & Gruppen.",
    features: [
      "Unbegrenzte Restaurants",
      "Organisations-Account",
      "Rollen & Berechtigungen",
      "White-Label Option",
      "Dedizierter Account Manager",
      "SLA Garantie",
      "Custom Integrationen",
    ],
    cta: "Kontakt aufnehmen",
    highlighted: false,
  },
];

const faqs = [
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
  {
    q: "Gibt es Rabatt bei jährlicher Zahlung?",
    a: "Ja - zwei Monate geschenkt bei jährlicher Vorauszahlung. Kontaktieren Sie uns für Details.",
  },
];

export default function PreisePage() {
  return (
    <MarketingPageShell>
      <PageHeader
        eyebrow="Preise"
        title="Einfache, faire Preisgestaltung"
        subtitle="14 Tage kostenlos testen. Keine Einrichtungsgebühr. Monatlich kündbar."
      />

      <section className="bg-[var(--color-surface-container-lowest)] py-16">
        <div className="max-w-6xl mx-auto px-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-start">
            {plans.map(
              ({ id, name, price, description, features, cta, highlighted }) => (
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
                      {price ? (
                        <>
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
                        </>
                      ) : (
                        <span
                          className={`font-display text-2xl font-bold ${
                            highlighted
                              ? "text-white"
                              : "text-[var(--color-on-surface)]"
                          }`}
                        >
                          Auf Anfrage
                        </span>
                      )}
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

                  <ul className="space-y-2.5">
                    {features.map((f) => (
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
