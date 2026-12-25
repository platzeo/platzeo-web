import { MarketingPageShell } from "@/components/marketing/marketing-page";
import {
  ArrowLink,
  Item,
  ItemGrid,
  PageHeader,
  Section,
} from "@/components/marketing/page-shell";
import { marketingMetadata } from "@/components/marketing/site";
import { contactHref } from "@/lib/contact/rules";

export const metadata = marketingMetadata({
  title: "Über uns: wer hinter platzeo.de steht",
  description:
    "Warum es platzeo.de gibt, wer es entwickelt und wofür wir stehen: feste Preise, keine Provision auf Reservierungen und Hosting in Deutschland.",
  path: "/ueber-uns",
});

const values = [
  {
    title: "Keine Provision auf Reservierungen",
    description: "Sie zahlen einen festen Preis im Monat, egal wie viele Gäste kommen.",
  },
  {
    title: "Ihre Gäste, Ihre Daten",
    description:
      "Die Buchungsseite trägt Ihren Namen. Gäste und Reservierungen exportieren Sie jederzeit selbst.",
  },
  {
    title: "Hosting in Deutschland",
    description: "Die Daten liegen in Deutschland, und auf platzeo.de laufen keine Tracker anderer Anbieter.",
  },
  {
    title: "Nur, was es gibt",
    description: "Auf diesen Seiten steht, was Sie heute benutzen können. Geplantes nennen wir nicht.",
  },
];

export default function UeberUnsPage() {
  return (
    <MarketingPageShell>
      <PageHeader
        title="Über uns"
        subtitle="platzeo.de ist ein neues Reservierungssystem für Restaurants, entwickelt von einem kleinen Team in Hildesheim."
      />

      <Section title="Warum es platzeo.de gibt">
        <div className="flex max-w-[720px] flex-col gap-5 lg:text-lg">
          <p>
            Reservierungssysteme für Restaurants sind oft teuer, oder sie
            verlangen eine Gebühr für jeden Gast. Wir wollten eines, das wenig
            kostet und für eine Reservierung nichts je Gast verlangt.
          </p>
          <p>
            platzeo.de ist für Gastronomen, die ihre Gäste und ihre Daten nicht
            an ein großes Portal abgeben möchten: mit eigener Buchungsseite und
            eigener Adresse.
          </p>
          <p>
            Das Produkt ist neu. Wir suchen Restaurants, die es als Erste
            einsetzen und uns sagen, was im Service fehlt.
          </p>
          <ArrowLink href={contactHref("gruendungspartner")}>Gründungspartner werden</ArrowLink>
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
