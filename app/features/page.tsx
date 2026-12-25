import { MarketingPageShell } from "@/components/marketing/marketing-page";
import {
  Item,
  ItemGrid,
  PageHeader,
  Section,
  TrialCta,
} from "@/components/marketing/page-shell";
import { marketingMetadata } from "@/components/marketing/site";
import { LOYALTY_PRICE, MAX_RESTAURANTS } from "@/lib/billing/plan-texts";
import { VAT_INCLUDED_SHORT } from "@/lib/billing/plans";

export const metadata = marketingMetadata({
  title: "Funktionen: Reservierungen, Tische, Buchungsseite | platzeo.de",
  description:
    "Was platzeo.de kann: Online-Reservierungen, Tischplan, Warteliste, eine eigene Buchungsseite, Treueprogramm mit Wallet-Pässen, Rollen und eine API.",
  path: "/features",
});

const groups = [
  {
    title: "Reservierungen",
    items: [
      {
        title: "Freie Zeiten, die stimmen",
        description:
          "Was Gäste buchen können, ergibt sich aus Ihren Öffnungszeiten, den Tischen und der Personenzahl.",
      },
      {
        title: "Tischmanagement und Grundriss",
        description:
          "Tische nach Bereichen organisieren, kombinieren und im Grundriss-Editor positionieren.",
      },
      {
        title: "Gästeprofile",
        description:
          "Notizen, Präferenzen und Besuchshistorie pro Gast. So erkennen Sie Stammgäste auf einen Blick.",
      },
    ],
  },
  {
    title: "Buchungsseite",
    items: [
      {
        title: "Visueller Editor",
        description:
          "Logo, Farben, Titelbild und Texte passen Sie per Klick an, ganz ohne Code.",
      },
      {
        title: "Eigene Adresse",
        description:
          "Jedes Restaurant erhält eine Adresse wie ihr-restaurant.platzeo.de. Auf Wunsch läuft die Buchungsseite unter Ihrer eigenen Domain.",
      },
      {
        title: "Embed und WordPress",
        description:
          "iFrame, JavaScript-Widget, WordPress-Plugin oder Buchungs-Button für Ihre eigene Website.",
      },
    ],
  },
  {
    title: "Treueprogramm",
    items: [
      {
        title: "Stempelkarten oder Punkte",
        description: `Pro Restaurant konfigurierbar, mit Belohnungen beim Erreichen von Meilensteinen. In der Testphase enthalten, danach als Add-on für ${LOYALTY_PRICE} im Monat ${VAT_INCLUDED_SHORT}`,
      },
      {
        title: "Apple Wallet und Google Wallet",
        description:
          "Signierte Pässe direkt aufs iPhone oder Android-Gerät Ihrer Gäste.",
      },
    ],
  },
  {
    title: "Plattform",
    items: [
      {
        title: "Rollen und Organisationen",
        description: `Vom Einzelrestaurant bis zu ${MAX_RESTAURANTS} Standorten, je nach Tarif. Mehrere Standorte mit Rollen verwalten.`,
      },
      {
        title: "Webhooks und REST-API",
        description:
          "Echtzeit-Events per Webhook und eine REST-API, über die eigene Integrationen Restaurantdaten und freie Zeiten abrufen.",
      },
      {
        title: "DSGVO und Hosting in Deutschland",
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
        title="Funktionen"
      />

      {groups.map(({ title, items }) => (
        <Section key={title} title={title}>
          <ItemGrid>
            {items.map(({ title, description }) => (
              <Item key={title} title={title}>
                <p>{description}</p>
              </Item>
            ))}
          </ItemGrid>
        </Section>
      ))}

      <TrialCta title="Probieren Sie es mit Ihrem Restaurant aus" />
    </MarketingPageShell>
  );
}
