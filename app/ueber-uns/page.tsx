import {
  MarketingPageShell,
  PageHeader,
} from "@/components/marketing/page-shell";

export const metadata = {
  title: "Über uns - platzeo.de",
  description:
    "Warum es platzeo.de gibt, wer dahintersteht und wohin die Reise geht.",
};

const values = [
  {
    title: "Ehrlichkeit vor Marketing",
    description:
      "Kein Feature-Theater. Was auf unseren Seiten steht, existiert wirklich - oder ist klar als kommend markiert.",
  },
  {
    title: "Gastronomen zuerst",
    description:
      "Wir bauen, was Wirten das Leben leichter macht, nicht was im Pitchdeck am besten aussieht.",
  },
  {
    title: "Daten bleiben zuhause",
    description:
      "Hosting in Deutschland, keine Drittanbieter-Tracker. DSGVO ist für uns Grundlage, nicht Anstrengung.",
  },
  {
    title: "Langfristig denken",
    description:
      "Wir bauen platzeo.de für ein Jahrzehnt, nicht für den schnellen Exit. Das formt jede Entscheidung.",
  },
];

export default function UeberUnsPage() {
  return (
    <MarketingPageShell>
      <PageHeader
        eyebrow="Über uns"
        title="Reservierungen, richtig gemacht"
        subtitle="platzeo.de ist eine unabhängige Plattform für die deutsche Gastronomie - entwickelt von einem kleinen Team in Deutschland."
      />

      <section className="bg-[var(--color-surface-container-lowest)] py-16">
        <div className="max-w-3xl mx-auto px-6 space-y-8 text-[var(--color-on-surface-variant)] leading-relaxed">
          <p>
            Die Idee zu platzeo.de entstand aus einer simplen Beobachtung:
            Reservierungssysteme für Restaurants sind entweder teuer und
            kompliziert - oder kostenlos, aber voller Haken. Wir wollten eine
            dritte Option.
          </p>
          <p>
            Unsere Plattform richtet sich an Gastronomen, die ihre Gäste, ihre
            Marke und ihre Daten nicht an einen großen Marketplace abgeben
            möchten. platzeo.de gehört Ihnen - mit eigener Buchungsseite,
            eigener Domain und ohne Provisionen pro Reservierung.
          </p>
          <p>
            Wir sind ein kleines Team mit Erfahrung in Produktentwicklung,
            Design und Operations. Gemeinsam mit unseren Beta-Restaurants bauen
            wir Woche für Woche an einer Plattform, die sich nicht wie Software
            anfühlt, sondern wie ein Werkzeug, das sich in den Service-Alltag
            einfügt.
          </p>
        </div>
      </section>

      <section className="bg-[var(--color-surface-container-low)] py-16">
        <div className="max-w-5xl mx-auto px-6">
          <h2 className="font-display text-2xl font-bold text-[var(--color-on-surface)] mb-10 text-center">
            Wofür wir stehen
          </h2>
          <div className="grid md:grid-cols-2 gap-8">
            {values.map((v) => (
              <div
                key={v.title}
                className="bg-[var(--color-surface-container-lowest)] rounded-md p-6 space-y-2"
              >
                <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)]">
                  {v.title}
                </h3>
                <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed">
                  {v.description}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

    </MarketingPageShell>
  );
}
