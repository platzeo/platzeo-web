import {
  Item,
  ItemGrid,
  MarketingPageShell,
  PageHeader,
  Section,
} from "@/components/marketing/page-shell";
import { marketingMetadata } from "@/components/marketing/site";

export const metadata = marketingMetadata({
  title: "Über uns: wer hinter platzeo.de steht",
  description:
    "Warum es platzeo.de gibt, wofür wir stehen und wie wir die Reservierungsplattform gemeinsam mit Restaurants entwickeln.",
  path: "/ueber-uns",
});

const values = [
  {
    title: "Ehrlichkeit vor Marketing",
    description:
      "Kein Feature-Theater. Was auf unseren Seiten steht, existiert wirklich.",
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
        title="Reservierungen, richtig gemacht"
        subtitle="platzeo.de ist eine unabhängige Plattform für die deutsche Gastronomie, entwickelt von einem kleinen Team in Deutschland."
      />

      <Section title="Warum es platzeo.de gibt">
        <div className="flex max-w-[720px] flex-col gap-5 lg:text-lg">
          <p>
            Die Idee zu platzeo.de entstand aus einer simplen Beobachtung:
            Reservierungssysteme für Restaurants sind entweder teuer und
            kompliziert oder kostenlos, aber voller Haken. Wir wollten eine
            dritte Option.
          </p>
          <p>
            Unsere Plattform richtet sich an Gastronomen, die ihre Gäste, ihre
            Marke und ihre Daten nicht an einen großen Marketplace abgeben
            möchten. platzeo.de gehört Ihnen: mit eigener Buchungsseite,
            eigener Adresse und ohne Provisionen pro Reservierung.
          </p>
          <p>
            Wir sind ein kleines Team mit Erfahrung in Produktentwicklung,
            Design und Operations. Gemeinsam mit unseren Beta-Restaurants bauen
            wir Woche für Woche an einer Plattform, die sich nicht wie Software
            anfühlt, sondern wie ein Werkzeug, das sich in den Service-Alltag
            einfügt.
          </p>
        </div>
      </Section>

      <Section tinted title="Wofür wir stehen">
        <ItemGrid>
          {values.map((v) => (
            <Item key={v.title} title={v.title}>
              <p>{v.description}</p>
            </Item>
          ))}
        </ItemGrid>
      </Section>

    </MarketingPageShell>
  );
}
